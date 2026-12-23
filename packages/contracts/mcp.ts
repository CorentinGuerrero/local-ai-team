import { z } from 'zod';

// Validate the envelope separately so malformed tool parameters can be
// reported with the original request id.
export const rpcEnvelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});
export const initializeParams = z.object({ protocolVersion: z.string().optional() });
export const toolParams = z.object({
  name: z.string(),
  arguments: z.object({
    project: z.string().optional(), task: z.string().optional(),
    files: z.array(z.string()).optional(), text: z.string().optional(),
  }).optional(),
});

const repo = z.object({ id: z.string(), name: z.string(), path: z.string().optional() });
export const projectList = z.object({
  projects: z.array(z.object({ id: z.string(), name: z.string(), repos: z.array(repo) })),
});
export const memoryResults = z.object({
  context: z.object({ leçons: z.array(z.string()), notes: z.string(), journal: z.array(z.string()), remarquesDeRevue: z.array(z.string()).optional() }),
  trace: z.object({ lessons: z.array(z.object({ matched: z.boolean() })) }),
});
export const lessonResults = z.object({
  lessons: z.array(z.object({ text: z.string(), stale: z.boolean().optional(), files: z.array(z.string()).optional() })),
  pending: z.number(),
});
