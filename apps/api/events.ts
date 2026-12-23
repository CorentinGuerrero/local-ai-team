import type { ServerResponse } from 'node:http';

interface Access { key: string; valid(): boolean }

export function createStreams() {
  // Open /api/events streams. Each state change sends one coalesced event so the interface
  // refreshes on change instead of polling.
  // Each stream keeps the access that opened it, and closes once that access ends.
  const watchers = new Map<ServerResponse, Access>();
  let stateVersion = 0;
  function closeStream(res: ServerResponse) {
    watchers.delete(res);
    res.end();
  }
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  function announceChange() {
    stateVersion++;
    if (changeTimer || !watchers.size) return;
    changeTimer = setTimeout(() => {
      changeTimer = undefined;
      for (const [res, access] of watchers) {
        if (access.valid()) res.write('event: change\ndata: ' + stateVersion + '\n\n');
        else closeStream(res);
      }
    }, 150);
    changeTimer.unref?.();
  }

  function open(res: ServerResponse, access: Access) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
    res.write('retry: 2000\nevent: change\ndata: ' + stateVersion + '\n\n');
    watchers.set(res, access);
    const keepAlive = setInterval(() => {
      if (!watchers.has(res)) return clearInterval(keepAlive);
      if (access.valid()) res.write(': ping\n\n');
      else closeStream(res);
    }, 25_000);
    keepAlive.unref?.();
    res.once('close', () => {
      clearInterval(keepAlive);
      watchers.delete(res);
    });
  }
  function disconnect(key: string) {
    for (const [stream, access] of watchers) if (access.key === key) closeStream(stream);
  }
  function close() {
    clearTimeout(changeTimer);
    for (const stream of watchers.keys()) closeStream(stream);
  }
  return { open, disconnect, close, announceChange };
}
