/**
 * The assistant's engine registry — the single seam between the chat surface and
 * "which model answers".
 *
 * The screen is not allowed to know whether a GGUF, a WASM runtime or a remote
 * endpoint is in play, and it is not allowed to guess after the fact either: an
 * answer is attributed to the engine that actually produced it. So the registry
 * resolves in two steps, and both are exposed:
 *
 *  - `listEngines()` / `setActiveEngine()` / `getActiveEngine()` — the
 *    *selection* API, for a settings screen. Stable ids, localized labels, and
 *    an explicit `available` flag so an uninstalled model or a malformed
 *    endpoint is shown with a reason rather than silently missing from the list.
 *  - `resolveQueryProvider()` — the *per-turn* API. It hands back the engine
 *    descriptor together with the provider to synthesise SQL with, and `null`
 *    for the deterministic planner, so the common path never pays for a model
 *    it will not call.
 *
 * `auto` is the default and means "local model if one is installed, otherwise
 * the on-device rules". A cloud endpoint is never selected implicitly: the local
 * engines are the product's promise, and a remote call has to be a decision the
 * user made. Every other selection degrades to the same order rather than
 * failing, and the descriptor says so in `substitutedFor`, which is what keeps
 * the trust indicator honest.
 */
import { t } from '@/i18n';
import { getItem, setItem } from '@/lib/kvStore';

import {
  createCloudProvider,
  type CloudEndpointConfig,
  type CloudProvider,
} from '@/lib/ai/v2/providers/cloud';
import {
  getInferenceProvider,
  type InferenceProvider,
} from '@/lib/ai/v2/providers';
import { getEndpoint, listEndpoints } from '@/lib/ai/v2/providers/endpointStore';

// ── Shape ─────────────────────────────────────────────────────────────────────

export type EngineKind = 'rules' | 'localModel' | 'cloud' | 'unavailable';

/** Where the work happens. `none` means it never leaves the deterministic path. */
export type EngineScope = 'local' | 'remote' | 'none';

export type EngineDescriptor = {
  /** Stable id: `auto`, `rules`, `localModel`, or `cloud:<endpointId>`. */
  id: string;
  kind: EngineKind;
  /** `ai.` key the label is rendered from, for a settings screen that re-labels. */
  labelKey: string;
  label: string;
  scope: EngineScope;
  /** False means "selectable but cannot run"; `reason` says why. */
  available: boolean;
  reasonKey?: string;
  reason?: string;
  /** Model or endpoint name, for the second line of a settings row. */
  detail?: string;
  /**
   * Set when the selected engine could not run and this one answered instead.
   * The chat surface surfaces it so a user who picked a model learns that the
   * answer came from somewhere else.
   */
  substitutedFor?: string;
};

/** The default selection. Local engines only. */
export const AUTO_ENGINE_ID = 'auto';
export const RULES_ENGINE_ID = 'rules';
export const LOCAL_MODEL_ENGINE_ID = 'localModel';

const SELECTION_KEY = 'ai.engine.selection.v1';

const CLOUD_PREFIX = 'cloud:';

// ── Engine vocabulary ─────────────────────────────────────────────────────────

const ENGINE_LABEL_KEYS: Record<EngineKind, string> = {
  rules: 'ai.engine_rules',
  localModel: 'ai.engine_local_model',
  cloud: 'ai.engine_cloud',
  unavailable: 'ai.engine_unavailable',
};

/** Localized name for a kind. Used by the per-turn indicator and by settings. */
export function describeEngineKind(kind: EngineKind): { labelKey: string; label: string } {
  const labelKey = ENGINE_LABEL_KEYS[kind];
  return { labelKey, label: t(labelKey) };
}

/**
 * Descriptor for a provider the pipeline actually used. This is the trust
 * indicator's source of truth: it names the engine that produced the turn, not
 * the one the user happened to select.
 */
export function describeProvider(provider: InferenceProvider, kind: EngineKind): EngineDescriptor {
  const { labelKey, label } = describeEngineKind(kind);
  return {
    id: provider.id,
    kind,
    labelKey,
    label,
    scope: kind === 'cloud' ? 'remote' : 'local',
    available: provider.available,
    ...(kind === 'localModel' ? { detail: provider.label } : {}),
    ...(provider.available ? {} : { reasonKey: 'ai.engine_unavailable_reason', reason: t('ai.engine_unavailable_reason') }),
  };
}

/** The engine that answered when nothing else could. Never claims a model ran. */
export function unavailableEngine(reasonKey?: string): EngineDescriptor {
  const key = reasonKey ?? 'ai.engine_unavailable_reason';
  return {
    id: 'unavailable',
    kind: 'unavailable',
    labelKey: 'ai.engine_unavailable',
    label: t('ai.engine_unavailable'),
    scope: 'none',
    available: false,
    reasonKey: key,
    reason: t(key),
  };
}

// ── Selection ─────────────────────────────────────────────────────────────────

/** Currently selected id. `auto` when nothing valid is stored. Never throws. */
export function getSelectedEngineId(): string {
  const raw = getItem<unknown>(SELECTION_KEY);
  const id = typeof raw === 'string' ? raw : (raw as { id?: unknown } | undefined)?.id;
  if (id === AUTO_ENGINE_ID || id === RULES_ENGINE_ID || id === LOCAL_MODEL_ENGINE_ID) return id;
  if (typeof id === 'string' && id.startsWith(CLOUD_PREFIX)) return id;
  return AUTO_ENGINE_ID;
}

/** Store a selection. Returns false for an id no engine answers to. */
export function setActiveEngine(id: string): boolean {
  if (
    id !== AUTO_ENGINE_ID &&
    id !== RULES_ENGINE_ID &&
    id !== LOCAL_MODEL_ENGINE_ID &&
    !listEndpoints().some((endpoint) => `${CLOUD_PREFIX}${endpoint.id}` === id)
  ) {
    return false;
  }
  return setItem(SELECTION_KEY, id);
}

/** Go back to "local model if installed, otherwise the rules". */
export function resetActiveEngine(): boolean {
  return setItem(SELECTION_KEY, AUTO_ENGINE_ID);
}

// ── Probes ────────────────────────────────────────────────────────────────────

type LocalModelProbe = { label: string; available: boolean };

/**
 * Ask the provider seam whether an on-device model exists. `getInferenceProvider`
 * degrades to `rulesOnly` instead of throwing, so "no model" and "no runtime" are
 * the same answer here — which is what the settings copy should say too.
 */
async function probeLocalModel(): Promise<LocalModelProbe> {
  try {
    const provider = await getInferenceProvider();
    if (provider.id === RULES_ENGINE_ID) return { label: '', available: false };
    return { label: provider.label, available: provider.available };
  } catch {
    return { label: '', available: false };
  }
}

function rulesEngine(): EngineDescriptor {
  const { labelKey, label } = describeEngineKind('rules');
  return {
    id: RULES_ENGINE_ID,
    kind: 'rules',
    labelKey,
    label,
    scope: 'none',
    available: true,
  };
}

/**
 * The engine descriptor for a turn the deterministic planner answered.
 *
 * Exported because the pipeline needs it: a turn answered by the rules is a
 * complete answer, not a degraded one, and it has to be labelled as such rather
 * than inheriting whatever the user had selected.
 */
export function rulesEngineDescriptor(): EngineDescriptor {
  return rulesEngine();
}

function localModelEngine(probe: LocalModelProbe): EngineDescriptor {
  const { labelKey, label } = describeEngineKind('localModel');
  return {
    id: LOCAL_MODEL_ENGINE_ID,
    kind: 'localModel',
    labelKey,
    label,
    scope: 'local',
    available: probe.available,
    ...(probe.available ? {} : { reasonKey: 'ai.engine_no_local_model', reason: t('ai.engine_no_local_model') }),
    ...(probe.label ? { detail: probe.label } : {}),
  };
}

function cloudEngine(config: CloudEndpointConfig): EngineDescriptor {
  const { labelKey, label } = describeEngineKind('cloud');
  return {
    id: `${CLOUD_PREFIX}${config.id}`,
    kind: 'cloud',
    labelKey,
    label,
    scope: 'remote',
    available: true,
    detail: config.model,
  };
}

function autoEngine(): EngineDescriptor {
  return {
    id: AUTO_ENGINE_ID,
    kind: 'rules',
    labelKey: 'ai.engine_auto',
    label: t('ai.engine_auto'),
    scope: 'local',
    available: true,
    detail: t('ai.engine_auto_detail'),
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Every engine a settings screen may offer, in presentation order: automatic,
 * the two local engines, then one row per configured cloud endpoint. Cloud rows
 * come from the endpoint store, so an endpoint added elsewhere shows up here
 * with no wiring.
 */
export async function listEngines(): Promise<EngineDescriptor[]> {
  const [probe, endpoints] = await Promise.all([probeLocalModel(), Promise.resolve(listEndpoints())]);
  return [
    autoEngine(),
    rulesEngine(),
    localModelEngine(probe),
    ...endpoints.map((endpoint) => {
      const config = getEndpoint(endpoint.id);
      return config ? cloudEngine(config) : null;
    }).filter((entry): entry is EngineDescriptor => entry !== null),
  ];
}

/** Alias with a friendlier name for a settings screen. */
export const listEngineOptions = listEngines;

/**
 * The engine that will actually answer, given the current selection.
 *
 * A selection that cannot run falls back through `auto` and records the
 * substitution, so the turn can say "answered on-device, not by the model you
 * picked" rather than failing or quietly pretending.
 */
export async function getActiveEngine(): Promise<EngineDescriptor> {
  const selected = getSelectedEngineId();
  const [probe, endpoints] = await Promise.all([probeLocalModel(), Promise.resolve(listEndpoints())]);

  if (selected === RULES_ENGINE_ID) return rulesEngine();

  if (selected === LOCAL_MODEL_ENGINE_ID) {
    const engine = localModelEngine(probe);
    return engine.available ? engine : { ...rulesEngine(), substitutedFor: LOCAL_MODEL_ENGINE_ID };
  }

  if (selected.startsWith(CLOUD_PREFIX)) {
    const endpointId = selected.slice(CLOUD_PREFIX.length);
    const config = endpoints.find((endpoint) => endpoint.id === endpointId);
    if (config) return cloudEngine(config);
    return { ...rulesEngine(), substitutedFor: selected };
  }

  // `auto`: the local model when one is installed, the rules when it is not.
  const model = localModelEngine(probe);
  return model.available ? model : rulesEngine();
}

export type ResolvedQueryProvider = {
  /** What answered, for the turn's trust indicator. */
  engine: EngineDescriptor;
  /** Provider to synthesise SQL with, or `null` for the deterministic planner. */
  provider: InferenceProvider | null;
};

/**
 * The provider for one turn, plus the engine to attribute that turn to.
 *
 * `provider` is `null` when the active engine is the rules, so an unrecognised
 * question reports "I don't know that one" without a model round trip. The cloud
 * provider is built here rather than through `createCloudProviderFromStore`, so a
 * specific endpoint selection is honoured instead of only the default one.
 */
export async function resolveQueryProvider(): Promise<ResolvedQueryProvider> {
  const engine = await getActiveEngine();

  if (engine.kind === 'cloud') {
    const config = getEndpoint(engine.id.slice(CLOUD_PREFIX.length));
    if (config) {
      const cloud: CloudProvider = createCloudProvider(config);
      return { engine: { ...engine, available: cloud.available }, provider: cloud };
    }
    return { engine: { ...rulesEngine(), substitutedFor: engine.id }, provider: null };
  }

  if (engine.kind === 'localModel') {
    const provider = await getInferenceProvider();
    return { engine, provider };
  }

  return { engine, provider: null };
}
