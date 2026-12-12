import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.platform !== 'darwin') throw new Error('请在 macOS 上编译启动器。');
const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
process.chdir(root);
const app = path.join(root, 'dist', '人狼 Replay Studio.app');
const dir = path.join(app, 'Contents');
const bin = path.join(dir, 'MacOS', 'Replay');
const temp = path.join(root, '.build', 'Replay.iconset');
const id = 'io.nanaya716.jinrou.replay';
if (existsSync(app)) {
  if (!readFileSync(path.join(dir, 'Info.plist'), 'utf8').includes(id)) throw new Error('目标位置已有其他应用。');
  rmSync(app, { recursive: true });
}
for (const d of [temp, path.dirname(bin), path.join(dir, 'Resources')]) mkdirSync(d, { recursive: true });
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });
const info = {
  CFBundleExecutable: 'Replay',
  CFBundleName: '人狼 Replay Studio',
  CFBundleIdentifier: id,
  CFBundlePackageType: 'APPL',
  CFBundleVersion: '2',
  CFBundleShortVersionString: '2.0',
  CFBundleIconFile: 'Replay',
  JinrouRoot: root,
  JinrouNode: process.execPath,
  LSMinimumSystemVersion: '13.0',
};
const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
writeFileSync(
  path.join(dir, 'Info.plist'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>' +
    Object.entries(info)
      .map(([key, value]) => '<key>' + key + '</key><string>' + esc(value) + '</string>')
      .join('\n') +
    '</dict></plist>\n'
);
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2]) {
    run('/usr/bin/sips', [
      '-z',
      String(size * scale),
      String(size * scale),
      'assets/brand/replay-studio.png',
      '--out',
      path.join(temp, 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png'),
    ]);
  }
run('/usr/bin/iconutil', ['-c', 'icns', temp, '-o', path.join(dir, 'Resources', 'Replay.icns')]);
run('swiftc', [
  '-O',
  '-swift-version',
  '5',
  '-target',
  (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
  'desktop/MacLauncher.swift',
  '-o',
  bin,
]);
run('codesign', ['--sign', '-', '--force', app]);
run('codesign', ['--verify', '--strict', app]);
execFileSync(bin, ['--check'], { stdio: 'inherit' });
console.log(app);
