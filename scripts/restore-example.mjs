// Restore the author's original sample without switching branches or replacing user files.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const commit = 'd89e79024d5073b81deb0db7e70a4de3992a4979';
if (spawnSync('git', ['cat-file', '-e', commit + '^{tree}']).status !== 0) {
  execFileSync('git', ['fetch', 'origin', 'codex/example-15-player'], { stdio: 'inherit' });
}
const tree = execFileSync('git', ['ls-tree', '-rz', commit], { encoding: 'utf8' }).split('\0').filter(Boolean);
let copied = 0;
for (const line of tree) {
  const [info, name] = line.split('\t');
  const sha = info.split(' ')[2];
  const dest = name === '15人听狂村示例工程.json' ? 'Workspace/replays/' + name : name;
  if (!/^(?:Workspace\/assets\/|Workspace\/replays\/15人听狂村示例工程\.json$)/.test(dest)) continue;
  mkdirSync(dirname(dest), { recursive: true });
  const exists = existsSync(dest);
  const data = exists
    ? readFileSync(dest)
    : execFileSync('git', ['cat-file', 'blob', sha], { maxBuffer: 64 * 1024 * 1024 });
  const hash = createHash('sha1')
    .update('blob ' + data.length + '\0')
    .update(data)
    .digest('hex');
  if (hash !== sha) throw new Error('文件与示例不一致，未覆盖本地文件 ' + dest);
  if (!exists) {
    writeFileSync(dest, data, { flag: 'wx' });
    copied++;
  }
}
console.log('已核对原始示例，新增 ' + copied + ' 个本地文件。请在工作台的工程菜单中打开 4984 村。');
