import { ActionService, MissionService, ProjectService } from './services.js';
import { Body, Controller, Get, HttpCode, HttpException, Inject, Injectable, Post, Req, Res, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RUNTIME, type Access, type Result, type Runtime } from './runtime.js';

const PUBLIC = Symbol('public');
export const Public = () => SetMetadata(PUBLIC, true);
type AuthorizedRequest = FastifyRequest & { access: Access };

export function fail(status: number, error: string): never {
  throw new HttpException({ error }, status);
}

function respond({ status, body }: Result) {
  if (status >= 400) throw new HttpException(body as Record<string, unknown>, status);
  return body;
}

function params(req: FastifyRequest) {
  return new URL(req.url, 'http://localhost').searchParams;
}

function refuse(runtime: Runtime, res: FastifyReply, retryAfter: number | undefined, message: string) {
  if (retryAfter) res.header('Retry-After', String(retryAfter));
  return respond(runtime.refusal(retryAfter, message));
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime, private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    if (this.reflector.get(PUBLIC, context.getHandler())) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<AuthorizedRequest>();
    const access = this.runtime.auth.check(req.raw);
    if (access.ok === false) {
      refuse(this.runtime, http.getResponse(), access.retryAfter, 'Authentification requise.');
      return false;
    }
    req.access = access;
    return true;
  }
}

@Controller()
export class SessionController {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime) {}

  @Public()
  @Get('/api/session')
  session(@Req() req: FastifyRequest) {
    return respond(this.runtime.reads.session(req.headers.cookie));
  }

  @Public()
  @Post('/api/login')
  @HttpCode(200)
  async login(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply, @Body() input: {password?: unknown}) {
    if (!this.runtime.auth.serverMode) fail(404, 'Page introuvable.');
    const result = await this.runtime.auth.login(req.raw, input?.password);
    if (result.ok === false) return refuse(this.runtime, res, result.retryAfter, 'Mot de passe incorrect.');
    res.header('Set-Cookie', result.cookie);
    return { ok: true };
  }

  @Public()
  @Post('/api/logout')
  @HttpCode(200)
  logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    if (!this.runtime.auth.serverMode) fail(404, 'Page introuvable.');
    const { key, cookie } = this.runtime.auth.logout(req.raw);
    if (key) this.runtime.streams.disconnect(key);
    res.header('Set-Cookie', cookie);
    return { ok: true };
  }

  @Public()
  @Get('/oauth/google/callback')
  async google(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const target = await this.runtime.completeGoogle(params(req));
    return res.code(302).header('Location', target).header('Referrer-Policy', 'no-referrer').send();
  }
}

@Controller('api')
export class ProjectsController {
  constructor(private readonly service: ProjectService, @Inject(RUNTIME) private readonly runtime: Runtime) {}

  @Get(['v1/workspace', 'state'])
  workspace(@Req() req: FastifyRequest) {
    const query = params(req);
    return this.service.workspace(query.get('project'), query.get('page'));
  }

  @Get('projects')
  async projects() { return this.service.list(); }

  @Get('memory')
  async memory(@Req() req: FastifyRequest) {
    return this.service.memory(params(req).get('project'));
  }

  @Get('memory/context')
  async context(@Req() req: FastifyRequest) {
    return respond(await this.runtime.contextFor(params(req)));
  }

  @Get('memory/export')
  async download(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const body = respond(await this.runtime.exportMemory(params(req).get('project')));
    return res.header('Content-Disposition', 'attachment; filename="memoire.md"').type('text/markdown; charset=utf-8').send(body);
  }
}

@Controller('api')
export class MissionsController {
  constructor(private readonly service: MissionService, @Inject(RUNTIME) private readonly runtime: Runtime) {}

  @Get('v1/missions')
  async board(@Req() req: FastifyRequest) {
    return this.service.board(params(req).get('project'));
  }

  @Get('task')
  async task(@Req() req: FastifyRequest) {
    const query = params(req);
    return this.service.task(query.get('project'), query.get('id'));
  }

  @Get('patch')
  async patch(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const patch = await this.runtime.findPatch(params(req));
    if (!patch) fail(404, 'Diff introuvable.');
    return res.header('Content-Disposition', 'attachment; filename="local-ai-team-' + patch.sha.slice(0, 12) + '.patch"')
      .type('text/plain; charset=utf-8').send(patch.diff);
  }
}

@Controller('api')
export class WorkspaceController {
  constructor(private readonly service: ActionService, @Inject(RUNTIME) private readonly runtime: Runtime) {}

  @Get('worker')
  worker() { return this.runtime.workerStatus(); }

  // Handled by the API itself, since every other action needs the worker.
  @Post('worker/restart')
  @HttpCode(200)
  restart() {
    if (!this.runtime.restartWorker()) fail(409, 'Le worker fonctionne déjà.');
    return { ok: true };
  }

  @Post('action')
  @HttpCode(200)
  async action(@Body() input: Record<string, unknown>, @Res() res: FastifyReply) {
    const result = await this.service.execute(input);
    return res.code(result.status).send(result.body);
  }

  @Get('events')
  events(@Req() req: AuthorizedRequest, @Res() res: FastifyReply) {
    res.hijack();
    this.runtime.streams.open(res.raw, req.access);
  }

  @Get('video')
  async video(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    res.hijack();
    const send = (code: number, body: unknown) => {
      res.raw.writeHead(code, this.runtime.responseHeaders());
      res.raw.end(JSON.stringify(body));
    };
    try {
      await this.runtime.serveVideo(req.raw, res.raw, send);
    } catch (error) {
      // After hijack Fastify no longer writes an error response.
      if (res.raw.headersSent) return res.raw.destroy();
      if ((error as {statusCode?: number})?.statusCode === 503) return send(503, { error: 'Worker indisponible.' });
      send(500, { error: 'Lecture vidéo impossible.' });
    }
  }
}
