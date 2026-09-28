import { describe, expect, it } from 'vitest';

import {
  EMPTY_ENDPOINT_DRAFT,
  firstErrorField,
  isValidBaseUrl,
  validateEndpointDraft,
  type EndpointDraft,
} from './endpointValidation';

/**
 * Draft validation.
 *
 * The store is the authority on the persisted shape, but it rejects by throwing;
 * this is the pass that tells the user *which field* is wrong. So the cases here
 * are the field-level half of `cloudEndpointConfigSchema`, and the two must not
 * disagree — every limit below is asserted against the schema's own numbers.
 */

const draft = (overrides: Partial<EndpointDraft> = {}): EndpointDraft => ({
  ...EMPTY_ENDPOINT_DRAFT,
  label: 'NAS',
  baseUrl: 'http://192.168.1.10:11434/v1',
  model: 'qwen2.5:7b',
  ...overrides,
});

describe('isValidBaseUrl', () => {
  it('accepts the shapes a provider doc actually prints', () => {
    expect(isValidBaseUrl('http://localhost:11434')).toBe(true);
    expect(isValidBaseUrl('http://192.168.1.10:11434/v1')).toBe(true);
    expect(isValidBaseUrl('https://openrouter.ai/api/v1')).toBe(true);
    expect(isValidBaseUrl('https://openrouter.ai/api/v1/chat/completions')).toBe(true);
    expect(isValidBaseUrl('https://generativelanguage.googleapis.com/v1beta')).toBe(true);
  });

  it('requires a scheme, because fetch does', () => {
    expect(isValidBaseUrl('192.168.1.10:11434')).toBe(false);
    expect(isValidBaseUrl('localhost')).toBe(false);
    expect(isValidBaseUrl('//nas/v1')).toBe(false);
  });

  it('rejects a non-http scheme and anything with whitespace', () => {
    expect(isValidBaseUrl('ftp://nas/v1')).toBe(false);
    expect(isValidBaseUrl('javascript:alert(1)')).toBe(false);
    expect(isValidBaseUrl('http://na s:8080')).toBe(false);
    expect(isValidBaseUrl('http://')).toBe(false);
  });

  it('ignores surrounding whitespace, so a pasted value is not rejected for it', () => {
    expect(isValidBaseUrl('  http://nas:8080/v1  ')).toBe(true);
  });
});

describe('validateEndpointDraft', () => {
  it('accepts a minimal local endpoint with no key at all', () => {
    const result = validateEndpointDraft(draft());
    expect(result).toEqual({
      ok: true,
      value: { label: 'NAS', format: 'openai', baseUrl: 'http://192.168.1.10:11434/v1', model: 'qwen2.5:7b' },
    });
  });

  it('trims every field, so a pasted value is stored clean', () => {
    const result = validateEndpointDraft(
      draft({ label: '  NAS  ', baseUrl: '  http://nas:8080/v1  ', model: '  qwen3  ' }),
    );
    expect(result.ok && result.value).toMatchObject({
      label: 'NAS',
      baseUrl: 'http://nas:8080/v1',
      model: 'qwen3',
    });
  });

  it('omits apiKey entirely when the field is blank, which is how an edit keeps it', () => {
    const result = validateEndpointDraft(draft({ apiKey: '   ' }));
    expect(result.ok).toBe(true);
    expect(result.ok && 'apiKey' in result.value).toBe(false);
  });

  it('keeps a key the user did type', () => {
    const result = validateEndpointDraft(draft({ apiKey: '  sk-not-a-real-key  ' }));
    expect(result.ok && result.value.apiKey).toBe('sk-not-a-real-key');
  });

  it('reports every empty required field at once, not just the first', () => {
    const result = validateEndpointDraft({ ...EMPTY_ENDPOINT_DRAFT, format: 'openai' });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toEqual({
      label: 'ai_settings.err_label_required',
      baseUrl: 'ai_settings.err_base_url_required',
      model: 'ai_settings.err_model_required',
    });
  });

  it('rejects a malformed base URL with the base-URL message, not a generic one', () => {
    const result = validateEndpointDraft(draft({ baseUrl: 'nas:11434' }));
    expect(!result.ok && result.errors.baseUrl).toBe('ai_settings.err_base_url_invalid');
    expect(!result.ok && result.errors.model).toBeUndefined();
  });

  it('enforces the same limits the store schema does', () => {
    const longLabel = validateEndpointDraft(draft({ label: 'x'.repeat(61) }));
    expect(!longLabel.ok && longLabel.errors.label).toBe('ai_settings.err_label_too_long');
    expect(validateEndpointDraft(draft({ label: 'x'.repeat(60) })).ok).toBe(true);

    const longUrl = validateEndpointDraft(draft({ baseUrl: `http://nas/${'x'.repeat(500)}` }));
    expect(!longUrl.ok && longUrl.errors.baseUrl).toBe('ai_settings.err_base_url_too_long');

    const longModel = validateEndpointDraft(draft({ model: 'm'.repeat(121) }));
    expect(!longModel.ok && longModel.errors.model).toBe('ai_settings.err_model_too_long');

    const longKey = validateEndpointDraft(draft({ apiKey: 'k'.repeat(401) }));
    expect(!longKey.ok && longKey.errors.apiKey).toBe('ai_settings.err_api_key_too_long');
  });

  it('bounds the context window to the store range, and treats blank as unset', () => {
    expect(validateEndpointDraft(draft({ contextWindowTokens: '' })).ok).toBe(true);

    const parsed = validateEndpointDraft(draft({ contextWindowTokens: ' 32768 ' }));
    expect(parsed.ok && parsed.value.contextWindowTokens).toBe(32768);

    expect(!validateEndpointDraft(draft({ contextWindowTokens: '255' })).ok).toBe(true);
    expect(!validateEndpointDraft(draft({ contextWindowTokens: '10000001' })).ok).toBe(true);
    expect(!validateEndpointDraft(draft({ contextWindowTokens: '8.5' })).ok).toBe(true);
    expect(!validateEndpointDraft(draft({ contextWindowTokens: 'lots' })).ok).toBe(true);
  });

  it('returns every offending field together, so one submit is enough', () => {
    const result = validateEndpointDraft({
      ...EMPTY_ENDPOINT_DRAFT,
      baseUrl: 'nas:11434',
      contextWindowTokens: 'lots',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual({
      label: 'ai_settings.err_label_required',
      baseUrl: 'ai_settings.err_base_url_invalid',
      model: 'ai_settings.err_model_required',
      contextWindowTokens: 'ai_settings.err_context_invalid',
    });
  });
});

describe('firstErrorField', () => {
  it('points at the earliest field in reading order so focus lands sensibly', () => {
    expect(
      firstErrorField({
        model: 'ai_settings.err_model_required',
        label: 'ai_settings.err_label_required',
      }),
    ).toBe('label');
  });

  it('is null when nothing is wrong', () => {
    expect(firstErrorField({})).toBeNull();
  });
});
