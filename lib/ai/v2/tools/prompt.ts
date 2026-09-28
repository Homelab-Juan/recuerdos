/**
 * System-prompt fragment that teaches the model the available tools and the
 * exact wire format for calling them. Pure: same tools in, same string out.
 *
 * The format is a tagged JSON block rather than an API-level tool protocol
 * because the target is small on-device models — a literal delimiter pair is
 * far easier for them to emit correctly than a structured-calling contract.
 */
import type { ToolDefinition } from './registry';

function jsonSchema(schema: ToolDefinition['parameters']): unknown {
  const inner = schema._def.innerType ?? schema;
  const shape = inner._def.shape?.();
  if (!shape) return { type: 'object', properties: {} };
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape) as Array<[string, typeof inner]>) {
    const def = value._def;
    const type = def.typeName === 'ZodNumber' ? 'number' : def.typeName === 'ZodBoolean' ? 'boolean' : def.typeName === 'ZodEnum' ? 'string' : 'string';
    const property: Record<string, unknown> = { type };
    if (def.description) property.description = def.description;
    if (def.typeName === 'ZodEnum') property.enum = (def as { values: string[] }).values;
    if (def.typeName === 'ZodOptional') {
      const optionalType = def.innerType._def.typeName === 'ZodNumber' ? 'number' : 'string';
      property.type = optionalType;
    } else {
      required.push(key);
    }
    properties[key] = property;
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

const CALL_FORMAT = `[TOOL_CALL]
{"name": "tool_name", "arguments": {"param": "value"}}
[/TOOL_CALL]`;

export function formatToolsPrompt(tools: ToolDefinition[]): string {
  if (tools.length === 0) {
    return 'No tools are available. Answer using only your own knowledge.';
  }

  const parts: string[] = [
    'You can call the tools below to act on the user\'s data.',
    '',
    'To call a tool, the entire response must be exactly one block in this format:',
    '',
    CALL_FORMAT,
    '',
    'After a tool call, its result is shown to you. You can then call another tool or write your final answer.',
    '',
    'Tools:',
  ];

  for (const tool of tools) {
    parts.push(
      '',
      `### ${tool.name}`,
      tool.description,
      'Arguments (JSON schema):',
      JSON.stringify(jsonSchema(tool.parameters)),
    );
  }

  return parts.join('\n');
}
