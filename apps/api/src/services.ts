import { Inject, Injectable, HttpException } from '@nestjs/common';
import { RUNTIME, type Result, type Runtime } from './runtime.js';
import { actionInput, actionResult, errorBody, memoryBody, projectsBody, taskBody, workspaceBody } from '../../../packages/contracts/http.js';
import { boardSchema } from '../../../packages/contracts/missions.js';

async function read(result: Result | Promise<Result>, schema: {parse(input: unknown): unknown}) {
  const { status, body } = await result;
  if (status >= 400) throw new HttpException(errorBody.parse(body), status);
  return schema.parse(body);
}

@Injectable()
export class ProjectService {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime) {}
  list() { return read(this.runtime.reads.projects(), projectsBody); }
  memory(project: string | null) { return read(this.runtime.reads.memory(project), memoryBody); }
  async workspace(project: string | null, page: string | null) {
    const result = workspaceBody.parse(await this.runtime.snapshot({ project, page }));
    if (project && !result.projects.some(item => item.id === project) &&
        (result.assistant as {id?: string} | undefined)?.id !== project) {
      throw new HttpException({ error: 'Projet introuvable.' }, 404);
    }
    return result;
  }
}

@Injectable()
export class MissionService {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime) {}
  board(project: string | null) { return read(this.runtime.reads.missions(project), boardSchema); }
  task(project: string | null, id: string | null) { return read(this.runtime.reads.task(project, id), taskBody); }
}

@Injectable()
export class ActionService {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime) {}
  async execute(input: unknown) {
    const parsed = actionInput.safeParse(input);
    if (!parsed.success) throw new HttpException({ error: 'Action inconnue.' }, 400);
    let response: Result;
    try {
      response = await this.runtime.dispatch(parsed.data);
    } catch (error) {
      if ((error as {statusCode?: number})?.statusCode === 503) throw error;
      throw new HttpException({ error: error instanceof Error ? error.message : 'Action impossible.' }, 400);
    }
    return actionResult.parse(response);
  }
}
