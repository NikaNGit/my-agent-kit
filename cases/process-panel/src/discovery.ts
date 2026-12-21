import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { win32 } from 'node:path';

const execute = promisify(execFile);

export type DiscoveredRun = {
  id: string;
  path: string | null;
  name: string | null;
  pid: number;
  startedAt: string | null;
  ports: number[];
  source: 'windows';
};

// npm on Windows normally invokes node with npm-cli.js as its first argument.
export function parseNpmDevCommand(commandLine: string): { path: string | null } | null {
  const args = Array.from(commandLine.matchAll(/"([^"]*)"|([^\s"]+)/g), match => match[1] ?? match[2]);
  if (args.length < 4 || win32.basename(args[1]).toLowerCase() !== 'npm-cli.js') return null;
  const scriptArgs = args.slice(2);
  let prefix: string | null = null;
  let index = 0;
  while (index < scriptArgs.length && scriptArgs[index] !== 'run' && scriptArgs[index] !== 'run-script') {
    const arg = scriptArgs[index++];
    if (arg === '--prefix' && index < scriptArgs.length) prefix = scriptArgs[index++];
    else if (arg.startsWith('--prefix=')) prefix = arg.slice('--prefix='.length);
    else return null;
  }
  if (index >= scriptArgs.length || scriptArgs[index + 1] !== 'dev') return null;
  for (let i = index + 2; i < scriptArgs.length && scriptArgs[i] !== '--'; i++) {
    if (scriptArgs[i] === '--prefix' && i + 1 < scriptArgs.length) prefix = scriptArgs[++i];
    else if (scriptArgs[i].startsWith('--prefix=')) prefix = scriptArgs[i].slice('--prefix='.length);
    else if (scriptArgs[i] === '--workspace' || scriptArgs[i] === '-w' || scriptArgs[i].startsWith('--workspace=')) {
      return { path: null };
    }
  }
  return { path: prefix && win32.isAbsolute(prefix) ? win32.resolve(prefix) : null };
}

export async function discoverWindowsRuns(): Promise<DiscoveredRun[]> {
  if (process.platform !== 'win32') return [];
  const script = fileURLToPath(new URL('../windows/npm-runs.ps1', import.meta.url));
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
    timeout: 12000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: 'utf8'
  });
  const entries = JSON.parse(stdout.replace(/^\uFEFF/, '')) as Array<{
    pid: number; startedAt: string; commandLine: string;
  }>;
  const runs: DiscoveredRun[] = [];
  for (const entry of entries) {
    if (entry.pid === process.pid || !entry.commandLine || !entry.startedAt) continue;
    const command = parseNpmDevCommand(entry.commandLine);
    if (!command) continue;
    let name: string | null = null;
    let path = command.path;
    if (path) {
      try {
        const pkg = JSON.parse(await readFile(win32.join(path, 'package.json'), 'utf8'));
        name = typeof pkg.name === 'string' ? pkg.name : win32.basename(path);
      } catch {
        path = null;
      }
    }
    runs.push({
      id: `windows:${entry.pid}:${entry.startedAt}`, path, name, pid: entry.pid,
      startedAt: entry.startedAt, ports: [], source: 'windows'
    });
  }
  return runs;
}
