import { parseArgs } from 'node:util';
import { openProjectFile } from './project.mjs';
import { callReplayTool, replayTools } from './tools.mjs';

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    project: { type: 'string' }, write: { type: 'boolean' }, input: { type: 'string' }, help: { type: 'boolean' },
  } });
  const [tool, ...extra] = positionals;
  if (extra.length) throw new Error('请提供工具名，通过 --input 或标准输入传入 JSON 参数。');
  if (values.help || !tool) {
    console.log('node automation/cli.mjs --project <file.json> [--write] <tool> [--input <JSON>]');
    console.log('用 tools 查看工具和参数定义。');
  } else if (tool === 'tools') console.log(JSON.stringify({ tools: replayTools }, null, 2));
  else {
    let input = values.input;
    if (input === undefined && !process.stdin.isTTY) {
      input = '';
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) {
        input += chunk;
        if (Buffer.byteLength(input) > 4 * 1024 * 1024) throw new Error('输入 JSON 超过 4 MiB。');
      }
    }
    const args = input?.trim() ? JSON.parse(input) : {};
    const project = await openProjectFile(values.project, { writable: values.write });
    console.log(JSON.stringify(await callReplayTool(project, tool, args), null, 2));
  }
} catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
}
