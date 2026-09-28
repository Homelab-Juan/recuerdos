import { getTool } from './registry';
import type { ToolCall, ToolContext, ToolResult } from './registry';

export async function executeToolCall(
  call: ToolCall,
  ctx: ToolContext,
): Promise<ToolResult> {
  const tool = getTool(call.name);
  if (!tool) {
    return { ok: false, error: `Unknown tool: ${call.name}` };
  }
  try {
    return await tool.prepare(call, ctx);
  } catch {
    return { ok: false, error: `Tool "${call.name}" could not be completed.` };
  }
}


export function formatToolResult(call: ToolCall, result: ToolResult): string {
  if (result.ok) {
    const data = JSON.stringify(result.data);
    return `Tool "${call.name}" returned: ${data}`;
  }
  return `Tool "${call.name}" failed: ${result.error}`;
}

export async function commitToolProposal(
  name: string,
  values: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const tool = getTool(name);
  if (!tool?.commit) return { ok: false, error: `Tool "${name}" cannot commit a proposal.` };
  try {
    return await tool.commit(values, ctx);
  } catch {
    return { ok: false, error: `Tool "${name}" could not save the proposal.` };
  }
}
