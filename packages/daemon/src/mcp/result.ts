import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';

/** C3 rule 1: every failure is a tool result with `isError` and a single actionable line. */
export function toolError(message: string): CallToolResult {
  return {
    content: [{ type: 'text', text: message.replace(/\s+/g, ' ').trim() }],
    isError: true,
  };
}

export function toolOk(structured: object): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structured) }],
    structuredContent: { ...structured },
  };
}

export function issueLine(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
}
