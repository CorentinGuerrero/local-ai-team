import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

// The browser and MCP clients read { error } for both parser and domain errors.
@Catch()
export class ApiErrors implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (reply.sent) return;
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'object' && 'error' in body && !('statusCode' in body)) {
        return reply.code(exception.getStatus()).send(body);
      }
    }
    const status = exception instanceof HttpException ? exception.getStatus()
      : Number((exception as {statusCode?: number})?.statusCode);
    const messages: Record<number, string> = {
      503: 'Worker momentanément indisponible.', 400: 'Requête invalide.', 404: 'Page introuvable.', 413: 'Contenu trop long.', 415: 'Format invalide.',
    };
    if (Object.hasOwn(messages, status)) return reply.code(status).send({ error: messages[status] });
    console.error('Local AI Team · erreur HTTP', exception);
    return reply.code(500).send({ error: 'Erreur interne.' });
  }
}
