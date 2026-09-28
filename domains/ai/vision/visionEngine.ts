/**
 * Which engine is going to read the photo — resolved BEFORE the user attaches
 * anything, and reported honestly whether or not it can run.
 *
 * This is the one place the receipt flow is allowed to know about drivers. It
 * reuses `lib/ai/resolver.ts` rather than probing anything itself, and it makes
 * exactly one promise: **if a driver is returned, that driver can read images.**
 * A driver that resolved but reports no vision is treated as absent, not
 * downgraded — silently extracting nothing would be the failure mode this whole
 * module exists to prevent.
 *
 * The two candidate paths, and why:
 *
 *  - **On-device** (`getLocalModelDriver`): the default manifest's driver. Works
 *    on native once the GGUF is installed. `llama.rn` cannot load on web, so
 *    `isAvailable()` is false there and we fall through.
 *  - **Cloud** (a `gemini-api` manifest): the only thing in the catalog that can
 *    see an image where the on-device one cannot. It is never selected silently
 *    as "just works" — it requires the user to have stored a key, and the
 *    descriptor names it as an external endpoint so the badge says so.
 *
 * When neither can run, the caller is told *which* of the two was missing, in a
 * key it can localize, and the manual path is offered instead.
 */
import { MODEL_CATALOG } from '@/lib/ai/catalog';
import { getLocalModelDriver, resolveLocalModelDriver } from '@/lib/ai/resolver';
import type { LocalModelDriver, ModelManifest } from '@/lib/ai/types';
import { t } from '@/i18n';

import type { TurnEngine } from '../hooks/conversationState';
import { describeEngineKind, type EngineKind } from '../settings/modelRegistry';

/** Why a vision engine is not available. Each maps to one `ai.receipt_*` key. */
export type VisionUnavailableReason = 'no_local_model' | 'no_api_key' | 'no_vision';

export type VisionEngineStatus =
  | { ok: true; engine: TurnEngine; driver: LocalModelDriver; manifest: ModelManifest }
  | { ok: false; engine: TurnEngine; reason: VisionUnavailableReason };

export type VisionEngineDeps = {
  /** The default on-device driver. Injected so tests never load a model. */
  localDriver: () => Promise<LocalModelDriver>;
  /** The driver for a specific manifest (the cloud fallback). */
  driverFor: (manifest: ModelManifest) => Promise<LocalModelDriver>;
};

const defaultDeps: VisionEngineDeps = {
  localDriver: getLocalModelDriver,
  driverFor: resolveLocalModelDriver,
};

/** A vision-capable manifest whose driver can run off-device. */
function cloudManifest(): ModelManifest | undefined {
  return MODEL_CATALOG.find((manifest) => manifest.driverId === 'gemini-api' && manifest.vision);
}

/**
 * The trust-indicator snapshot. `TurnEngine` is the shape `EngineBadge` already
 * renders, so the receipt panel reuses the same badge as a chat turn rather than
 * inventing a second trust vocabulary.
 */
function visionEngine(kind: EngineKind, id: string, label: string, reason?: string): TurnEngine {
  return {
    kind,
    id,
    label,
    ...(reason ? { reason } : {}),
  };
}

function unavailable(reason: VisionUnavailableReason, detailKey: string): VisionEngineStatus {
  const { label } = describeEngineKind('unavailable');
  // `reason` is prose, not a key: `EngineBadge` renders it verbatim as the
  // badge's second line and reads it into the accessible label.
  return { ok: false, reason, engine: visionEngine('unavailable', 'unavailable', label, t(detailKey)) };
}

/**
 * The engine label a `TurnEngine` carries is the localized *kind* for the badge,
 * so the manifest's own display name rides along in `reason` — which is where the
 * badge's second line already explains substitutions and refusals, and where the
 * receipt panel reads the model name from.
 */
function runningEngine(kind: EngineKind, manifest: ModelManifest): TurnEngine {
  const { label } = describeEngineKind(kind);
  const id = manifest.driverId === 'gemini-api' ? `cloud:${manifest.id}` : manifest.id;
  return visionEngine(kind, id, label, manifest.displayName);
}

/**
 * Resolve a driver that can read an image, or say why none can.
 *
 * Never throws: every failure is an `ok: false` with a reason, because the caller
 * is UI code that has to render the refusal.
 */
export async function resolveVisionEngine(
  deps: VisionEngineDeps = defaultDeps,
): Promise<VisionEngineStatus> {
  let local: LocalModelDriver;
  try {
    local = await deps.localDriver();
  } catch {
    local = undefined as unknown as LocalModelDriver;
  }

  if (local) {
    const vision = local.capabilities().vision;
    if (vision && (await local.isAvailable().catch(() => false))) {
      return { ok: true, engine: runningEngine('localModel', local.manifest), driver: local, manifest: local.manifest };
    }
  }

  const cloud = cloudManifest();
  if (!cloud) return unavailable('no_vision', 'ai.receipt_no_vision_model');

  let remote: LocalModelDriver;
  try {
    remote = await deps.driverFor(cloud);
  } catch {
    // The candidate exists but cannot be built at all, so there is nothing to
    // name as missing. Reported as "no vision model" rather than guessed at.
    return unavailable('no_vision', 'ai.receipt_no_vision_model');
  }

  if (!remote.capabilities().vision) {
    return unavailable('no_vision', 'ai.receipt_no_vision_model');
  }
  if (!(await remote.isAvailable().catch(() => false))) {
    // `GeminiApiDriver.isAvailable()` is exactly "is a key stored", so a false
    // here is an unconfigured key rather than a runtime failure. The key itself
    // is never read, logged or shown by this flow.
    return unavailable('no_api_key', 'ai.receipt_no_api_key');
  }

  return { ok: true, engine: runningEngine('cloud', remote.manifest), driver: remote, manifest: remote.manifest };
}
