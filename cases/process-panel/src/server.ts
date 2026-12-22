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

async function readStopOptions(request: IncomingMessage): Promise<{ confirmed?: boolean; ids?: unknown } | null> {
  let body = '';
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > 16384) return null;
  }
  try { return body ? JSON.parse(body) : {}; } catch { return null; }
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
  async function stopOne(id: string, force: boolean, confirmed: boolean) {
    const failure = (status: number, error: string, extra = {}) => ({ status, body: { error, ...extra } });
    if (force && !confirmed) return failure(400, 'Нужно подтвердить принудительную остановку');
    if (force && !forceEligible.has(id)) return failure(409, 'Нет подтверждённого отказа обычной остановки');
    if (stopping.has(id) || stopped.has(id)) return failure(409, 'Запуск уже остановлен или останавливается');
    stopping.add(id);
    forceEligible.delete(id);
    try {
      const run = (await discoverRuns()).find(item => item.id === id);
      const reportedPath = run && [...runs.values()].find(entry =>
        Date.now() - entry.seenAt <= 15000 && entry.run.path &&
        includesProcess(run, entry.run.pid, entry.run.startedAt))?.run.path;
      if (!run || !run.startedAt || run.source !== 'windows') return failure(409, 'Известный запуск не найден');
      if (!(run.path || reportedPath) && !confirmed) return failure(409, 'Подтверди остановку неизвестного проекта', { confirmationRequired: true });
      await stopRun(run, force);
      const { members: _members, ...record } = run;
      stopped.set(id, { ...record, path: reportedPath || record.path, status: 'stopped' });
      return { status: 200, body: { status: 'stopped' } };
    } catch (error) {
      const requiresForce = !force && error instanceof StopError && error.requiresForce;
      if (requiresForce) forceEligible.add(id);
      return failure(409, error instanceof Error ? error.message : 'Не удалось остановить запуск', { requiresForce });
    } finally { stopping.delete(id); }
  }
  return createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (path === '/api/runs/stop-selected' && request.method === 'POST') {
        const options = await readStopOptions(request);
        const ids = options?.ids;
        if (options?.confirmed !== true || !Array.isArray(ids) || !ids.length || ids.length > 100 ||
            ids.some(id => typeof id !== 'string' || !id.length || id.length > 200)) {
          json(response, 400, { error: 'Подтверди список выбранных запусков' }); return;
        }
        const results = [];
        for (const id of new Set<string>(ids)) {
          const result = await stopOne(id, false, true);
          results.push({ id, httpStatus: result.status, ...result.body });
        }
        json(response, 200, { results }); return;
      }
      const stopMatch = /^\/api\/runs\/([^/]+)\/stop(\/force)?$/.exec(path);
      if (stopMatch && request.method === 'POST') {
        const id = decodeURIComponent(stopMatch[1]);
        const force = Boolean(stopMatch[2]);
        const options = await readStopOptions(request);
        const result = await stopOne(id, force, options?.confirmed === true);
        json(response, result.status, result.body);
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
