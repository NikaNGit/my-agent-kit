import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanelServer } from '../dist/server.js';
import { reportRun } from '../reporter.mjs';
import { parseNpmDevCommand } from '../dist/discovery.js';

test('npm dev commands accept arguments and reject other scripts', () => {
  const npm = '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"';
  assert.deepEqual(parseNpmDevCommand(`${npm} run dev -- --port 5173`), { path: null });
  assert.deepEqual(parseNpmDevCommand(`${npm} --prefix "D:\\work\\demo" run dev`), { path: 'D:\\work\\demo' });
  assert.equal(parseNpmDevCommand(`${npm} run build`), null);
  assert.equal(parseNpmDevCommand('node server.js run dev'), null);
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
