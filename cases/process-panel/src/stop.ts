import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);

export class StopError extends Error {
  constructor(message: string, public readonly requiresForce = false) { super(message); }
}

export async function stopWindowsRun(run: { pid: number; startedAt: string | null }, force = false): Promise<void> {
  if (process.platform !== 'win32' || !run.startedAt) throw new Error('Остановка недоступна');
  const script = fileURLToPath(new URL('../windows/stop-run.ps1', import.meta.url));
  try {
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script,
      '-RunId', String(run.pid), '-StartedAt', run.startedAt, ...(force ? ['-Force'] : [])],
    { timeout: 60000, windowsHide: true, encoding: 'utf8' });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()) as { code: string; message: string };
    if (result.code !== 'stopped') throw new StopError(result.message, result.code === 'force-required');
  } catch (error) {
    if (error instanceof StopError) throw error;
    throw new StopError('Не удалось подтвердить остановку запуска. Проверь доступность PowerShell и CIM.');
  }
}
