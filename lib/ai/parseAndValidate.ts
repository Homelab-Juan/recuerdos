import type { ZodSchema } from 'zod';
import { ExtractionSchemaError } from './types';

export function stripCodeFences(raw: string): string {
  return raw.replace(/^```(?:json)?\s*\n?/gm, '').replace(/\n?```\s*$/gm, '');
}

export function parseAndValidate<T>(rawOutput: string, schema: ZodSchema<T>): T {
  const cleaned = stripCodeFences(rawOutput).trim();
  const thinkEnd = cleaned.lastIndexOf('</think>');
  const body = thinkEnd >= 0 ? cleaned.slice(thinkEnd + 8).trim() : cleaned;
  const jsonStart = body.indexOf('{');
  const jsonEnd = body.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    throw new ExtractionSchemaError(rawOutput, 'No JSON object found.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(jsonStart, jsonEnd + 1));
  } catch (e) {
    throw new ExtractionSchemaError(rawOutput, `JSON.parse failed: ${String(e)}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new ExtractionSchemaError(rawOutput, result.error.issues);
  }
  return result.data;
}
