import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve, win32 } from 'node:path';
import { discoverWindowsRuns } from './discovery.js';
import { StopError, stopWindowsRun } from './stop.js';

type Run = {
  id: string;
  path: string | null;
  name: string | null;
  pid: number;
  startedAt: string | null;
  ports: number[];
  source?: 'windows' | 'report';
  status?: 'running' | 'stopped';
  members?: { pid: number; startedAt: string }[];
};

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

function projectKey(path: string) {
  const windowsPath = /^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\');
  return process.platform === 'win32' || windowsPath
    ? win32.resolve(path).toLowerCase()
    : resolve(path);
}

function includesProcess(run: Run, pid: number, startedAt: string | null) {
  if (!startedAt) return false;
  const members = run.members ?? (run.startedAt ? [{ pid: run.pid, startedAt: run.startedAt }] : []);
  return members.some(member => member.pid === pid &&
    Math.abs(Date.parse(member.startedAt) - Date.parse(startedAt)) < 1000);
}

async function readReport(request: IncomingMessage): Promise<Run> {
  let body = '';
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > 8192) throw new Error('Слишком большой отчёт');
  }
  const data = JSON.parse(body);
  if (!data || typeof data.id !== 'string' || !/^[\w-]{1,100}$/.test(data.id) ||
      !Number.isSafeInteger(data.pid) || data.pid <= 0 ||
      (data.path != null && (typeof data.path !== 'string' || !(isAbsolute(data.path) || win32.isAbsolute(data.path)))) ||
      (data.name != null && typeof data.name !== 'string') ||
      (data.startedAt != null && (typeof data.startedAt !== 'string' || !Number.isFinite(Date.parse(data.startedAt)))) ||
      !Array.isArray(data.ports) || data.ports.some((port: unknown) => !Number.isInteger(port) || Number(port) < 1 || Number(port) > 65535)) {
    throw new Error('Некорректный отчёт');
  }
  return {
    id: data.id, path: data.path ?? null, name: data.name ?? null, pid: data.pid,
    startedAt: data.startedAt ?? null, ports: [...new Set<number>(data.ports)], source: 'report'
  };
}

export function createPanelServer({ discoverRuns = discoverWindowsRuns, stopRun = stopWindowsRun }: {
  discoverRuns?: () => Promise<Run[]>;
  stopRun?: (run: Run, force?: boolean) => Promise<void>;
} = {}) {
  const runs = new Map<string, { run: Run; seenAt: number }>();
  const stopped = new Map<string, Run>();
  const stopping = new Set<string>();
  const forceEligible = new Set<string>();
  let discovery: Promise<Run[]> | undefined;
  let discoveryAt = 0;
  function discover() {
    if (!discovery || Date.now() - discoveryAt > 3000) {
      discoveryAt = Date.now();
      discovery = discoverRuns();
    }
    return discovery;
  }
  return createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      const stopMatch = /^\/api\/runs\/([^/]+)\/stop(\/force)?$/.exec(path);
      if (stopMatch && request.method === 'POST') {
        const id = decodeURIComponent(stopMatch[1]);
        const force = Boolean(stopMatch[2]);
        let body = '';
        for await (const chunk of request) {
          body += String(chunk);
          if (body.length > 1024) break;
        }
        let confirmed = false;
        try { confirmed = body.length <= 1024 && JSON.parse(body)?.confirmed === true; } catch { /* Invalid confirmation. */ }
        if (force) {
          if (!confirmed) { json(response, 400, { error: 'Нужно подтвердить принудительную остановку' }); return; }
          if (!forceEligible.has(id)) { json(response, 409, { error: 'Нет подтверждённого отказа обычной остановки' }); return; }
        }
        if (stopping.has(id) || stopped.has(id)) { json(response, 409, { error: 'Запуск уже остановлен или останавливается' }); return; }
        stopping.add(id);
        forceEligible.delete(id);
        try {
          const run = (await discoverRuns()).find(item => item.id === id);
          const reportedPath = run && [...runs.values()].find(entry =>
            Date.now() - entry.seenAt <= 15000 && entry.run.path &&
            includesProcess(run, entry.run.pid, entry.run.startedAt))?.run.path;
          if (!run || !run.startedAt || run.source !== 'windows') {
            json(response, 409, { error: 'Известный запуск не найден' }); return;
          }
          if (!(run.path || reportedPath) && !confirmed) {
            json(response, 409, { error: 'Подтверди остановку неизвестного проекта', confirmationRequired: true }); return;
          }
          await stopRun(run, force);
          const { members: _members, ...record } = run;
          stopped.set(id, { ...record, path: reportedPath || record.path, status: 'stopped' });
          json(response, 200, { status: 'stopped' });
        } catch (error) {
          const requiresForce = !force && error instanceof StopError && error.requiresForce;
          if (requiresForce) forceEligible.add(id);
          json(response, 409, { error: error instanceof Error ? error.message : 'Не удалось остановить запуск', requiresForce });
        } finally { stopping.delete(id); }
        return;
      }
      if (path === '/api/runs' && request.method === 'POST') {
        let run: Run;
        try { run = await readReport(request); }
        catch { json(response, 400, { error: 'Некорректный отчёт' }); return; }
        runs.set(run.id, { run, seenAt: Date.now() });
        json(response, 200, { ok: true });
        return;
      }
      if (path === '/api/runs' && request.method === 'GET') {
        let found: Run[] = [];
        try {
          found = await discover();
          response.setHeader('x-discovery-status', process.platform === 'win32' ? 'ok' : 'unsupported');
        } catch {
          response.setHeader('x-discovery-status', 'unavailable');
        }
        const groups = new Map<string, { path: string | null; name: string | null; runs: Run[] }>();
        const reported: Run[] = [];
        for (const [id, entry] of runs) {
          if (Date.now() - entry.seenAt > 15000) { runs.delete(id); continue; }
          reported.push(entry.run);
        }
        const assignments = new Map<Run, Run[]>();
        const unmatched: Run[] = [];
        for (const report of reported) {
          let closest: Run | undefined;
          for (const candidate of found) {
            if (includesProcess(candidate, report.pid, report.startedAt) &&
                (!closest || includesProcess(closest, candidate.pid, candidate.startedAt))) {
              closest = candidate;
            }
          }
          if (!closest) { unmatched.push(report); continue; }
          const related = assignments.get(closest) ?? [];
          related.push(report);
          assignments.set(closest, related);
        }
        const active: Run[] = [];
        for (const foundRun of found) {
          const { members: _members, ...run } = foundRun;
          const related = assignments.get(foundRun) ?? [];
          active.push({
            ...run,
            path: related.find(report => report.path)?.path ?? run.path,
            name: related.find(report => report.name)?.name ?? run.name,
            ports: [...new Set([...run.ports, ...related.flatMap(report => report.ports)])]
          });
        }
        active.push(...unmatched);
        for (const run of [...active.filter(item => !stopped.has(item.id)), ...stopped.values()]) {
          const id = run.id;
          const key = run.path ? projectKey(run.path) : `unknown:${id}`;
          const group = groups.get(key) ?? { path: run.path, name: run.name, runs: [] };
          group.runs.push(run);
          groups.set(key, group);
        }
        json(response, 200, [...groups.values()]);
        return;
      }
      if (path.startsWith('/api/runs/') && request.method === 'DELETE') {
        runs.delete(path.slice('/api/runs/'.length));
        response.writeHead(204).end();
        return;
      }
      const asset = assets.get(path);
      if (request.method === 'GET' && asset) {
        const content = await readFile(new URL(`../public/${asset[0]}`, import.meta.url));
        response.writeHead(200, { 'content-type': asset[1] });
        response.end(content);
        return;
      }
      json(response, 404, { error: 'Страница не найдена' });
    } catch {
      if (!response.headersSent) json(response, 500, { error: 'Ошибка сервера' });
      else response.end();
    }
  });
}
