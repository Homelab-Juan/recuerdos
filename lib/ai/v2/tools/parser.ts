import { toolSchemas, type ToolName } from './schemas';

export type ParsedToolCall = {
  name: string;
  arguments: Record<string, unknown>;
};

export type ParseResult = {
  toolCalls: ParsedToolCall[];
  text: string;
};

const TOOL_CALL_PATTERN = /\[TOOL_CALL\]\s*([\s\S]*?)\s*\[\/TOOL_CALL\]/g;

export function parseToolCalls(output: string): ParseResult {
  const toolCalls: ParsedToolCall[] = [];
  const textSegments: string[] = [];
  let lastIndex = 0;

  for (const match of output.matchAll(TOOL_CALL_PATTERN)) {
    textSegments.push(output.slice(lastIndex, match.index));
    lastIndex = match.index + match[0].length;

    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      textSegments[textSegments.length - 1] += match[0];
      continue;
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      textSegments[textSegments.length - 1] += match[0];
      continue;
    }

    const { name, arguments: args } = parsed as { name?: unknown; arguments?: unknown };

    if (typeof name !== 'string' || name.length === 0) {
      textSegments[textSegments.length - 1] += match[0];
      continue;
    }

    if (!(name in toolSchemas)) {
      textSegments[textSegments.length - 1] += match[0];
      continue;
    }

    const validArgs: Record<string, unknown> =
      typeof args === 'object' && args !== null && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};

    const schema = toolSchemas[name as ToolName];
    const result = schema.safeParse(validArgs);
    if (!result.success) {
      textSegments[textSegments.length - 1] += match[0];
      continue;
    }

    toolCalls.push({ name, arguments: result.data as Record<string, unknown> });
  }

  textSegments.push(output.slice(lastIndex));

  return { toolCalls, text: textSegments.join('').trim() };
}
