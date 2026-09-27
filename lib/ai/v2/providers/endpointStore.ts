/**
 * Persistence for user-configured external endpoints.
 *
 * Backed by the app's `kvStore`, so it works on every platform with no extra
 * dependency, and namespaced under `ai.cloud.*` so a settings "clear local data"
 * never has to know about it.
 *
 * The whole set lives under one key: a list and its default pointer are written
 * together, so a crash mid-write cannot leave a dangling default id. API keys
 * are stored here rather than in the OS keychain on purpose — the store is
 * synchronous and used by the settings screen, and the values never leave the
 * device. Anything returned for display is redacted by `listEndpoints`.
 */
import { z } from 'zod';

import { getItem, setItem } from '@/lib/kvStore';

import type { CloudEndpointConfig } from './cloud';

const ENDPOINTS_KEY = 'ai.cloud.endpoints.v1';
const ENDPOINTS_VERSION = 1;

const MAX_ENDPOINTS = 16;

export const cloudEndpointConfigSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(60),
  format: z.enum(['gemini', 'openai']),
  baseUrl: z.string().min(1).max(500),
  apiKey: z.string().max(400).optional(),
  model: z.string().min(1).max(120),
  contextWindowTokens: z.number().int().min(256).max(10_000_000).optional(),
});

export type CloudEndpointInput = Omit<CloudEndpointConfig, 'id'> & { id?: string };

/** Endpoint as shown in a list: the key never leaves this function. */
export type CloudEndpointSummary = Omit<CloudEndpointConfig, 'apiKey'> & {
  hasApiKey: boolean;
  isDefault: boolean;
};

type StoredState = {
  version: number;
  endpoints: CloudEndpointConfig[];
  defaultId: string | null;
};

const EMPTY_STATE: StoredState = { version: ENDPOINTS_VERSION, endpoints: [], defaultId: null };

function readState(): StoredState {
  const raw = getItem<unknown>(ENDPOINTS_KEY);
  if (!raw || typeof raw !== 'object') return EMPTY_STATE;

  const candidate = raw as Partial<StoredState>;
  if (candidate.version !== ENDPOINTS_VERSION || !Array.isArray(candidate.endpoints)) {
    return EMPTY_STATE;
  }

  // A single unparseable entry is dropped rather than failing the whole list: a
  // hand-edited or half-migrated store should still show the endpoints that are
  // fine, and never a secret or a crash on the settings screen.
  const endpoints = candidate.endpoints.flatMap((entry) => {
    const parsed = cloudEndpointConfigSchema.safeParse(entry);
    return parsed.success ? [{ ...parsed.data, baseUrl: parsed.data.baseUrl.trim() }] : [];
  });
  const defaultId =
    typeof candidate.defaultId === 'string' && endpoints.some((e) => e.id === candidate.defaultId)
      ? candidate.defaultId
      : null;
  return { version: ENDPOINTS_VERSION, endpoints, defaultId };
}

function writeState(state: StoredState): boolean {
  return setItem(ENDPOINTS_KEY, state);
}

function slugify(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'endpoint';
}

function nextId(label: string, existing: CloudEndpointConfig[]): string {
  const base = slugify(label);
  let candidate = base;
  let suffix = 2;
  while (existing.some((endpoint) => endpoint.id === candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function normaliseInput(input: CloudEndpointInput, id: string): CloudEndpointConfig {
  const config: CloudEndpointConfig = {
    id,
    label: input.label.trim(),
    format: input.format,
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    model: input.model.trim(),
  };
  const apiKey = input.apiKey?.trim();
  if (apiKey) config.apiKey = apiKey;
  if (input.contextWindowTokens !== undefined) {
    config.contextWindowTokens = input.contextWindowTokens;
  }
  return config;
}

function assertValid(config: CloudEndpointConfig): CloudEndpointConfig {
  const parsed = cloudEndpointConfigSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid endpoint: ${issues.join('; ')}`);
  }
  return parsed.data;
}

// ── Queries ───────────────────────────────────────────────────────────────────

/** Endpoints for display, with the API key replaced by a boolean. */
export function listEndpoints(): CloudEndpointSummary[] {
  const state = readState();
  return state.endpoints.map((endpoint) => {
    const { apiKey, ...rest } = endpoint;
    return { ...rest, hasApiKey: !!apiKey, isDefault: endpoint.id === state.defaultId };
  });
}

/** Full endpoint including its key. For the provider, never for the UI. */
export function getEndpoint(id: string): CloudEndpointConfig | null {
  return readState().endpoints.find((endpoint) => endpoint.id === id) ?? null;
}

export function getDefaultEndpoint(): CloudEndpointConfig | null {
  const state = readState();
  if (!state.defaultId) return null;
  return state.endpoints.find((endpoint) => endpoint.id === state.defaultId) ?? null;
}

// ── Mutations ─────────────────────────────────────────────────────────────────

export function addEndpoint(input: CloudEndpointInput): CloudEndpointConfig {
  const state = readState();
  if (state.endpoints.length >= MAX_ENDPOINTS) {
    throw new Error(`At most ${MAX_ENDPOINTS} endpoints can be configured.`);
  }

  const id = input.id?.trim() || nextId(input.label, state.endpoints);
  if (state.endpoints.some((endpoint) => endpoint.id === id)) {
    throw new Error(`An endpoint with id '${id}' already exists.`);
  }

  const config = assertValid(normaliseInput({ ...input, id }, id));
  const isFirst = state.endpoints.length === 0;
  writeState({
    version: ENDPOINTS_VERSION,
    endpoints: [...state.endpoints, config],
    defaultId: state.defaultId ?? (isFirst ? config.id : null),
  });
  return config;
}

export function updateEndpoint(id: string, patch: Partial<CloudEndpointInput>): CloudEndpointConfig | null {
  const state = readState();
  const current = state.endpoints.find((endpoint) => endpoint.id === id);
  if (!current) return null;

  // An absent `apiKey` in a patch means "leave it alone", not "clear it"; an
  // explicit empty string clears it, which is the only way to remove a key.
  const next = normaliseInput(
    {
      ...current,
      ...patch,
      apiKey: patch.apiKey === undefined ? current.apiKey : patch.apiKey,
    },
    id,
  );
  const config = assertValid(next);

  writeState({
    ...state,
    endpoints: state.endpoints.map((endpoint) => (endpoint.id === id ? config : endpoint)),
  });
  return config;
}

export function removeEndpoint(id: string): boolean {
  const state = readState();
  if (!state.endpoints.some((endpoint) => endpoint.id === id)) return false;

  const endpoints = state.endpoints.filter((endpoint) => endpoint.id !== id);
  let { defaultId } = state;
  if (defaultId === id) {
    // Removing the default promotes the first survivor rather than leaving the
    // assistant with no endpoint configured.
    defaultId = endpoints[0]?.id ?? null;
  }
  writeState({ version: ENDPOINTS_VERSION, endpoints, defaultId });
  return true;
}

/** Set (or with `null`, clear) the default endpoint. */
export function setDefaultEndpoint(id: string | null): boolean {
  const state = readState();
  if (id === null) {
    writeState({ ...state, defaultId: null });
    return true;
  }
  if (!state.endpoints.some((endpoint) => endpoint.id === id)) return false;
  writeState({ ...state, defaultId: id });
  return true;
}
