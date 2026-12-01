import { createServer } from '../server.mjs';

// The desktop owns this pipe; even a crashed host closes it and releases its server.
const server = createServer();
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
process.stdin.resume();
process.stdin.once('end', stop);
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
server.once('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? '桌面编辑器的 17844 端口被占用。请关闭此前的桌面编辑器后重试；不会改换地址，以免草稿分散。'
    : error.message);
  process.exitCode = 1;
  process.stdin.destroy();
});
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error('需要 Node.js 20 或更高版本。');
  process.exit(1);
}
server.once('listening', () => console.log('REPLAY_DESKTOP_READY http://127.0.0.1:17844/'));
server.listen(17844, '127.0.0.1');

