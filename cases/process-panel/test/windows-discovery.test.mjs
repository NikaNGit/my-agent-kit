import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from '../dist/server.js';

test('Windows finds an existing npm dev run without a reporter', {
  skip: process.platform !== 'win32' || !process.env.npm_execpath,
  timeout: 30000
}, async (t) => {
  const cwd = fileURLToPath(new URL('./fixtures/unregistered/', import.meta.url));
  const child = spawn(process.execPath, [process.env.npm_execpath, 'run', 'dev', '--', '--example'], {
    cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(async () => {
    child.stdin.end();
    if (child.exitCode === null) await once(child, 'exit');
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', data => { if (String(data).includes('fixture ready')) resolve(); });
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
});
