import { ActionService, MissionService, ProjectService } from './services.js';
import 'reflect-metadata';
import { ApiErrors } from './errors.js';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AccessGuard, MissionsController, ProjectsController, SessionController, WorkspaceController } from './controllers.js';
import { AssetsController } from './assets.js';
import { RUNTIME, type Runtime } from './runtime.js';

export async function createApi(runtime: Runtime) {
  @Module({
    controllers: [SessionController, ProjectsController, MissionsController, WorkspaceController, AssetsController],
    providers: [ActionService, ProjectService, MissionService, { provide: APP_GUARD, useClass: AccessGuard }, { provide: RUNTIME, useValue: runtime }],
  })
  class ApiModule {}

  const adapter = new FastifyAdapter({ exposeHeadRoutes: false, bodyLimit: 65_536 });
  const fastify = adapter.getInstance();
  fastify.addHook('onRoute', route => {
    if (route.url === '/api/login') route.bodyLimit = 4096;
  });
  fastify.addHook('onRequest', async (request, reply) => {
    reply.headers(runtime.responseHeaders());
    if (!runtime.acceptsHost(request.headers.host)) {
      return reply.code(403).send({ error: 'Hôte invalide.' });
    }
    if (request.method === 'POST') {
      const schemes = runtime.auth.serverMode ? ['http://', 'https://'] : ['http://'];
      if (request.headers['content-type'] !== 'application/json' ||
          !schemes.some(scheme => request.headers.origin === scheme + request.headers.host)) {
        return reply.code(403).send({ error: 'Origine invalide.' });
      }
    }
  });
  fastify.addHook('preClose', async () => runtime.streams.close());
  const app = await NestFactory.create<NestFastifyApplication>(ApiModule, adapter, {
    bodyParser: false, abortOnError: false, logger: ['error', 'warn'],
  });
  app.useGlobalFilters(new ApiErrors());
  await app.init();
  await fastify.ready();
  return app;
}
