import { z } from 'zod';

export const phase = z.enum(['attention', 'queued', 'active', 'published', 'closed']);
export const boardSchema = z.object({
  project: z.object({ id: z.string(), name: z.string() }),
  missions: z.array(z.object({
    id: z.string(), title: z.string(), phase, label: z.string(),
    agent: z.string(), corrections: z.number().int().nonnegative(),
    date: z.string().nullable(),
  })),
});
