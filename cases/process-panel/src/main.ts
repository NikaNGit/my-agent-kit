import { execFile } from 'node:child_process';
import { createPanelServer } from './server.js';

const server = createPanelServer();
const url = 'http://localhost:4000';
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? 'Порт 4000 уже занят. Панель не запущена.' : error.message);
  process.exitCode = 1;
});
server.listen(4000, '127.0.0.1', () => {
  console.log(`Панель доступна по адресу ${url}`);
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], error => {
      if (error) console.error('Не удалось открыть браузер. Открой адрес вручную.');
    });
  } else {
    const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
    execFile(command, [url], error => {
      if (error) console.error('Не удалось открыть браузер. Открой адрес вручную.');
    });
  }
});
