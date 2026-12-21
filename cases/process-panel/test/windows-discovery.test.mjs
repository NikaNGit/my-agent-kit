import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from '../dist/server.js';
import { discoverWindowsRuns } from '../dist/discovery.js';

test('Windows finds an existing npm dev run without a reporter', {
  skip: process.platform !== 'win32' || !process.env.npm_execpath,
  timeout: 60000
}, async (t) => {
  const cwd = fileURLToPath(new URL('./fixtures/unregistered/', import.meta.url));
  const child = spawn(process.execPath, [process.env.npm_execpath, 'run', 'dev', '--', '--example'], {
    cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(async () => {
    child.stdin.end();
    if (child.exitCode === null) await once(child, 'exit');
  });
  const ready = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', data => {
      output += String(data);
      const match = output.match(/fixture ready (\d+) (\S+)/);
      if (match) resolve({ pid: Number(match[1]), startedAt: match[2] });
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Fixture exited: ${code}`)));
  });
  const server = createPanelServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/runs`);
  assert.equal(response.headers.get('x-discovery-status'), 'ok');
  const groups = await response.json();
  const run = groups.flatMap(group => group.runs).find(run => run.pid === child.pid);
  assert.equal(run?.source, 'windows');
  assert.equal(run.path, null);
  assert.deepEqual(run.ports, []);
  const found = (await discoverWindowsRuns()).find(item => item.pid === child.pid);
  const member = found?.members?.find(item => item.pid === ready.pid);
  assert.ok(member, `Fixture child ${ready.pid} missing from ${JSON.stringify(found?.members)}`);
  assert.ok(Math.abs(Date.parse(member.startedAt) - Date.parse(ready.startedAt)) < 1000,
    `Fixture timestamps differ: ${member.startedAt} / ${ready.startedAt}`);
  await fetch(`http://127.0.0.1:${server.address().port}/api/runs`, {
    method: 'POST', body: JSON.stringify({
      id: 'fixture-report', path: cwd, name: 'Fixture', ...ready, ports: [5173]
    })
  });
  const updated = await (await fetch(`http://127.0.0.1:${server.address().port}/api/runs`)).json();
  const group = updated.find(item => item.path === cwd);
  assert.equal(group?.runs[0].pid, child.pid);
  assert.deepEqual(group?.runs[0].ports, [5173]);
  assert.equal(updated.flatMap(item => item.runs).filter(item => item.pid === ready.pid).length, 0);
});
