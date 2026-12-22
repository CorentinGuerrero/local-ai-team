import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Public, fail } from './controllers.js';
import { RUNTIME, type Runtime } from './runtime.js';

// Only named resources are public. No user-supplied path reaches the filesystem.
const files = new Map<string, [string, string]>([
  ['/', ['index.html', 'text/html']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/style.css', ['style.css', 'text/css']],
  ['/vendor/manrope.woff2', ['vendor/manrope.woff2', 'font/woff2']],
  ['/missions', ['missions.html', 'text/html']],
  ['/assets/main.js', ['assets/main.js', 'text/javascript']],
  ['/assets/main.css', ['assets/main.css', 'text/css']],
]);

@Controller()
export class AssetsController {
  constructor(@Inject(RUNTIME) private readonly runtime: Runtime) {}

  @Public()
  @Get([...files.keys()])
  async asset(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const file = files.get(req.url.split('?', 1)[0]);
    if (!file) fail(404, 'Page introuvable.');
    if (!this.runtime.boardAvailable) fail(503, 'Interface indisponible. Lance npm run build:web.');
    const data = await readFile(join(this.runtime.publicDir, file[0]));
    return res.type(file[1] + (file[1].startsWith('text/') ? '; charset=utf-8' : '')).send(data);
  }
}
