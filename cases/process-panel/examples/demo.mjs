import { createServer } from 'node:http';
import { reportRun } from '../reporter.mjs';

const server = createServer((request, response) => response.end('Демонстрационный проект'));
let withdraw;
server.listen(5173, '127.0.0.1', () => {
  withdraw = reportRun({ name: 'Демонстрационный проект', ports: [5173] });
  console.log('Демонстрационный проект слушает порт 5173.');
});
process.on('SIGINT', async () => {
  if (withdraw) await withdraw();
  server.close();
});
