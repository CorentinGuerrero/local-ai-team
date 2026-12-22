import { z } from 'zod';

export const actionInput = z.looseObject({ action: z.string().min(1).max(100), project: z.string().optional() });
export const errorBody = z.looseObject({ error: z.string() });
export const actionResult = z.object({ status: z.int().min(200).max(599), body: z.unknown() })
  .refine(({ status, body }) => status < 400 || errorBody.safeParse(body).success);
const entity = z.looseObject({ id: z.string() });
export const workspaceBody = z.looseObject({
  projects: z.array(entity), tasks: z.array(entity), runs: z.array(entity),
  agents: z.array(entity), repos: z.array(entity), inbox: z.array(entity),
});
export const memoryBody = z.object({ notes: z.string() });
export const projectsBody = z.object({ projects: z.array(entity) });
export const taskBody = entity;
