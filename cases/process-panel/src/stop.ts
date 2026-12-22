import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);

export async function stopWindowsRun(run: { pid: number; startedAt: string | null }): Promise<void> {
  if (process.platform !== 'win32' || !run.startedAt) throw new Error('Остановка недоступна');
  const script = fileURLToPath(new URL('../windows/stop-run.ps1', import.meta.url));
  try {
    await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script,
      '-RunId', String(run.pid), '-StartedAt', run.startedAt], { timeout: 30000, windowsHide: true });
  } catch {
    throw new Error('Не удалось подтвердить остановку запуска');
  }
}
