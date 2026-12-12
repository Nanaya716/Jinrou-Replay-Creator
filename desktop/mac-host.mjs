import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from '../server.mjs';

const server = createServer();
const key = createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16);
async function listen() {
  for (let port = 4173; port < 4193; port++) {
    const url = 'http://127.0.0.1:' + port + '/';
    try {
      server.listen(port, '127.0.0.1');
      await once(server, 'listening');
      return { url, owned: true };
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(850) }).catch(() => null);
      if (response?.headers.get('X-Jinrou-Workspace') === key) return { url, owned: false };
    }
  }
  throw new Error('本地端口均已被占用，请关闭其他工作台后再试。');
}

const { url, owned } = await listen();
if (process.argv.includes('--check')) {
  const res = await fetch(url);
  if (!res.ok || !(await res.text()).includes('/studio/app.js')) throw new Error('工作台入口验证失败。');
  console.log('OK', url, owned ? 'started' : 'running');
  if (owned) server.close();
} else {
  console.log(url);
  if (owned) {
    process.stdin.resume();
    process.stdin.once('end', () => server.close());
    process.once('SIGTERM', () => {
      process.stdin.destroy();
      server.close();
    });
  }
}
