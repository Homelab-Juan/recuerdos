import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({}));

import { parseToolCalls } from '@/lib/ai/v2/tools/parser';

describe('parseToolCalls', () => {
  it('returns empty array and full text when no tool calls', () => {
    const r = parseToolCalls('Hello, just plain text.');
    expect(r.toolCalls).toEqual([]);
    expect(r.text).toBe('Hello, just plain text.');
  });

  it('parses a single valid tool call', () => {
    const r = parseToolCalls('Sure!\n[TOOL_CALL]\n{"name": "getBalance", "arguments": {}}\n[/TOOL_CALL]\nDone.');
    expect(r.toolCalls).toEqual([{ name: 'getBalance', arguments: {} }]);
    expect(r.text).toBe('Sure!\n\nDone.');
  });

  it('skips malformed JSON', () => {
    const r = parseToolCalls('[TOOL_CALL]\n{not json}\n[/TOOL_CALL]');
    expect(r.toolCalls).toEqual([]);
    expect(r.text).toContain('{not json}');
  });

  it('skips unknown tool names', () => {
    const r = parseToolCalls('[TOOL_CALL]\n{"name": "nope", "arguments": {}}\n[/TOOL_CALL]');
    expect(r.toolCalls).toEqual([]);
    expect(r.text).toContain('"nope"');
  });

  it('skips schema validation failures', () => {
    const r = parseToolCalls('[TOOL_CALL]\n{"name": "addTransaction", "arguments": {"amount": -5}}\n[/TOOL_CALL]');
    expect(r.toolCalls).toEqual([]);
  });

  it('parses multiple blocks and keeps surrounding text', () => {
    const r = parseToolCalls('A[TOOL_CALL]\n{"name": "getBalance", "arguments": {}}\n[/TOOL_CALL]B[TOOL_CALL]\n{"name": "addWorkout", "arguments": {"type": "run", "durationMinutes": 30}}\n[/TOOL_CALL]C');
    expect(r.toolCalls).toEqual([
      { name: 'getBalance', arguments: {} },
      { name: 'addWorkout', arguments: { type: 'run', durationMinutes: 30 } },
    ]);
    expect(r.text).toBe('ABC');
  });

  it('skips blocks missing a name', () => {
    const r = parseToolCalls('[TOOL_CALL]\n{"arguments": {}}\n[/TOOL_CALL]');
    expect(r.toolCalls).toEqual([]);
  });

  it('keeps the model prompt schema independent of repository and native runtimes', async () => {
    const { formatToolsPrompt } = await import('./prompt');
    const { listTools } = await import('./registry');
    const prompt = formatToolsPrompt(listTools());
    expect(prompt).toContain('addTransaction');
    expect(prompt).toContain('"amount"');
    expect(prompt).toContain('[TOOL_CALL]');
  });
});
