# 用 AI 查询和修改旧版 Replay 工程

本页的 CLI 与 MCP 工具适用于 v1 工程。新版工作台的工程管理和导出流程见[制作指南](新版工作台.md)。

在编辑器按 `Ctrl+S` 保存工程。AI 读取指定的 JSON 文件。要保留原稿，用「文件 → 另存为…」创建工作副本。

```mermaid
flowchart LR
    A["保存工程 JSON"] --> B["查找发言或角色"]
    B --> C["预演修改"]
    C --> D["写入 JSON"]
    D --> E["在编辑器重新打开"]
```

## 连接 AI 客户端

在客户端的 MCP 设置里添加本地 `stdio` 服务，把下面的安装目录和工程路径换成自己的。源码版将 `command` 换成 Node.js 的绝对路径。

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

连接后可以直接问「找出台词里含『票数』的发言，列出发言人和片段编号」。要让 AI 保存修改，在 `args` 末尾加入 `"--write"` 并重连。

## 用 PowerShell 查询

在软件目录打开 PowerShell，执行以下命令。源码版把 `& ./runtime/node.exe` 换成 `node`。

```powershell
$project = 'D:/对局/工作副本.jinrou.json'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
& ./runtime/node.exe automation/cli.mjs --project $project replay_info
'{"query":"票数"}' | & ./runtime/node.exe automation/cli.mjs --project $project replay_timeline
```

| 想查什么 | 工具与返回值 |
| --- | --- |
| 工程时长、片段数、文件版本 | `replay_info` 返回 `revision`，修改时要用。 |
| 某句话在哪一段 | `replay_timeline` 搜台词、姓名或标题，结果里的 `id` 就是片段 ID。 |
| 一段里写了什么、画面上有什么 | `replay_clip` 传 `clipId`。加上段内秒数 `atSeconds` 可查看当时的图层。 |
| 人物、立绘差分、素材或笔记 | `replay_catalog` 按 `kind` 查询。 |
| 指定视角的导出范围 | `replay_export_range` 返回起止帧，`endFrame` 是所选范围之后的第一帧。 |

## 改一句台词

1. 从上面两个查询结果复制当前 `revision` 和目标发言的 `id`，填入下方参数，调用 `replay_edit`。`apply: false` 会列出这次修改的结果。
2. 核对后用同一组参数再调用一次，把 `apply` 改为 `true`。文件版本有变化时，先重新查询目标发言。
3. 返回编辑器，按 `Ctrl+O` 重新打开这份 JSON，选中改过的片段，点「预览本句」。

```json
{
  "revision": "从 replay_info 复制",
  "operations": [
    {
      "type": "speech_update",
      "clipId": "从 replay_timeline 复制",
      "changes": { "text": "等等。我再确认一下票数。" }
    }
  ],
  "apply": false
}
```

命令行使用同一组参数。把参数存为 `edit.json` 后运行下列命令，预演和写入都使用它。

```powershell
Get-Content -Raw -Encoding utf8 ./edit.json | & ./runtime/node.exe automation/cli.mjs --project $project --write replay_edit
```

批量插入发言用 `script_insert`，从某段更新笔记用 `note_set`。查看全部操作与字段，在安装目录运行 `& ./runtime/node.exe automation/cli.mjs tools`，或在 MCP 客户端调用 `tools/list`。
