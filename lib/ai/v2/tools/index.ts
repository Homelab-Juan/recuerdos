/**
 * Tool layer for the v2 assistant.
 *
 * `registry.ts` defines the tools (name, description, zod schema, executor);
 * `prompt.ts` renders definitions into the system-prompt fragment that teaches
 * the model the tool-call wire format.
 */
export {
  type Tool,
  type ToolCall,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
  getTool,
  listTools,
  tools,
} from './registry';

export { formatToolsPrompt } from './prompt';

export { type ParsedToolCall, type ParseResult, parseToolCalls } from './parser';

export { commitToolProposal, executeToolCall, formatToolResult } from './executor';
export { toolDefinitions, toolSchemas, type ToolName } from './schemas';
