# 人狼 Replay Studio 协作说明

## 仓库定位与入口

- 本仓库为「人狼 Replay Studio」的标准化源码仓库，采用零构建、零 npm 第三方依赖的原生 ESM 架构。
- 独立软件默认打包到 `dist/Jinrou Replay Studio`，可用 `-Destination` 指定安装目录。自带 Node、Python PSD 解析器与 WebView2 宿主。
- 打包与验证命令：
  - `npm run package` / `npm run package:sync` 调用 `scripts/package-standalone.ps1`。本地服务位置或脚本变更后，重启桌面软件。
  - `scripts/check-standalone.mjs`：使用独立包内 `runtime/node.exe` 验证发行目录无外部路径依赖。
- 源码分支只跟踪 `Workspace/.gitignore`。工程 JSON 的媒体和自定义字体只保存 `assets/…` 相对路径，统一从当前软件的 `Workspace/assets/…` 读取。导入的文件先写入工作区，再建立工程引用。

## 核心产品设计不变量

1. **新建工程必须零人物、零名单、零片段**：
   - 「素材与开局」可选择本地 PSD。「获取示例.psd」另存随软件分发的 `templates/人狼演出模板.psd`。工作区存在 `Workspace/assets/village-final/templates/人狼演出模板.psd` 时，也可以直接使用或下载工作区模板。
   - 导入 PSD 只带入姓名与名单头像，不自动设置人物默认立绘；默认立绘和差分在软件内单独导入，支持 1–30 人动态名单。
2. **发言、停顿与立绘差分**：
   - 发言支持连续蒙版逐行露字（兼容旧工程逐字出现）、指定字后插停顿、分段独立指定差分表情，停顿结束后切换表情并继续出字。
   - 立绘调整窗口支持按可见像素自动取景、「水平居中（全部/当前立绘）」、「自动取景（全部/当前立绘）」与「恢复基础默认 / 全部立绘恢复默认」；预览与导出共用 `src/portrait-layout.js` 与 `src/render.js`。
   - `src/render.js` 采用原子化两阶段帧渲染（先并行加载/解码图片与字体并计算边界，再单次同步重绘画布）与滑动窗口后台预热，避免首次切镜闪烁。
3. **四种标准流程与夜间讨论**：
   - 投票、处刑、夜晚结算、白天开始统一采用黑底排版与渐入淡出，由作者自行编辑文案：
     - 投票支持居中票表、高票目标行白转红过渡动画及「N 次平票」标识与追加复投轮次；
     - 处刑支持自由文案（不强制 `{name}` 封装）及可选底部贴合黑白遗照；
     - 「夜间讨论…」插入普通发言与场景起点。工作区存在 `Workspace/assets/higurashi-flow/source/jyt2.png` 时可选神社夜景。
4. **引用卡、富文本笔记与导出**：
   - 每句支持独立引用回复卡（名称、引文、立绘均可选）与渐入渐出。
   - 动态笔记支持多文本框、行内富文本样式（局部字体/字号/粗斜体/下划线/颜色）、本地字体导入与逐段更新标记。
   - 支持从同一工程选择是否保留共有频道和人狼频道，生成整局 MP4 成片或按范围导出 AVI、Premiere 分层包。预览与导出共用时间线，勾选「到白天时结束」的 BGM 从作者设定的起点播放，结束与渐出跟随所选视角中的下一次白天开始。

## AI 操作与工程文件

MCP 和命令行共用工程校验。启动时通过 `--project` 绑定已保存的 Replay JSON。桌面自动草稿另行保存。需要处理窗口内的最新内容时，先保存工程，再对保存文件或副本操作，完成后在软件中重新打开结果。

### MCP

在客户端添加本地 `stdio` 服务。`command` 使用 Node.js 的绝对路径，`args` 的第一项使用 `automation/mcp.mjs` 的绝对路径。安装版可直接使用同目录下的 `runtime/node.exe`。以下为客户端的配置示例，按实际路径替换。

```json
{
  "mcpServers": {
    "jinrou": {
      "command": "D:/安装目录/runtime/node.exe",
      "args": [
        "D:/安装目录/automation/mcp.mjs",
        "--project",
        "D:/工程/工作副本.jinrou.json"
      ]
    }
  }
}
```

通过 `tools/list` 读取参数定义，通过 `tools/call` 调用工具。服务默认为只读。需要保存时在启动参数中加 `--write`。

### 命令行

在仓库根目录运行。安装版在软件目录将 `node` 换成 `& ./runtime/node.exe`。JSON 参数可通过 UTF-8 标准输入或 `--input` 传入。

```powershell
node automation/cli.mjs tools
node automation/cli.mjs --project 'D:/工程/工作副本.jinrou.json' replay_info
$OutputEncoding = [Text.UTF8Encoding]::new($false)
'{"query":"身份揭晓"}' | node automation/cli.mjs --project 'D:/工程/工作副本.jinrou.json' replay_timeline
```

### 操作顺序

1. 用 `replay_info` 校验工程并取得 `revision`。用 `replay_timeline` 和 `replay_catalog` 查找片段、角色、差分、图层或素材的 ID。用 `replay_clip` 读取片段详情，传入 `atSeconds` 可查看段内某一时刻的可见图层。
2. 将修改放入 `replay_edit` 的 `operations`，携带当前 `revision`，先用 `apply: false` 预演。常用操作包括 `speech_update` 修改台词、`script_insert` 批量插入发言、`note_set` 更新笔记、`portrait_set` 调整立绘、`opening_set` 调整开幕背景与说明页、`reveal_update` 单独编辑片尾角色。
3. 确认预演结果后，以 `--write` 启动工具并提交 `apply: true`。版本冲突时重新读取并核对现有内容。新增记录的 ID 以保存结果为准。
4. 导出前用 `replay_export_range` 对齐起止帧，`endFrame` 为排除边界。`includeShared` 和 `includeWolves` 可分别传 `false` 跳过对应频道。MP4、AVI 和 Premiere 的实际导出在编辑器完成。

更多示例见 [AI 接入](docs/AI接入.md)。

## 工程规范

- 工程读写、CLI 和 MCP 共用当前格式校验。验证保存后重新打开时，素材引用和时间线一致。
- `Workspace/` 的本地内容及 `runtime/`、`.desktop-data/`、`.build/`、`dist/`、`导出/` 均由 Git 忽略。打包和提交前保持这些目录的数据隔离。
- `src/` 仅保留生产代码。临时验证脚本用完清理。
- 只更新网页与素材时，可对运行中的桌面端使用 `-KeepExistingHost`，再用 `Ctrl+R` 刷新。更新 Windows 标题栏或 EXE 图标时，先让软件正常退出，再打包并检查安装目录中的宿主。
- 参考文档：[README.md](README.md)、[操作手册](docs/操作手册.html)、[维护手册](docs/维护手册.md)。
