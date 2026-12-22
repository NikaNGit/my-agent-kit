import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanelServer } from '../dist/server.js';
import { reportRun } from '../reporter.mjs';
import { parseNpmDevCommand } from '../dist/discovery.js';
import { StopError } from '../dist/stop.js';

test('selected stops require confirmation and report partial results independently', async (t) => {
  const baseRun = { path: 'D:\\work\\demo', pid: 42, startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  const runs = [{ ...baseRun, id: 'a' }, { ...baseRun, id: 'b', pid: 43, path: null }, { ...baseRun, id: 'c', pid: 44 }];
  const attempts = [];
  const server = createPanelServer({ discoverRuns: async () => runs,
    stopRun: async run => { attempts.push(run.id); if (run.id === 'b') throw new StopError('Windows требует /F', true); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs`;
  const stop = confirmed => fetch(`${base}/stop-selected`, { method: 'POST', body: JSON.stringify({ ids: ['a', 'b'], confirmed }) });
  assert.equal((await stop(false)).status, 400);
  assert.deepEqual(attempts, []);
  const response = await stop(true);
  assert.equal(response.status, 200);
  const { results } = await response.json();
  assert.deepEqual(results.map(item => [item.id, item.httpStatus]), [['a', 200], ['b', 409]]);
  assert.equal(results[1].requiresForce, true);
  assert.deepEqual(attempts, ['a', 'b']);
  const groups = await (await fetch(base)).json();
  assert.equal(groups.flatMap(group => group.runs).find(run => run.id === 'a').status, 'stopped');
  assert.notEqual(groups.flatMap(group => group.runs).find(run => run.id === 'b').status, 'stopped');
  const missing = await fetch(`${base}/stop-selected`, { method: 'POST', body: JSON.stringify({
    ids: Array.from({ length: 101 }, (_, index) => `missing-${index}`), confirmed: true
  }) });
  assert.equal(missing.status, 200);
  assert.equal((await missing.json()).results.length, 101);
});

test('an unknown project requires confirmation and retains its stopped status', async (t) => {
  const run = { id: 'unknown', path: null, name: null, pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  let discovered = [run];
  const attempts = [];
  const server = createPanelServer({ discoverRuns: async () => discovered,
    stopRun: async item => { attempts.push(item.id); discovered = []; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs`;
  const stop = body => fetch(`${base}/unknown/stop`, { method: 'POST', body });
  assert.equal((await stop()).status, 409);
  assert.equal((await stop('{"confirmed":false}')).status, 409);
  assert.deepEqual(attempts, []);
  assert.equal((await stop('{"confirmed":true}')).status, 200);
  const groups = await (await fetch(base)).json();
  assert.equal(groups[0].path, null);
  assert.equal(groups[0].runs[0].status, 'stopped');
  assert.deepEqual(attempts, ['unknown']);
});

test('force stop requires a prior Windows refusal and explicit confirmation', async (t) => {
  const run = { id: 'first', path: 'D:\\work\\demo', name: 'Demo', pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  let discovered = [run];
  const attempts = [];
  const server = createPanelServer({ discoverRuns: async () => discovered,
    stopRun: async (item, force) => {
      attempts.push([item.id, force]);
      if (!force) throw new StopError('Windows требует /F', true);
      discovered = [];
    } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs/first/stop`;
  const force = confirmed => fetch(`${base}/force`, { method: 'POST', body: JSON.stringify({ confirmed }) });
  assert.equal((await force(true)).status, 409);
  const refusal = await fetch(base, { method: 'POST' });
  assert.equal(refusal.status, 409);
  assert.equal((await refusal.json()).requiresForce, true);
  assert.equal((await force(false)).status, 400);
  assert.equal((await force(true)).status, 200);
  assert.equal((await force(true)).status, 409);
  const groups = await (await fetch(base.replace('/first/stop', ''))).json();
  assert.equal(groups[0].runs[0].status, 'stopped');
  assert.deepEqual(attempts, [['first', false], ['first', true]]);
});

test('other stop errors do not enable force stop', async (t) => {
  const run = { id: 'first', path: 'D:\\work\\demo', pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  const server = createPanelServer({ discoverRuns: async () => [run],
    stopRun: async () => { throw new StopError('Запуск изменился'); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs/first/stop`;
  const response = await fetch(base, { method: 'POST' });
  assert.deepEqual(await response.json(), { error: 'Запуск изменился', requiresForce: false });
  assert.equal((await fetch(`${base}/force`, { method: 'POST', body: '{"confirmed":true}' })).status, 409);
});

test('a failed forced stop reports the reason and leaves the run active', async (t) => {
  const run = { id: 'first', path: 'D:\\work\\demo', pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  const server = createPanelServer({ discoverRuns: async () => [run],
    stopRun: async (_item, force) => {
      if (!force) throw new StopError('Windows требует /F', true);
      throw new StopError('Не удалось подтвердить завершение');
    } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs`;
  const normal = await fetch(`${base}/first/stop`, { method: 'POST' });
  assert.equal((await normal.json()).requiresForce, true);
  const forced = await fetch(`${base}/first/stop/force`, {
    method: 'POST', body: JSON.stringify({ confirmed: true })
  });
  assert.equal(forced.status, 409);
  assert.deepEqual(await forced.json(), { error: 'Не удалось подтвердить завершение', requiresForce: false });
  const groups = await (await fetch(base)).json();
  assert.equal(groups[0].runs[0].status ?? 'running', 'running');
});

test('a replacement run is not stopped after an earlier force confirmation becomes stale', async (t) => {
  const run = { id: 'original', path: 'D:\\work\\demo', pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows' };
  let discovered = [run];
  const attempts = [];
  const server = createPanelServer({ discoverRuns: async () => discovered,
    stopRun: async (_item, force) => { attempts.push(force); throw new StopError('Windows требует /F', true); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/runs/original/stop`;
  assert.equal((await fetch(base, { method: 'POST' })).status, 409);
  discovered = [{ ...run, id: 'replacement', startedAt: '2026-12-01T11:00:00.000Z' }];
  assert.equal((await fetch(`${base}/force`, { method: 'POST', body: '{"confirmed":true}' })).status, 409);
  assert.deepEqual(attempts, [false]);
});

test('stopping one known run retains its status and leaves a new run independent', async (t) => {
  const first = { id: 'first', path: 'D:\\work\\demo', name: 'Demo', pid: 42,
    startedAt: '2026-12-01T10:00:00.000Z', ports: [5173], source: 'windows' };
  const next = { ...first, id: 'next', startedAt: '2026-12-01T11:00:00.000Z' };
  let discovered = [first];
  const stopped = [];
  const server = createPanelServer({ discoverRuns: async () => discovered,
    stopRun: async run => { stopped.push(run.id); discovered = []; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/runs/first/stop`, { method: 'POST' })).status, 200);
  discovered = [next];
  const groups = await (await fetch(`${base}/api/runs`)).json();
  assert.deepEqual(groups[0].runs.map(run => [run.id, run.status ?? 'running']),
    [['next', 'running'], ['first', 'stopped']]);
  assert.deepEqual(stopped, ['first']);
});

test('npm dev commands accept arguments and reject other scripts', () => {
  const npm = '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"';
  assert.deepEqual(parseNpmDevCommand(`${npm} run dev -- --port 5173`), { path: null });
  assert.deepEqual(parseNpmDevCommand(`${npm} --prefix "D:\\work\\demo" run dev`), { path: 'D:\\work\\demo' });
  assert.deepEqual(parseNpmDevCommand(`${npm} --silent --prefix="D:\\work folder" run dev`), { path: 'D:\\work folder' });
  assert.deepEqual(parseNpmDevCommand(`${npm} --workspace demo run dev`), { path: null });
  assert.equal(parseNpmDevCommand(`${npm} run build`), null);
  assert.equal(parseNpmDevCommand('node server.js run dev'), null);
});

test('a reported child enriches its npm run without duplicating it', async (t) => {
  const server = createPanelServer({ discoverRuns: async () => [{
    id: 'npm', path: null, name: null, pid: 10, startedAt: '2026-12-01T10:00:00.000Z',
    ports: [], source: 'windows',
    members: [{ pid: 20, startedAt: '2026-12-01T10:00:01.000Z' }]
  }] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({
    id: 'report', path: 'D:\\work\\demo', name: 'Demo', pid: 20,
    startedAt: '2026-12-01T10:00:01.000Z', ports: [5173]
  }) });
  const groups = await (await fetch(`${base}/api/runs`)).json();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].path, 'D:\\work\\demo');
  assert.equal(groups[0].runs[0].pid, 10);
  assert.deepEqual(groups[0].runs[0].ports, [5173]);
  assert.equal(groups[0].runs[0].members, undefined);
});

test('nested npm runs associate reports with the closest npm parent', async (t) => {
  const time = '2026-12-01T10:00:00.000Z';
  const members = [10, 20, 30].map(pid => ({ pid, startedAt: time }));
  const server = createPanelServer({ discoverRuns: async () => [
    { id: 'outer', path: null, name: null, pid: 10, startedAt: time, ports: [], source: 'windows', members },
    { id: 'inner', path: null, name: null, pid: 20, startedAt: time, ports: [], source: 'windows', members: members.slice(1) }
  ] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({
    id: 'child', path: 'D:\\work\\inner', name: 'Inner', pid: 30, startedAt: time, ports: [5173]
  }) });
  const groups = await (await fetch(`${base}/api/runs`)).json();
  assert.equal(groups.find(group => group.path === 'D:\\work\\inner').runs[0].pid, 20);
});

test('discovered runs appear in the HTTP list without registration', async (t) => {
  const server = createPanelServer({
    discoverRuns: async () => [{
      id: 'windows:42:2026', path: null, name: null, pid: 42,
      startedAt: '2026-12-01T10:00:00.000Z', ports: [], source: 'windows'
    }]
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const groups = await (await fetch(`http://127.0.0.1:${server.address().port}/api/runs`)).json();
  assert.equal(groups[0].path, null);
  assert.equal(groups[0].runs[0].pid, 42);
  assert.equal(groups[0].runs[0].source, 'windows');
});

test('HTTP API groups reported runs by project and removes a withdrawn run', async (t) => {
  const server = createPanelServer({ discoverRuns: async () => [] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const report = async (id, pid) => fetch(`${base}/api/runs`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, path: 'D:\\work\\demo', name: 'demo', pid, ports: [5173] })
  });
  assert.equal((await report('first', 123)).status, 200);
  assert.equal((await report('second', 456)).status, 200);
  const groups = await (await fetch(`${base}/api/runs`)).json();
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].runs.map(run => run.pid), [123, 456]);
  assert.equal((await fetch(`${base}/api/runs/first`, { method: 'DELETE' })).status, 204);
  const remaining = await (await fetch(`${base}/api/runs`)).json();
  assert.deepEqual(remaining[0].runs.map(run => run.pid), [456]);
});

test('the reporter publishes and withdraws its own run', async (t) => {
  const server = createPanelServer({ discoverRuns: async () => [] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const panelUrl = `http://127.0.0.1:${server.address().port}`;
  const withdraw = reportRun({ name: 'Пример', ports: [5173], panelUrl });
  let groups = [];
  for (let attempt = 0; attempt < 40 && groups.length === 0; attempt++) {
    groups = await (await fetch(`${panelUrl}/api/runs`)).json();
    if (!groups.length) await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(groups[0].name, 'Пример');
  assert.equal(groups[0].runs[0].pid, process.pid);
  assert.deepEqual(groups[0].runs[0].ports, [5173]);
  await withdraw();
  assert.deepEqual(await (await fetch(`${panelUrl}/api/runs`)).json(), []);
});

test('the panel serves its interface and rejects invalid reports', async (t) => {
  const server = createPanelServer({ discoverRuns: async () => [] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Локальные проекты/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/style.css`)).status, 200);
  const invalid = await fetch(`${base}/api/runs`, {
    method: 'POST', body: JSON.stringify({ id: 'bad', pid: 1, ports: [70000] })
  });
  assert.equal(invalid.status, 400);
});

test('equivalent Windows paths share a project group', async (t) => {
  const server = createPanelServer({ discoverRuns: async () => [] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [id, path] of [['a', 'D:\\Work\\Demo'], ['b', 'd:/work/demo/']]) {
    const response = await fetch(`${base}/api/runs`, {
      method: 'POST', body: JSON.stringify({ id, path, pid: 1, ports: [] })
    });
    assert.equal(response.status, 200);
  }
  const groups = await (await fetch(`${base}/api/runs`)).json();
  assert.equal(groups.length, 1);
});
