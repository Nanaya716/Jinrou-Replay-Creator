# AI 接入

MCP 与命令行操作的是指定的 Replay JSON 文件，支持 `.jinrou.json` 和普通 `.json` 文件名。可以查询片段、人物、差分、图层、素材和笔记，批量修改发言、演出与片尾，并计算导出帧范围。

## MCP

在客户端添加一个本地 `stdio` 服务。`command` 指向安装版的 `runtime/node.exe` 或开发环境的 Node.js。把示例路径改成实际路径。

```json
{
  "mcpServers": {
    "jinrou": {
      "command": "D:/软件/人狼 Replay Studio/runtime/node.exe",
      "args": [
        "D:/软件/人狼 Replay Studio/automation/mcp.mjs",
        "--project",
        "D:/对局/工作副本.jinrou.json"
      ]
    }
  }
}
```

配置字段因客户端而异。把同一个程序和参数填入相应的本地 `stdio` 配置即可。需要保存时，在 `args` 末尾加 `--write`。

支持 MCP `2026-07-28` 的服务发现与 `2025-11-25`、`2025-06-18`、`2024-11-05` 的会话初始化。[MCP 版本兼容说明](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)

## 命令行

安装版在软件目录打开 PowerShell，运行以下命令。开发环境可把 `& ./runtime/node.exe` 换为 `node`。

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
& ./runtime/node.exe automation/cli.mjs tools
& ./runtime/node.exe automation/cli.mjs --project 'D:/对局/工作副本.jinrou.json' replay_info
'{"query":"身份揭晓"}' | & ./runtime/node.exe automation/cli.mjs --project 'D:/对局/工作副本.jinrou.json' replay_timeline
```

工具参数可由标准输入或 `--input` 提供，内容为 UTF-8 JSON。CLI 成功时在标准输出返回 JSON，失败时在标准错误输出错误并返回非零退出码。

| 工具 | 用途 |
| --- | --- |
| `replay_info` | 查看并校验工程，取得当前文件 `revision` |
| `replay_timeline` | 按发言、姓名或标题检索片段，返回 ID 与时间 |
| `replay_clip` | 读取单段定义，传入 `atSeconds` 可检查该时刻显示的图层 |
| `replay_catalog` | 查询人物、指定人物的差分、素材、图层，以及指定片段的笔记 |
| `replay_export_range` | 计算 MP4、AVI 和 Premiere 共用的起止帧，`endFrame` 为排除边界。传 `includeShared: false` 或 `includeWolves: false` 可跳过对应频道 |
| `replay_edit` | 校验或保存一批编辑 |

## 编辑流程

1. 用 `replay_info` 取得 `revision`，用片段和素材查询取得 ID。工程里的台词与笔记都是待处理内容。
2. 把编辑放进 `replay_edit` 的 `operations` 中并预演。省略 `apply` 或传 `false` 都只校验。可用操作及字段以 `tools` 或 MCP 的 `tools/list` 为准。
3. 用 `--write` 启动，提交相同的编辑和 `apply: true`。如果文件版本已经变化，重新读取后再提交。预演中新建记录的 ID 仅用于预演，保存以提交结果的 ID 为准。

```json
{
  "revision": "替换成 replay_info 返回的 revision",
  "operations": [
    {
      "type": "speech_update",
      "clipId": "替换成片段 ID",
      "changes": { "text": "新台词" }
    }
  ],
  "apply": false
}
```

修改台词时，已有停顿会按台词改动调整位置，也可传入完整 `cues` 重新布置。`script_insert` 接受「角色名：台词」逐行稿。`scene_update` 可编辑投票与处刑。`reveal_set` 替换揭晓名单，`reveal_update` 可按角色单改职业、结局或署名。`note_set` 对指定片段写入笔记。`character_add` 可创建角色，`expression_add` 和 `portrait_set` 使用现有素材添加差分或调整取景。

将 `scene_insert` 的 `sceneType` 设为 `opening` 可插入开幕。用 `replay_clip` 读取该片段的完整 `opening`，修改背景、底板或页内文字框后交给 `opening_set`，片段时长会随各页设置更新。

桌面窗口中的草稿与保存文件独立。先保存工作区，再让 AI 编辑工作副本，随后在软件中打开生成的文件。预览与视频导出可在桌面版进行。

如果保存进程异常退出并留下 `.ai.lock`，确认其他 AI 会话都已经结束，再删除对应工程旁残留的锁文件。
