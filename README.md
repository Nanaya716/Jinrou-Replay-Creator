# 人狼 Replay Studio

面向日式人狼对局的视频 Replay 制作器。支持以单份 PSD 定义讨论布景、名单与引用版位，在工作台内编排发言、停顿差分、富文本动态笔记、投票处刑与夜间流程，并导出为 MP4、逐帧 AVI 或 Adobe Premiere Pro 分层交换包。

- 创作者使用说明见 [操作手册](docs/操作手册.html)
- 架构与维护细节见 [维护手册](docs/维护手册.md)
- AI 工作流、MCP 与命令行配置见 [AI 接入](docs/AI接入.md)

## 目录结构

```text
.
├── index.html               # 主工作台页面入口
├── server.mjs               # 本地 HTTP 服务与素材库 / PSD 导入接口
├── src/                     # 前端编辑器、渲染合成与导出核心（原生 ESM，无构建步骤）
├── desktop/                 # Windows WebView2 桌面宿主（C#）、桌面服务与 PSD Python worker
├── automation/              # MCP 与 JSON 命令行，共用工程校验及编辑逻辑
├── assets/brand/            # 软件图标
├── Workspace/               # 本地项目素材，目录内的数据由 Git 忽略
├── docs/                    # 操作手册与维护手册
├── scripts/                 # 独立版打包与验收脚本
├── 启动编辑器.cmd            # Windows 桌面宿主快速启动脚本
└── 浏览器版编辑器.cmd        # Windows 浏览器模式快速启动脚本
```

## 快速开始

### 运行环境
- **Node.js >= 20**。前端使用原生 ES 模块，启动时无需 `npm install`。MP4 封装和数值框使用的库随源码提供。
- Windows 桌面宿主构建需要 PowerShell 7、`.NET Framework 4.x`（`csc.exe`）与 WebView2 Runtime。
- PSD 导入需要 Python 3。可运行 `python -m pip install --target runtime/psd_vendor psd-tools Pillow`。如使用另一套 Python，通过下方环境变量指定。

### 常用命令

```bash
# 启动本地开发服务（浏览器访问 http://127.0.0.1:4173）
npm start

# 编译 Windows 桌面宿主（生成根目录 人狼 Replay Studio.exe，已忽略不入库）
npm run build:host

# 打包独立软件到 dist/Jinrou Replay Studio
npm run package

# 更新默认发行目录中的代码与资源，之后重启软件
npm run package:sync
```

## 本地工程与素材

工程 JSON 可以放在桌面，也可以保存在 `Workspace/工程/`。从桌面导入一张图片后，软件会在 `Workspace/assets/imported/` 保存一份按 SHA-256 命名的副本。工程记录 `assets/imported/<哈希>.<扩展名>`，之后移动桌面原图仍可预览、编辑和导出。新导入的音视频、自定义字体和 PSD 提取的图片采用同一规则。旧工程内嵌的媒体和字体仍可读取。

换电脑时，将工程 JSON 与整份 `Workspace` 复制到新机器。把 `Workspace` 放在**实际启动的那份软件**旁，用「文件 → 打开工程」选择 JSON。若 JSON 本来就放在 `Workspace/工程/`，复制工作区一次即可。Git 只记录占位文件；工作区里的哈希文件可能被多份工程共用，清理缓存时应保留。

| 本地目录 | 用途 |
| --- | --- |
| `Workspace/assets/imported/` | 图片、音视频、自定义字体、导入的 PSD 原件及其提取图片 |
| `Workspace/assets/village-final/` | 可选布景素材。将默认 PSD 放在 `templates/人狼演出模板.psd` |
| `Workspace/assets/higurashi-flow/source/` | 可选神社夜景 `jyt2.png` |
| `Workspace/assets/fonts/` | 可选常用字库。空工作区使用系统字形 |
| `Workspace/assets/立绘搜集/` | 可选立绘库，按角色分目录 |
| `Workspace/portrait-aliases.json` | 可选角色别名，每项为 `["显示名", ["别名"]]` |
| `Workspace/replays/` | 自行保存的工程副本和对局日志 |

仓库和独立软件都在各自根目录读取 `Workspace`。在 Windows 上，独立软件的 `Workspace` 可用目录联接指向现有工作区。Git 只跟踪 `Workspace/.gitignore`，发行包创建空工作区。

### 可选环境变量（开发期）

未设置的选项使用本地工作区和默认运行环境。

| 变量名 | 用途 |
| --- | --- |
| `REPLAY_PORT` | 覆盖 `server.mjs` 浏览器开发服务端口（默认 `4173`） |
| `JINROU_PORTRAIT_DIR` | 指定本地人物立绘库目录，供 `/api/portrait-library` 读取 |
| `JINROU_IMPORTED_DIRS` | 额外素材库只读查找目录（多路径使用系统分隔符 `;` / `:` 分隔） |
| `JINROU_SAMPLE_REPLAY_DIR` | 指定示例对局 Markdown 目录，供 `/api/sample-replay` 读取 |
| `JINROU_PYTHON` / `JINROU_PYTHON_HOME` | 指定开发期或打包期使用的 Python 可执行文件 / 根目录 |
| `JINROU_PSD_VENDOR` | 指定 `psd_tools` / `Pillow` 依赖目录（默认读取 `runtime/psd_vendor`） |

## 创作者工作流概览

1. **导入布景**。在「素材与开局」选择自己的 PSD。工作区已配置模板时，可在同一页直接使用或下载。图层写法见[操作手册](docs/操作手册.html#psd)。
2. **配置人物与立绘**：管理 1–30 人动态生存名单，批量导入立绘与差分；立绘调整窗口支持按可见像素自动取景、单张/全部水平居中与恢复默认。
3. **编写脚本与停顿**：逐句编写发言，在指定字后插入停顿并按分段独立指定差分表情；支持引用回复卡、富文本动态笔记与场景切换。
4. **编排流程**：插入开幕说明、投票、处刑、夜晚结算、白天开始与逐人身份揭晓。选中「开幕说明」后，可更换各页共用的背景并调整白框与遮罩。每页在一个文字框中编辑，首行作为标题，选中文字可单独上色。身份揭晓可设置真实职业、结局、立绘及可选署名。
5. **保存与导出**。按 `Ctrl+S` 保存 `.jinrou.json` 工程。导出时可分别选择是否保留共有频道和人狼频道，预览该视角并整局保存 `.mp4`。也可按起止片段导出 AVI 或 Premiere 分层包。勾选 BGM 的「到白天时结束」，结束点和渐出会跟随所选视角的下次白天开始。
