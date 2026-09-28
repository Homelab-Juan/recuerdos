/**
 * Inference provider seam for the assistant.
 *
 * The platforms differ materially, so the provider is chosen at runtime and the
 * UI never branches on which one is live:
 *
 *  - native  → `llama.rn` (already a dependency; the existing driver loads a
 *              local GGUF). This is the real on-device path.
 *  - web     → `wllama` (WASM). Same local-model story, no native module.
 *  - cloud   → a user-configured endpoint (`./cloud`): Gemini's
 *              `generateContent` or any OpenAI-compatible `/chat/completions`,
 *              which also covers a server on the user's own network. Opt-in and
 *              never the default; local models stay the emphasis.
 *  - none    → `rulesOnly`, which is the deterministic planner. This is not a
 *              degraded mode: it answers the common questions with no model at
 *              all, which is what makes the app usable offline and makes the
 *              test suite deterministic.
 *
 * The contract is deliberately small: produce SQL for a question the rules did
 * not recognise. Everything else in the pipeline is model-independent.
 */
import { t } from '@/i18n';
import type { ChatMessage } from '@/lib/ai/types';
import type { PlanContext } from '../planner/deterministic';
import type { CloudEndpointConfig, CloudProvider } from './cloud';
import { CloudProviderError, createCloudProvider } from './cloud';

export {
  type CloudCallOptions,
  type CloudEndpointConfig,
  type CloudErrorCode,
  type CloudFormat,
  type CloudProvider,
  type CloudProviderOptions,
  type CloudViewRequest,
  CloudProviderError,
  buildRequestUrl,
  createCloudProvider,
  isCloudProviderError,
} from './cloud';
export type { CloudEndpointInput, CloudEndpointSummary } from './endpointStore';

export type GeneratedQuery = {
  sql: string;
  /** Optional prose to show above the view. */
  answer?: string;
};

export type InferenceProvider = {
  /** Stable id, shown in the UI so the user knows what answered them. */
  readonly id: string;
  readonly label: string;
  /** True when a real model can be reached. */
  readonly available: boolean;
  /** Human-readable reason when unavailable, for the settings copy. */
  readonly unavailableReason?: string;
  /**
   * Synthesise a read query for a question the deterministic planner did not
   * match. The result still passes through `guardReadQuery`, so a bad
   * generation is a validation failure, never a data leak.
   */
  generateQuery(question: string, ctx: PlanContext): Promise<GeneratedQuery>;
  /** Optional general text completion, enabled only for tool-capable engines. */
  generateText?(prompt: string, options?: { signal?: AbortSignal }): Promise<string>;
};

const SQL_SYSTEM_PROMPT = [
  'You translate a question about a personal finance/fitness/health tracker into ONE read-only SQLite query.',
  '',
  'Hard rules:',
  '- Output ONLY the SQL. No prose, no markdown fence, no explanation.',
  '- The statement must start with SELECT or WITH.',
  '- A LIMIT is added for you; do not worry about row count.',
  '- Only these tables exist: finance_transactions, finance_categories, finance_accounts,',
  '  finance_recurring, finance_budget_rules, fitness_workouts, health_trackers, health_events.',
  '- Every query must contain the predicate userId = \'<the user id>\'.',
  '- Never write to anything. The query is rejected if it does.',
].join('\n');

/** Pull the first ```sql fence, or the whole text if there is no fence. */
export function extractSql(raw: string): string | null {
  const fenced = /```(?:sql)?\s*([\s\S]*?)```/i.exec(raw);
  const body = (fenced?.[1] ?? raw).trim();
  if (!body) return null;
  // Model prose sometimes precedes the query; keep from the first keyword.
  const start = /\b(select|with)\b/i.exec(body);
  if (!start) return null;
  return body.slice(start.index).trim();
}

/**
 * Provider used when no model is reachable. It declines rather than guesses,
 * so the conversation reports honestly instead of inventing a query.
 */
export const rulesOnlyProvider: InferenceProvider = {
  id: 'rules',
  label: 'On-device rules',
  available: true,
  async generateQuery() {
    return { sql: '' };
  },
};

/**
 * Provider backed by an on-device GGUF. The concrete runtime is injected so
 * this file stays free of platform imports and is testable in Node.
 */
export function createModelProvider(options: {
  id: string;
  label: string;
  available: boolean;
  unavailableReason?: string;
  complete: (prompt: string, options?: { signal?: AbortSignal }) => Promise<string>;
}): InferenceProvider {
  return {
    id: options.id,
    label: options.label,
    available: options.available,
    unavailableReason: options.unavailableReason,
    async generateQuery(question, ctx) {
      const prompt = [
        SQL_SYSTEM_PROMPT,
        '',
        `User id: ${ctx.userId}`,
        `Today: ${ctx.now.toISOString().slice(0, 10)}`,
        `Question: ${question}`,
        '',
        'SQL:',
      ].join('\n');

      const raw = await options.complete(prompt);
      const sql = extractSql(raw);
      if (!sql) throw new Error('The model did not return a query.');
      return { sql };
    },
    async generateText(prompt, callOptions) {
      if (!options.available) throw new Error(options.unavailableReason ?? 'Model unavailable.');
      if (callOptions?.signal?.aborted) throw new Error('aborted');
      return options.complete(prompt, callOptions);
    },
  };
}

/** Resolved once and memoised by `getInferenceProvider`. */
let cached: InferenceProvider | null = null;

/**
 * Pick the best available provider for this platform.
 *
 * Resolution is intentionally lazy and failure-tolerant: a driver that cannot
 * load (no GGUF downloaded, no WASM support, missing native module) degrades to
 * `rulesOnlyProvider` instead of throwing, because the deterministic planner is
 * a complete answer path on its own.
 */
export async function getInferenceProvider(): Promise<InferenceProvider> {
  if (cached) return cached;
  cached = await resolveProvider();
  return cached;
}

/** Test seam: force a provider and clear the cache. */
export function __setInferenceProvider(provider: InferenceProvider | null): void {
  cached = provider;
}

async function resolveProvider(): Promise<InferenceProvider> {
  const { Platform } = await import('react-native');

  if (Platform.OS === 'web') {
    const web = await resolveWebProvider();
    if (web) return web;
    return rulesOnlyProvider;
  }

  const native = await resolveNativeProvider();
  if (native) return native;
  return rulesOnlyProvider;
}

async function resolveNativeProvider(): Promise<InferenceProvider | null> {
  try {
    const { getLocalModelDriver } = await import('@/lib/ai/resolver');
    const driver = await getLocalModelDriver();
    // `chat()` is not implemented on the v1 drivers (they were built for
    // structured extraction), so check before advertising the model path.
    if (!driver || typeof driver.chat !== 'function') return null;

    const available = await driver.isAvailable().catch(() => false);
    if (!available) {
      return createModelProvider({
        id: 'llama-rn',
        label: 'On-device model',
        available: false,
        unavailableReason: 'No model installed. Download one in Settings → AI.',
        complete: async () => {
          throw new Error('no_model');
        },
      });
    }

    return createModelProvider({
      id: 'llama-rn',
      label: driver.manifest.displayName,
      available: true,
        complete: async (prompt, callOptions) => runDriverChat(driver, prompt, callOptions?.signal),
    });
  } catch {
    return null;
  }
}

async function resolveWebProvider(): Promise<InferenceProvider | null> {
  // Web inference needs a WASM llama runtime (wllama) plus a model file. That is
  // a several-GB download, so it is wired as an explicit registration slot
  // rather than a hard import: nothing in the app ships a broken promise, and
  // the deterministic planner remains the web default until a runtime is
  // registered. See docs/tasks/ai-chat-v2/STATE.md for the open item.
  const registered = webProviderRegistry.get('wllama');
  if (!registered) return null;
  try {
    const engine = await registered();
    if (!engine) return null;
    return createModelProvider({
      id: 'wllama',
      label: 'On-device model (WASM)',
      available: true,
      complete: async (prompt, callOptions) => {
        let text = '';
        for await (const chunk of engine(prompt, callOptions)) {
          text += chunk;
        }
        return text;
      },
    });
  } catch {
    return null;
  }
}

type WebEngine = (prompt: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>;
const webProviderRegistry = new Map<string, () => Promise<WebEngine | null>>();

/**
 * Register a web inference runtime. Called once at app start by the platform
 * bootstrap when a WASM llama runtime and a model file are both present.
 */
export function registerWebProvider(name: string, factory: () => Promise<WebEngine | null>): void {
  webProviderRegistry.set(name, factory);
}

// ── External endpoints ────────────────────────────────────────────────────────

type CloudFactory = (config: CloudEndpointConfig) => CloudProvider | null;

const cloudProviderRegistry = new Map<string, CloudFactory>();

/**
 * Register a factory for external endpoints, mirroring `registerWebProvider`.
 *
 * The seam exists so this file never hard-imports the store or a wire format:
 * the settings screen owns endpoints, and a host app that supplies its own
 * (managed fleet, MDM policy, a test double) can register a factory instead.
 */
export function registerCloudProvider(name: string, factory: CloudFactory): void {
  cloudProviderRegistry.set(name, factory);
}

export function unregisterCloudProvider(name: string): boolean {
  return cloudProviderRegistry.delete(name);
}

/**
 * Build a provider from the default endpoint the user configured.
 *
 * Returns null when no endpoint is configured, so callers fall back to the
 * deterministic planner rather than reporting a failure the user cannot act on.
 * The store is imported lazily: reading `kvStore` is a side effect this seam
 * must not pay for every app start.
 */
export async function createCloudProviderFromStore(): Promise<CloudProvider | null> {
  const { getDefaultEndpoint } = await import('./endpointStore');
  const config = getDefaultEndpoint();
  if (!config) return null;

  for (const factory of cloudProviderRegistry.values()) {
    const provider = factory(config);
    if (provider) return provider;
  }
  return createCloudProvider(config);
}

/**
 * Stand-in for "an external endpoint is configured but not usable". It stays
 * visible in the UI with a reason instead of vanishing, so a mis-typed URL is
 * diagnosable rather than silent.
 */
export function unconfiguredCloudProvider(): InferenceProvider {
  return {
    id: 'cloud:none',
    label: t('ai_cloud_label'),
    available: false,
    unavailableReason: t('ai_cloud_not_configured'),
    async generateQuery() {
      throw new CloudProviderError('not_configured');
    },
  };
}

/** Drive a v1 driver's `chat()`. Kept in one place so the shape is auditable. */
async function runDriverChat(
  driver: { chat: (messages: ChatMessage[], options?: { stream?: boolean; signal?: AbortSignal }) => AsyncIterable<string> | Promise<string> },
  prompt: string,
  signal?: AbortSignal,
): Promise<string> {
  const result = driver.chat([{ role: 'user', content: prompt }], { stream: false, signal });
  if (typeof result === 'string') return result;

  let text = '';
  for await (const chunk of result as AsyncIterable<string>) {
    text += chunk;
  }
  return text;
}
