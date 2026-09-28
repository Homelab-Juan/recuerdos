/**
 * Field-level validation for the external-endpoint form.
 *
 * The store already validates (`endpointStore.assertValid`) but it validates by
 * *throwing*, which in a form means one opaque message for the whole card and no
 * clue which field to fix. So the same constraints are checked here, per field,
 * and the store is only called once the draft is clean — the store stays the
 * authority on the persisted shape, this is only the part the user has to see.
 *
 * Kept free of React and of `new URL()`: Hermes ships an incomplete `URL`, and a
 * form validator that behaves differently per platform is worse than a regex.
 */
import type { CloudEndpointInput } from '@/lib/ai/v2/providers/endpointStore';

import type { CloudFormat } from '@/lib/ai/v2/providers/cloud';

// ── Shape ─────────────────────────────────────────────────────────────────────

export type EndpointField = 'label' | 'format' | 'baseUrl' | 'model' | 'apiKey' | 'contextWindowTokens';

/** `ai_settings.err_*` keys, one per offending field. */
export type EndpointFieldErrors = Partial<Record<EndpointField, string>>;

/** What the form holds: everything a text field can express, nothing parsed. */
export type EndpointDraft = {
  label: string;
  format: CloudFormat;
  baseUrl: string;
  model: string;
  apiKey: string;
  contextWindowTokens: string;
};

export type ValidatedEndpointDraft =
  | { ok: true; value: Omit<CloudEndpointInput, 'id'> }
  | { ok: false; errors: EndpointFieldErrors };

export const EMPTY_ENDPOINT_DRAFT: EndpointDraft = {
  label: '',
  format: 'openai',
  baseUrl: '',
  model: '',
  apiKey: '',
  contextWindowTokens: '',
};

// ── Limits ────────────────────────────────────────────────────────────────────
//
// Mirrors `cloudEndpointConfigSchema` in `endpointStore` so a field error and a
// store rejection can never disagree about what is acceptable.

const MAX_LABEL = 60;
const MAX_BASE_URL = 500;
const MAX_MODEL = 120;
const MAX_API_KEY = 400;
const MIN_CONTEXT_TOKENS = 256;
const MAX_CONTEXT_TOKENS = 10_000_000;

/** http(s) with a host and no whitespace. A scheme is required: fetch needs one. */
const BASE_URL_PATTERN = /^https?:\/\/[^\s/?#]+(?:[/?#]\S*)?$/i;

export function isValidBaseUrl(value: string): boolean {
  return BASE_URL_PATTERN.test(value.trim());
}

// ── Validation ────────────────────────────────────────────────────────────────

/**
 * Validate a whole draft, collecting every field's error at once so a user
 * fixing a form sees all of it rather than one problem per submit.
 *
 * `apiKey` is absent from the returned value when the field is blank: on an edit
 * that means "leave the stored key alone", which is exactly how
 * `updateEndpoint` reads an absent `apiKey`. Clearing a key needs the explicit
 * `clearApiKey` path, never a blanked field.
 */
export function validateEndpointDraft(draft: EndpointDraft): ValidatedEndpointDraft {
  const errors: EndpointFieldErrors = {};

  const label = draft.label.trim();
  if (!label) errors.label = 'ai_settings.err_label_required';
  else if (label.length > MAX_LABEL) errors.label = 'ai_settings.err_label_too_long';

  const baseUrl = draft.baseUrl.trim();
  if (!baseUrl) errors.baseUrl = 'ai_settings.err_base_url_required';
  else if (baseUrl.length > MAX_BASE_URL) errors.baseUrl = 'ai_settings.err_base_url_too_long';
  else if (!isValidBaseUrl(baseUrl)) errors.baseUrl = 'ai_settings.err_base_url_invalid';

  const model = draft.model.trim();
  if (!model) errors.model = 'ai_settings.err_model_required';
  else if (model.length > MAX_MODEL) errors.model = 'ai_settings.err_model_too_long';

  const apiKey = draft.apiKey.trim();
  if (apiKey.length > MAX_API_KEY) errors.apiKey = 'ai_settings.err_api_key_too_long';

  let contextWindowTokens: number | undefined;
  const contextRaw = draft.contextWindowTokens.trim();
  if (contextRaw) {
    const parsed = Number(contextRaw);
    if (!Number.isInteger(parsed)) {
      errors.contextWindowTokens = 'ai_settings.err_context_invalid';
    } else if (parsed < MIN_CONTEXT_TOKENS || parsed > MAX_CONTEXT_TOKENS) {
      errors.contextWindowTokens = 'ai_settings.err_context_range';
    } else {
      contextWindowTokens = parsed;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      label,
      format: draft.format,
      baseUrl,
      model,
      ...(apiKey ? { apiKey } : {}),
      ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    },
  };
}

/** Field-error keys, so a form can be submitted and the offending field focused. */
export function firstErrorField(errors: EndpointFieldErrors): EndpointField | null {
  const order: EndpointField[] = ['label', 'format', 'baseUrl', 'model', 'apiKey', 'contextWindowTokens'];
  return order.find((field) => errors[field]) ?? null;
}
