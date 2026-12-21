import { randomUUID } from 'node:crypto';
import { basename, resolve } from 'node:path';

// Call after the application's server starts listening. Ports come from the application.
export function reportRun({ path = process.cwd(), name, ports = [], panelUrl = 'http://127.0.0.1:4000' } = {}) {
  const run = {
    id: randomUUID(),
    path: resolve(path),
    name: name ?? basename(resolve(path)),
    pid: process.pid,
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    ports
  };
  let stopped = false;
  let pending = Promise.resolve();
  const publish = async () => {
    if (stopped) return;
    try {
      await fetch(`${panelUrl}/api/runs`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(run), signal: AbortSignal.timeout(3000)
      });
    } catch {
      // The panel may start later. The next heartbeat retries.
    }
  };
  pending = publish();
  const timer = setInterval(() => { pending = pending.then(publish); }, 5000);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
    try {
      await fetch(`${panelUrl}/api/runs/${run.id}`, {
        method: 'DELETE', signal: AbortSignal.timeout(3000)
      });
    } catch {
      // An abandoned report expires automatically.
    }
  };
}
