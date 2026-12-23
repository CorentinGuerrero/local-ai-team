import type { IncomingMessage, ServerResponse } from 'node:http';

export const RUNTIME = Symbol('Local AI Team runtime');
export type Result = { status: number; body: unknown };
type Remote<T> = T | Promise<T>;
type Parameter = string | null;

export type Access = { ok: true; key: string; valid(): boolean };
type Denied = { ok: false; retryAfter?: number };
export interface Runtime {
  host: string;
  port: number;
  acceptsHost(host: string | undefined): boolean;
  responseHeaders(): Record<string, string>;
  publicDir: string;
  boardAvailable: boolean;
  auth: {
    serverMode: boolean;
    check(req: IncomingMessage): Access | Denied;
    login(req: IncomingMessage, password: unknown): Promise<{ ok: true; cookie: string } | Denied>;
    logout(req: IncomingMessage): { key: string; cookie: string };
  };
  refusal(retryAfter: number | undefined, message: string): Result;
  streams: {
    open(res: ServerResponse, access: Access): void;
    disconnect(key: string): void;
    close(): void;
  };
  workerStatus(): unknown;
  /** False when the worker answers: work in progress is never interrupted. */
  restartWorker(): boolean;
  snapshot(scope?: {project: string | null, page: string | null}): Promise<unknown>;
  dispatch(input: Record<string, unknown>): Promise<Result>;
  contextFor(params: URLSearchParams): Promise<Result>;
  exportMemory(project: Parameter): Remote<Result>;
  findPatch(params: URLSearchParams): Remote<{ sha: string; diff: string } | undefined>;
  completeGoogle(params: URLSearchParams): Promise<string>;
  serveVideo(req: IncomingMessage, res: ServerResponse, error: (code: number, body: unknown) => void): Promise<void>;
  reads: {
    session(cookie?: string): Result;
    projects(): Remote<Result>;
    missions(project: Parameter): Remote<Result>;
    task(project: Parameter, id: Parameter): Remote<Result>;
    memory(project: Parameter): Remote<Result>;
  };
}
