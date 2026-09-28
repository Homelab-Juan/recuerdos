/**
 * External inference endpoints as a first-class provider.
 *
 * The app is local-first and the emphasis stays on on-device models, but a user
 * with a LAN server, a Groq key, or an OpenRouter account should be able to
 * point the assistant at it. Two wire formats cover every endpoint worth
 * supporting:
 *
 *  - `gemini` — `POST {base}/models/{model}:generateContent?key=…` with
 *               `responseMimeType` + `responseSchema` for schema enforcement.
 *  - `openai` — `POST {base}/chat/completions`. That is the OpenAI shape, so one
 *               implementation also covers Ollama, LM Studio, vLLM, llama.cpp's
 *               server, Groq, OpenRouter and OpenAI itself.
 *
 * Nothing here is trusted: model output is parsed as JSON and validated against
 * the zod ViewSpec / SQL contract. Any SQL that comes back still has to pass
 * `guardReadQuery` before it can touch SQLite — this module never executes
 * anything.
 *
 * The zod → JSON Schema converter is adapted from
 * `lib/ai/drivers/GeminiApiDriver.ts` (the same `unwrapEffects` walk, extended
 * with the object/record/union/literal cases the ViewSpec needs) and kept local
 * rather than imported so this module stays free of `expo-file-system`.
 */
import { z } from 'zod';

import { t } from '@/i18n';

import type { PlanContext } from '../planner/deterministic';
import type { QueryResultRow } from '../sql/execute';
import { AI_READABLE_TABLES } from '../sql/guard';
import { type ViewSpec, parseViewSpec, viewSpecSchema } from '../viewSpec';
import type { GeneratedQuery, InferenceProvider } from './index';

// ── Configuration ─────────────────────────────────────────────────────────────

export type CloudFormat = 'gemini' | 'openai';

export type CloudEndpointConfig = {
  /** Stable id; `label` is the user-visible name. */
  id: string;
  label: string;
  format: CloudFormat;
  /**
   * Base URL. A bare origin, a version root (`…/v1`) and a full path
   * (`…/chat/completions`) are all accepted, so a URL copied out of any
   * provider's docs works. `buildRequestUrl` normalises them.
   */
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Bounds how many result rows go into a prompt. */
  contextWindowTokens?: number;
};

export type CloudCallOptions = {
  signal?: AbortSignal;
  /** Overrides the endpoint's context window for this call only. */
  contextWindowTokens?: number;
};

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 8_192;
/** Deliberately rough: it only has to keep a 500-row table away from a 4k model. */
const TOKENS_PER_ROW = 160;
const MIN_ROWS_IN_PROMPT = 5;
const MAX_ROWS_IN_PROMPT = 120;
const MAX_CELL_CHARS = 200;
const DEFAULT_MAX_ATTEMPTS = 2;
const DEFAULT_TEMPERATURE = 0;

// ── Errors ────────────────────────────────────────────────────────────────────

export type CloudErrorCode =
  | 'not_configured'
  | 'aborted'
  | 'network'
  | 'unauthorized'
  | 'rate_limited'
  | 'unknown_model'
  | 'http_error'
  | 'bad_response'
  | 'content_blocked'
  | 'empty_output'
  | 'invalid_json'
  | 'invalid_spec'
  | 'sql_missing';

const ERROR_MESSAGE_KEY: Record<CloudErrorCode, string> = {
  not_configured: 'ai_cloud_not_configured',
  aborted: 'ai_cloud_aborted',
  network: 'ai_cloud_network',
  unauthorized: 'ai_cloud_unauthorized',
  rate_limited: 'ai_cloud_rate_limited',
  unknown_model: 'ai_cloud_unknown_model',
  http_error: 'ai_cloud_http_error',
  bad_response: 'ai_cloud_bad_response',
  content_blocked: 'ai_cloud_content_blocked',
  empty_output: 'ai_cloud_empty_output',
  invalid_json: 'ai_cloud_invalid_json',
  invalid_spec: 'ai_cloud_invalid_spec',
  sql_missing: 'ai_cloud_sql_missing',
};

/**
 * Every failure a cloud endpoint can produce, as a stable `code` plus a
 * localized message. Callers branch on `code`; `message` is only ever shown to
 * the user. `details` carries diagnostics (HTTP status, zod issues) and is
 * never rendered — that is also why no request URL, and therefore no API key,
 * can appear in a log line.
 */
export class CloudProviderError extends Error {
  readonly code: CloudErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: CloudErrorCode, details?: Record<string, unknown>) {
    super(t(ERROR_MESSAGE_KEY[code], { status: String(details?.status ?? '') }));
    this.name = 'CloudProviderError';
    this.code = code;
    this.details = details;
  }
}

export function isCloudProviderError(error: unknown): error is CloudProviderError {
  return error instanceof CloudProviderError;
}

/** Codes worth a second attempt; a 401 or an abort never is. */
const RETRYABLE: ReadonlySet<CloudErrorCode> = new Set<CloudErrorCode>([
  'network',
  'rate_limited',
  'http_error',
  'bad_response',
  'empty_output',
  'invalid_json',
  'invalid_spec',
]);

// ── Output contracts ──────────────────────────────────────────────────────────

export const generatedQuerySchema = z.object({
  sql: z.string().min(1).max(4000),
  answer: z.string().max(1200).optional(),
});

// ── Prompt contracts ──────────────────────────────────────────────────────────
//
// Prompt text is English on purpose and is NOT localised: these strings are
// instructions to the model, not copy for the user. Only the messages the user
// reads go through i18n.

const SQL_CONTRACT = [
  'You translate a question about a personal finance/fitness/health tracker into ONE read-only SQLite query.',
  '',
  'Hard rules:',
  '- `sql` is required. No prose, no markdown fence, no explanation inside it.',
  '- The statement must start with SELECT or WITH.',
  '- A LIMIT is added for you; do not worry about row count.',
  `- Only these tables exist: ${AI_READABLE_TABLES.join(', ')}.`,
  "- Every query must contain the predicate user_id = '<the user id>'.",
  '- Use the physical snake_case column names.',
  '- Never write to anything. The query is rejected if it does.',
  "- `answer` is optional: one short sentence answering the question in the user's language, or omit it.",
].join('\n');

const VIEW_CONTRACT = [
  'You turn a question plus the result rows of a read-only SQLite query into a ViewSpec: data describing a view, never markup, code or styling.',
  '',
  'Hard rules:',
  '- `title` is required. `summary` is one short sentence answering the question in the user\'s language.',
  '- `blocks` holds 1 to 12 blocks. Pick the fewest that answer the question.',
  '- Every block needs a unique `id` (letters, digits and dashes only).',
  '- Reuse the values in the supplied rows verbatim; never invent a number.',
  '- `sql` is optional: copy the query the rows came from when you were given it.',
  '- If the rows do not answer the question, still answer honestly with an `insight` or `text` block and set `partial` to true.',
  '- All text in the user\'s language.',
].join('\n');

const REFINE_CONTRACT = [
  'You are refining an existing ViewSpec. Return the COMPLETE updated spec, not a diff.',
  'Change only what the instruction asks for; keep every other block, id and value exactly as it was.',
].join('\n');

const RETRY_HINTS: Partial<Record<CloudErrorCode, string>> = {
  empty_output: 'The response was empty. Return the JSON object and nothing else.',
  invalid_json: 'The response was not valid JSON. Return one JSON object and nothing else.',
  invalid_spec: 'The JSON did not validate against the schema. Fix the listed fields.',
  bad_response: 'The response did not contain a usable message. Return the JSON object.',
  rate_limited: 'The endpoint is rate limiting. Answer with a smaller, simpler object.',
  network: 'The endpoint was unreachable. Answer with a smaller, simpler object.',
  http_error: 'The endpoint returned an error. Answer with a smaller, simpler object.',
};

// ── Prompt building ───────────────────────────────────────────────────────────

function contextBlock(ctx: PlanContext): string {
  return [
    `User id: ${ctx.userId}`,
    `Today: ${ctx.now.toISOString().slice(0, 10)}`,
    `Locale hint: ${ctx.locale ?? 'unknown'}`,
  ].join('\n');
}

function buildSqlPrompt(question: string, ctx: PlanContext): string {
  return [contextBlock(ctx), `Question: ${question}`].join('\n\n');
}

/** Truncate cells so one pathological row cannot blow the context window. */
function serialiseRow(row: QueryResultRow): string {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      out[key] = '';
    } else if (typeof value === 'string') {
      out[key] = value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value;
    } else {
      out[key] = String(value);
    }
  }
  return JSON.stringify(out);
}

/**
 * How many rows an endpoint can be shown. A small context window gets a smaller
 * sample rather than a truncated prompt: a JSON array cut mid-object costs a
 * whole attempt.
 */
export function rowsForContext(contextWindowTokens?: number): number {
  const window = contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  return Math.min(MAX_ROWS_IN_PROMPT, Math.max(MIN_ROWS_IN_PROMPT, Math.floor(window / TOKENS_PER_ROW)));
}

function buildViewPrompt(
  request: CloudViewRequest,
  hint: string,
  contextWindowTokens?: number,
): string {
  const { question, ctx, rows = [], previous, instruction } = request;
  const shown = rows.slice(0, rowsForContext(contextWindowTokens));

  const parts = [contextBlock(ctx), `Question: ${question}`];
  if (request.sql) parts.push(`Query that produced the rows:\n${request.sql}`);
  if (previous) parts.push(`Current spec:\n${JSON.stringify(previous)}`);
  if (instruction) parts.push(`Instruction:\n${instruction}`);
  parts.push(
    shown.length > 0
      ? `Rows (${shown.length} of ${rows.length}):\n${shown.map(serialiseRow).join('\n')}`
      : 'Rows: none.',
  );
  if (rows.length > shown.length) {
    parts.push(`Dropped ${rows.length - shown.length} further rows; aggregate the ones shown.`);
  }
  if (hint) parts.push(`Your previous attempt was rejected:\n${hint}`);
  return parts.join('\n\n');
}

// ── JSON Schema conversion (adapted from GeminiApiDriver) ──────────────────────

type JsonSchema = Record<string, unknown>;

function unwrapEffects(schema: z.ZodTypeAny): z.ZodTypeAny {
  let s = schema;
  while (s instanceof z.ZodEffects || s instanceof z.ZodTransformer) {
    s = s.innerType();
  }
  return s;
}

function primitiveSchema(value: unknown): JsonSchema {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { type: 'integer', enum: [value] } : { type: 'number', enum: [value] };
  }
  if (typeof value === 'boolean') return { type: 'boolean', enum: [value] };
  return { type: 'string', enum: [String(value)] };
}

function objectSchema(shape: Record<string, z.ZodTypeAny>): JsonSchema {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [key, raw] of Object.entries(shape)) {
    // A defaulted field is optional *input* even when the parsed type is not,
    // so the model is never forced to supply a value the app would invent.
    let optional = raw instanceof z.ZodOptional || raw instanceof z.ZodDefault;
    let field: z.ZodTypeAny = raw;
    while (
      field instanceof z.ZodOptional ||
      field instanceof z.ZodDefault ||
      field instanceof z.ZodNullable
    ) {
      if (field instanceof z.ZodOptional || field instanceof z.ZodDefault) optional = true;
      field = field instanceof z.ZodDefault ? field.removeDefault() : field.unwrap();
    }
    properties[key] = zodTypeToJsonSchema(field);
    if (!optional) required.push(key);
  }

  const result: JsonSchema = { type: 'object', properties };
  if (required.length > 0) result.required = required;
  return result;
}

function zodTypeToJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  const s = unwrapEffects(schema);

  if (s instanceof z.ZodString) return { type: 'string' };
  if (s instanceof z.ZodNumber) {
    return s._def.checks?.some((check) => check.kind === 'int') ? { type: 'integer' } : { type: 'number' };
  }
  if (s instanceof z.ZodBoolean) return { type: 'boolean' };
  if (s instanceof z.ZodEnum) return { type: 'string', enum: [...s._def.values] };
  if (s instanceof z.ZodNativeEnum) return { type: 'string', enum: Object.values(s._def.values) };
  if (s instanceof z.ZodLiteral) {
    const value = s._def.value;
    return value !== null && typeof value === 'object'
      ? objectSchema(z.object(value as Record<string, z.ZodTypeAny>).shape as Record<string, z.ZodTypeAny>)
      : primitiveSchema(value);
  }
  if (s instanceof z.ZodArray) return { type: 'array', items: zodTypeToJsonSchema(s._def.type) };
  if (s instanceof z.ZodObject) return objectSchema(s.shape as Record<string, z.ZodTypeAny>);
  if (s instanceof z.ZodRecord) {
    return { type: 'object', additionalProperties: zodTypeToJsonSchema(s._def.valueType) };
  }
  if (s instanceof z.ZodNullable) {
    return { anyOf: [zodTypeToJsonSchema(s.unwrap()), { type: 'null' }] };
  }
  if (s instanceof z.ZodUnion) {
    return { anyOf: s._def.options.map((option: z.ZodTypeAny) => zodTypeToJsonSchema(option)) };
  }
  if (s instanceof z.ZodDiscriminatedUnion) {
    return { anyOf: s.options.map((option: z.ZodTypeAny) => zodTypeToJsonSchema(option)) };
  }
  if (s instanceof z.ZodNull) return { type: 'null' };

  return { type: 'string' };
}

/** Public converter; mirrors the driver's internal `zodToGeminiSchema`. */
export function zodToJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  return zodTypeToJsonSchema(schema);
}

/** Keywords the Gemini `responseSchema` dialect rejects outright. */
const GEMINI_UNSUPPORTED = new Set([
  'anyOf',
  'oneOf',
  'allOf',
  'const',
  'additionalProperties',
  'default',
  '$ref',
  '$schema',
  'patternProperties',
  'propertyNames',
  'format',
  'examples',
]);

function isObjectSchema(node: JsonSchema): boolean {
  return node.type === 'object' && !!node.properties && typeof node.properties === 'object';
}

/** Apply `fn` to every nested schema: object properties, array items, map values. */
function mapChildSchemas(node: JsonSchema, fn: (child: JsonSchema) => JsonSchema): JsonSchema {
  const out: JsonSchema = { ...node };

  if (isObjectSchema(node)) {
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node.properties as Record<string, JsonSchema>)) {
      properties[key] = fn(value);
    }
    out.properties = properties;
  }
  if (node.items && typeof node.items === 'object' && !Array.isArray(node.items)) {
    out.items = fn(node.items as JsonSchema);
  }
  if (node.additionalProperties && typeof node.additionalProperties === 'object') {
    out.additionalProperties = fn(node.additionalProperties as JsonSchema);
  }
  return out;
}

/**
 * Merge an `anyOf` of object variants into one flat object.
 *
 * The ViewSpec's block union discriminates on `type`, so every branch is the
 * same object with different fields. One object with a `type` enum is both
 * valid for Gemini and easier for a small model to satisfy than a branch picker.
 * A union of primitives has no such shape, so it is left alone and dropped by
 * `sanitizeForGemini`; zod remains the real enforcement.
 */
function flattenUnions(node: JsonSchema): JsonSchema {
  const branches = node.anyOf;
  if (!Array.isArray(branches)) return mapChildSchemas(node, flattenUnions);

  const kept = (branches as JsonSchema[]).filter((branch) => branch.type !== 'null');
  if (kept.length === 0) return { type: 'string' };
  if (kept.length === 1) return flattenUnions(kept[0]);

  const objects = kept.filter(isObjectSchema);
  if (objects.length !== kept.length) {
    return { ...node, anyOf: kept.map((branch) => flattenUnions(branch)) };
  }

  const properties: Record<string, unknown> = {};
  const typeValues = new Set<string>();

  for (const object of objects) {
    for (const [key, value] of Object.entries(object.properties as Record<string, JsonSchema>)) {
      if (key === 'type' && Array.isArray(value.enum)) {
        for (const entry of value.enum as unknown[]) typeValues.add(String(entry));
        continue;
      }
      if (!(key in properties)) properties[key] = flattenUnions(value);
    }
  }

  if (typeValues.size > 0) properties.type = { type: 'string', enum: [...typeValues] };
  return { type: 'object', properties };
}

function sanitizeForGemini(node: JsonSchema): JsonSchema {
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (GEMINI_UNSUPPORTED.has(key)) continue;
    if (Array.isArray(value)) {
      out[key] = value;
    } else if (value !== null && typeof value === 'object') {
      out[key] = sanitizeForGemini(value as JsonSchema);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Adapt a zod schema to the Gemini `responseSchema` dialect. */
export function toGeminiSchema(schema: z.ZodTypeAny): JsonSchema {
  return sanitizeForGemini(flattenUnions(zodToJsonSchema(schema)));
}

export const SQL_JSON_SCHEMA: JsonSchema = zodToJsonSchema(generatedQuerySchema);
export const GEMINI_SQL_JSON_SCHEMA: JsonSchema = toGeminiSchema(generatedQuerySchema);
export const VIEW_JSON_SCHEMA: JsonSchema = zodToJsonSchema(viewSpecSchema);
export const GEMINI_VIEW_JSON_SCHEMA: JsonSchema = toGeminiSchema(viewSpecSchema);

// ── URL normalisation ─────────────────────────────────────────────────────────

/** `v1`, `v1beta`, `api/v1`, `api/beta` — the segments providers put in front. */
const VERSION_SEGMENT = /\/(v\d+[a-z0-9]*|api\/v\d+[a-z0-9]*|api\/beta|openai)(?=\/|$)/i;

function trimTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function pathOf(url: string): string {
  const withoutScheme = url.replace(/^https?:\/\//i, '');
  const slash = withoutScheme.indexOf('/');
  return slash === -1 ? '' : withoutScheme.slice(slash);
}

function hasVersionSegment(url: string): boolean {
  return VERSION_SEGMENT.test(pathOf(url));
}

function keyQuery(config: CloudEndpointConfig): string {
  return config.apiKey ? `?key=${encodeURIComponent(config.apiKey)}` : '';
}

/**
 * Resolve the request URL from whatever the user pasted.
 *
 * Providers disagree about whether their docs show an origin, a `/v1` root, or
 * the full path, and all three are things people copy. Supplying the version
 * segment is strictly better than a 404, and an explicit `/chat/completions` or
 * `:generateContent` is always honoured verbatim.
 */
export function buildRequestUrl(config: CloudEndpointConfig): string {
  const base = trimTrailingSlash(config.baseUrl);
  const model = encodeURIComponent(config.model);

  if (config.format === 'openai') {
    if (/\/chat\/completions$/i.test(base)) return base;
    return hasVersionSegment(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  }

  if (/:generatecontent$/i.test(base)) {
    return config.apiKey ? `${base}?key=${encodeURIComponent(config.apiKey)}` : base;
  }
  if (/\/models$/i.test(base)) return `${base}/${model}:generateContent${keyQuery(config)}`;

  const versioned = hasVersionSegment(base) ? `${base}/models` : `${base}/v1beta/models`;
  return `${versioned}/${model}:generateContent${keyQuery(config)}`;
}

// ── Response parsing ──────────────────────────────────────────────────────────

export type ExtractedJson = { ok: true; value: unknown } | { ok: false; reason: 'empty' | 'unparsable' };

/**
 * Pull the first JSON object or array out of a completion. Models fence JSON,
 * prefix it with "Sure!", and append trailing prose; all three are normal and
 * none of them should cost a retry.
 */
export function extractJson(raw: string): ExtractedJson {
  const text = raw.trim();
  if (!text) return { ok: false, reason: 'empty' };

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  if (!body) return { ok: false, reason: 'empty' };

  const candidates = [body];
  const start = body.search(/[{[]/);
  if (start > 0) {
    const closer = body[start] === '{' ? '}' : ']';
    const end = body.lastIndexOf(closer);
    if (end > start) candidates.push(body.slice(start, end + 1));
  }

  for (const candidate of candidates) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      continue;
    }
  }
  return { ok: false, reason: 'unparsable' };
}

type TextResult = { ok: true; text: string } | { ok: false; code: CloudErrorCode };

function readGeminiText(payload: unknown): TextResult {
  if (!payload || typeof payload !== 'object') return { ok: false, code: 'bad_response' };
  const body = payload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    promptFeedback?: { blockReason?: string };
    error?: { message?: string };
  };

  if (body.promptFeedback?.blockReason) return { ok: false, code: 'content_blocked' };
  if (body.error?.message) return { ok: false, code: 'bad_response' };

  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((part) => part.text ?? '').join('');
  return text.trim() ? { ok: true, text } : { ok: false, code: 'empty_output' };
}

type OpenAiContent = string | Array<{ text?: string }>;

function readOpenAiText(payload: unknown): TextResult {
  if (!payload || typeof payload !== 'object') return { ok: false, code: 'bad_response' };
  const body = payload as {
    choices?: Array<{ message?: { content?: OpenAiContent }; text?: string }>;
    error?: { message?: string };
  };

  if (body.error?.message) return { ok: false, code: 'bad_response' };

  const choice = body.choices?.[0];
  const content = choice?.message?.content ?? choice?.text;
  const text = Array.isArray(content)
    ? content.map((part) => part.text ?? '').join('')
    : (content ?? '');
  return text.trim() ? { ok: true, text } : { ok: false, code: 'empty_output' };
}

function httpError(status: number, body: string): CloudProviderError {
  const details = { status, body: body.slice(0, 200) };
  if (status === 401 || status === 403) return new CloudProviderError('unauthorized', details);
  if (status === 404) return new CloudProviderError('unknown_model', details);
  if (status === 429) return new CloudProviderError('rate_limited', details);
  return new CloudProviderError('http_error', details);
}

// ── Provider ──────────────────────────────────────────────────────────────────

export type CloudViewRequest = {
  question: string;
  ctx: PlanContext;
  /** Result rows of the guarded query the view is built from. */
  rows?: QueryResultRow[];
  /** The guarded SQL, kept on the spec for provenance. */
  sql?: string;
  /** The spec being refined; supplying it switches to the refine contract. */
  previous?: ViewSpec;
  /** Refinement instruction, e.g. "make it a bar chart". */
  instruction?: string;
  contextWindowTokens?: number;
};

export type CloudProviderOptions = {
  /** Total attempts, first one included. 2 means one retry. */
  maxAttempts?: number;
  temperature?: number;
  signal?: AbortSignal;
  /** Injection seam for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
};

export type CloudProvider = Omit<InferenceProvider, 'generateQuery'> & {
  readonly endpoint: CloudEndpointConfig;
  generateQuery(
    question: string,
    ctx: PlanContext,
    options?: CloudCallOptions,
  ): Promise<GeneratedQuery>;
  generateViewSpec(request: CloudViewRequest, options?: CloudCallOptions): Promise<ViewSpec>;
  /** General text completion used by the validated assistant tool protocol. */
  generateText?(prompt: string, options?: CloudCallOptions): Promise<string>;
};

type CompletionRequest = {
  system: string;
  user: string;
  /** JSON Schema per wire format; the dialects differ (see `toGeminiSchema`). */
  schema: { openai: JsonSchema; gemini: JsonSchema };
  signal?: AbortSignal;
};

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (error as { name?: string })?.name === 'AbortError';
}

function toCloudError(error: unknown): CloudProviderError {
  if (error instanceof CloudProviderError) return error;
  return new CloudProviderError('bad_response', { reason: (error as Error)?.message });
}

/**
 * Build a provider for one endpoint.
 *
 * `available` is false only for a structurally unusable endpoint, so a
 * configured-but-broken entry still shows up in the UI instead of vanishing.
 */
export function createCloudProvider(
  config: CloudEndpointConfig,
  options: CloudProviderOptions = {},
): CloudProvider {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE;
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  const complete = async (request: CompletionRequest): Promise<string> => {
    const url = buildRequestUrl(config);
    const schema = config.format === 'gemini' ? request.schema.gemini : request.schema.openai;

    // OpenAI-compatible servers do not honour a JSON schema in the request
    // body, so the contract travels in the system prompt as text and
    // `response_format` only asks for JSON. That is what Ollama, LM Studio, vLLM
    // and the hosted providers actually implement.
    const systemText =
      config.format === 'gemini'
        ? request.system
        : `${request.system}\n\nRespond with JSON only, matching this schema:\n${JSON.stringify(schema, null, 2)}`;

    const body =
      config.format === 'gemini'
        ? {
            systemInstruction: { parts: [{ text: systemText }] },
            contents: [{ role: 'user', parts: [{ text: request.user }] }],
            generationConfig: {
              temperature,
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          }
        : {
            model: config.model,
            stream: false,
            temperature,
            messages: [
              { role: 'system', content: systemText },
              { role: 'user', content: request.user },
            ],
            response_format: { type: 'json_object' },
          };

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    let response: Response;
    try {
      response = await doFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      });
    } catch (error) {
      if (isAbort(error, request.signal)) throw new CloudProviderError('aborted');
      throw new CloudProviderError('network', { reason: (error as Error)?.message });
    }

    if (!response.ok) throw httpError(response.status, await response.text().catch(() => ''));

    const payload = await response.json().catch(() => null);
    if (payload === null) throw new CloudProviderError('bad_response');

    const result = (config.format === 'gemini' ? readGeminiText : readOpenAiText)(payload);
    if (!result.ok) throw new CloudProviderError(result.code);
    return result.text;
  };

  /**
   * Bounded retry. The interesting case is a spec that failed validation: the
   * next attempt gets the zod issues in its prompt, which is the whole reason
   * `parseViewSpec` returns issues instead of throwing.
   */
  const withRetry = async <T>(signal: AbortSignal | undefined, run: (hint: string) => Promise<T>): Promise<T> => {
    let hint = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) throw new CloudProviderError('aborted');
      try {
        return await run(hint);
      } catch (error) {
        const failure = toCloudError(error);
        const isLast = attempt >= maxAttempts;
        if (failure.code === 'aborted' || !RETRYABLE.has(failure.code) || isLast) throw failure;
        hint = describeFailure(failure);
      }
    }
    throw new CloudProviderError('bad_response');
  };

  const readJson = (raw: string): unknown => {
    const extracted = extractJson(raw);
    if (extracted.ok) return extracted.value;
    throw new CloudProviderError(extracted.reason === 'empty' ? 'empty_output' : 'invalid_json');
  };

  const sqlSchemas = { openai: SQL_JSON_SCHEMA, gemini: GEMINI_SQL_JSON_SCHEMA };
  const viewSchemas = { openai: VIEW_JSON_SCHEMA, gemini: GEMINI_VIEW_JSON_SCHEMA };
  const textSchema: JsonSchema = {
    type: 'object',
    properties: { response: { type: 'string' } },
    required: ['response'],
  };
  const textSchemas = { openai: textSchema, gemini: textSchema };

  return {
    id: `cloud:${config.id}`,
    label: config.label,
    available: isUsable(config),
    ...(isUsable(config) ? {} : { unavailableReason: t('ai_cloud_not_configured') }),
    endpoint: config,

    async generateQuery(question, ctx, callOptions) {
      const signal = callOptions?.signal ?? options.signal;
      const user = buildSqlPrompt(question, ctx);

      return withRetry(signal, async (hint) => {
        const raw = await complete({
          system: SQL_CONTRACT,
          user: hint ? `${user}\n\nYour previous attempt was rejected:\n${hint}\n\nReturn the corrected object.` : user,
          schema: sqlSchemas,
          signal,
        });

        const parsed = generatedQuerySchema.safeParse(readJson(raw));
        if (!parsed.success) {
          throw new CloudProviderError('sql_missing', { issues: parsed.error.issues.slice(0, 5) });
        }
        return parsed.data;
      });
    },

    async generateViewSpec(request, callOptions) {
      const signal = callOptions?.signal ?? options.signal;
      const system = request.previous ? `${VIEW_CONTRACT}\n\n${REFINE_CONTRACT}` : VIEW_CONTRACT;
      const contextWindowTokens =
        request.contextWindowTokens ?? callOptions?.contextWindowTokens ?? config.contextWindowTokens;

      return withRetry(signal, async (hint) => {
        const raw = await complete({
          system,
          user: buildViewPrompt(request, hint, contextWindowTokens),
          schema: viewSchemas,
          signal,
        });

        const parsed = parseViewSpec(unwrapSpecEnvelope(readJson(raw)));
        if (!parsed.ok) throw new CloudProviderError('invalid_spec', { issues: parsed.issues });
        return parsed.spec;
      });
    },

  async generateText(prompt, callOptions) {
      const signal = callOptions?.signal ?? options.signal;
      return withRetry(signal, async () => {
        const raw = await complete({
          system: 'Follow the provided tool protocol exactly. Return a JSON object with a single string property named response. Put the complete protocol response in that string.',
          user: prompt,
          schema: textSchemas,
          signal,
        });
        const parsed = z.object({ response: z.string() }).safeParse(readJson(raw));
        if (!parsed.success) throw new CloudProviderError('bad_response');
        return parsed.data.response;
      });
    },
  };
}

function isUsable(config: CloudEndpointConfig): boolean {
  return !!config.baseUrl?.trim() && !!config.model?.trim();
}

/** Accept a bare spec or a `{ "spec": … }` envelope; models emit both. */
function unwrapSpecEnvelope(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const inner = (value as Record<string, unknown>).spec;
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner;
  }
  return value;
}

/** Turn a failure into the instruction that makes the next attempt useful. */
function describeFailure(error: CloudProviderError): string {
  const issues = error.details?.issues;
  if (Array.isArray(issues) && issues.length > 0) return issues.map(String).join('\n');
  return RETRY_HINTS[error.code] ?? RETRY_HINTS.bad_response!;
}
