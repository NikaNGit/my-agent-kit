process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
console.log('fixture ready', process.pid, new Date(Date.now() - process.uptime() * 1000).toISOString());
