/**
 * Testing whether an external endpoint is really usable.
 *
 * The user needs four different answers, and collapsing them into "failed" is the
 * thing that makes a connection test useless: the URL is wrong, the key is
 * wrong, the model name is wrong, and the host is asleep are four problems with
 * four fixes. So the probe is a *real* request through the cloud provider — the
 * same code path a question would take — and the outcome keeps the distinction.
 *
 * Two subtleties the transport alone cannot express:
 *
 *  - **"Reachable but useless" is not "failed".** A 2xx that does not parse as a
 *    query still proves the host answered, the key was accepted and the model
 *    exists. Reporting that as a connection failure would send the user hunting
 *    for a network problem they do not have, so it gets its own outcome carrying
 *    the provider's own words.
 *  - **A timeout is not an abort.** Both surface as an aborted request, so the
 *    deadline is tracked separately from the user's cancel button.
 */
import { createCloudProvider, isCloudProviderError } from '@/lib/ai/v2/providers/cloud';
import type { CloudEndpointConfig, CloudErrorCode } from '@/lib/ai/v2/providers/cloud';
import type { PlanContext } from '@/lib/ai/v2/planner/deterministic';

/** Long enough for a 3B model to answer on a home server, short enough to wait. */
export const DEFAULT_TEST_TIMEOUT_MS = 15_000;

/** Minimal, model-agnostic probe. The question is never shown to the user. */
const PROBE_QUESTION = 'ping';

/**
 * Answers that only a reachable, authorised endpoint can produce. A `200` with
 * unusable content still clears every doubt the user came here to resolve.
 */
const REACHED_CODES: ReadonlySet<CloudErrorCode> = new Set<CloudErrorCode>([
  'sql_missing',
  'invalid_json',
  'invalid_spec',
  'empty_output',
  'bad_response',
  'content_blocked',
]);

export type ConnectionOutcome =
  /** Reachable, key accepted, model answered with a usable query. */
  | { status: 'ok'; model: string }
  /** Reachable and authorised, but the probe produced nothing usable. */
  | { status: 'answered'; model: string; code: CloudErrorCode; message: string }
  /** Not usable. `code` and `message` are the provider's, already localized. */
  | { status: 'failed'; code: CloudErrorCode; message: string }
  | { status: 'timeout'; seconds: number }
  | { status: 'cancelled' };

export type ConnectionTestOptions = {
  /** External cancel (the screen's abort button). */
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Injection seam for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
};

function probeContext(): PlanContext {
  return {
    userId: 'settings-probe',
    now: new Date(),
    question: PROBE_QUESTION,
  };
}

/**
 * One real request against the endpoint, with a hard deadline.
 *
 * `maxAttempts: 1` on purpose: a connection test that silently retried would
 * double a rate-limited request and make a slow endpoint look twice as slow.
 */
export async function testEndpointConnection(
  config: CloudEndpointConfig,
  options: ConnectionTestOptions = {},
): Promise<ConnectionOutcome> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const forwardAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', forwardAbort);
  }

  try {
    const provider = createCloudProvider(config, {
      maxAttempts: 1,
      fetchImpl: options.fetchImpl,
    });
    await provider.generateQuery(PROBE_QUESTION, probeContext(), { signal: controller.signal });
    return { status: 'ok', model: config.model };
  } catch (error) {
    if (timedOut) return { status: 'timeout', seconds: Math.round(timeoutMs / 1000) };
    if (isCloudProviderError(error)) {
      if (error.code === 'aborted') return { status: 'cancelled' };
      if (REACHED_CODES.has(error.code)) {
        return { status: 'answered', model: config.model, code: error.code, message: error.message };
      }
      return { status: 'failed', code: error.code, message: error.message };
    }
    return {
      status: 'failed',
      code: 'bad_response',
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

/**
 * Which headline an outcome earns. The provider's own message stays as the
 * detail, so nothing about the failure is flattened into a category.
 */
export function connectionOutcomeTitleKey(outcome: ConnectionOutcome): string {
  switch (outcome.status) {
    case 'ok':
      return 'ai_settings.test_ok';
    case 'answered':
      return 'ai_settings.test_answered';
    case 'cancelled':
      return 'ai_settings.test_cancelled';
    case 'timeout':
      return 'ai_settings.test_timeout';
    case 'failed':
      if (outcome.code === 'unauthorized') return 'ai_settings.test_wrong_key';
      if (outcome.code === 'unknown_model') return 'ai_settings.test_wrong_model';
      if (outcome.code === 'network') return 'ai_settings.test_unreachable';
      if (outcome.code === 'not_configured') return 'ai_settings.test_not_configured';
      return 'ai_settings.test_failed';
  }
}

/** True for the outcomes a user should see as a problem worth acting on. */
export function isConnectionProblem(outcome: ConnectionOutcome): boolean {
  return outcome.status !== 'ok';
}
