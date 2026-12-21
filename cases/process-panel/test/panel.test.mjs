import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanelServer } from '../dist/server.js';
import { reportRun } from '../reporter.mjs';

test('HTTP API groups reported runs by project and removes a withdrawn run', async (t) => {
  const server = createPanelServer();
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
  const server = createPanelServer();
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
  const server = createPanelServer();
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
  const server = createPanelServer();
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
