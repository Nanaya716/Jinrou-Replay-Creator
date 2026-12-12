# 人狼 Replay Studio

将月下人狼的文字对局做成日式人狼 REPLAY。用一份剧本调整对白、停顿、立绘和投票，再分别预览公开、共有者、人狼或全部频道。可一次导出共有者版和人狼版 MP4 及各自的 SRT 字幕。

**[制作指南](docs/新版工作台.md) · [剧本导入格式](docs/剧本导入.md) · [维护与验证](docs/维护手册.md)**

## 快速开始

安装 Node.js 20 或更高版本。项目使用原生 ES 模块，启动前无需安装 npm 依赖。

```sh
git clone https://github.com/Nanaya716/Jinrou-Replay-Creator.git
cd Jinrou-Replay-Creator
npm start
```

用桌面 Chrome 打开 [本地工作台](http://127.0.0.1:4173/)。服务只监听本机。点击左上角工程名可以新建工程、打开 JSON 或 ZIP，也可进入[旧版工作台](http://127.0.0.1:4173/index.html)。

新工程直接使用[原版 PSD 模板](templates/人狼演出模板.psd)的木纹框、左侧名单、立绘区、右侧笔记板和底部全宽对白框。默认布景和字体可离线使用。只有导入其他 PSD 文件时才需要安装 Python 解析依赖。

| 想做的事 | 操作 |
| --- | --- |
| 试剪 4984 村 | 在 Git 仓库中运行 `npm run sample`，再从工程菜单打开 15 人示例。素材来自[独立示例分支](https://github.com/Nanaya716/Jinrou-Replay-Creator/tree/codex/example-15-player)，不会覆盖内容不同的本地文件。 |
| 制作自己的对局 | 新建工程，点「导入剧本」。可先填入内置短示例，核对各频道，再换成自己的日志。 |
| 在 Mac 上启动 | 安装 Xcode 命令行工具后运行 `npm run app:mac`，双击 `dist/人狼 Replay Studio.app`。启动器使用本机 Node 和此仓库，移动仓库后请重新打包。 |
| 备份或换电脑 | 自动保存位于 `Workspace/projects/`。工程菜单可打包含全部频道和媒体的 ZIP，单独的 JSON 只记录相对路径。 |
| 使用旧工程 | 新版可将 v1 JSON 作为副本导入。AVI、Premiere 分层包及 v1 CLI / MCP 仍由旧版提供。 |

## 验证

在仓库根目录运行 `npm test`。恢复示例后，以下两条命令可检查时间轴和成片排版。

```sh
npm run verify
npm run verify:frames
```

第一条检查素材、字幕隔离、存活人数和每个片段的帧边界。第二条逐帧比较四种视点在原版和新版中的可见图层，包括出字、表情、投票和身份揭晓。

## 环境

| 用途 | 所需环境 |
| --- | --- |
| 浏览器版开发 | Node.js 20 或更高版本、现代浏览器。前端使用原生 ES 模块，无需安装 npm 依赖。 |
| MP4 导出 | 浏览器或 WebView2 需支持文件保存选择器和 WebCodecs 的 H.264 编码。导出音轨还需 AAC 编码。 |
| Windows 桌面版 | Windows x64、.NET Framework 4.6.2 或更高版本、Microsoft Edge WebView2 Runtime。编译宿主还需 PowerShell 7（`pwsh`）和 .NET Framework 的 64 位 `csc.exe`。 |
| 从源码导入 PSD | Python 3、`psd-tools` 和 Pillow，已验证环境为 64 位 CPython 3.12。Windows 下从 `runtime/python/python.exe` 或 PATH 加载解释器。 |
| 打包 Windows 独立版 | 需要上述桌面编译环境、带官方 `LICENSE` 的 Node.js 发行版，以及包含 `Lib/`、`DLLs/` 的完整 Python 安装和 PSD 依赖。打包后的程序自带 Node.js、Python 和 PSD 依赖。 |

## 基础开发命令

在仓库根目录执行。

| 命令 | 用途 |
| --- | --- |
| `npm start` | 启动开发服务，默认地址为 `http://127.0.0.1:4173`。 |
| `python -m pip install --target runtime/psd_vendor psd-tools Pillow` | 导入自定义 PSD 所需的可选依赖。 |
| `npm run build:host` | 编译 Windows 桌面宿主。 |
| `.\启动编辑器.cmd` | 启动源码目录的桌面编辑器，首次运行会编译宿主。 |
| `npm run package` | 生成独立版到 `dist/Jinrou Replay Studio/`。 |
| `npm run package:sync` | 保留已有宿主，更新默认发行目录。 |
| `& "./dist/Jinrou Replay Studio/runtime/node.exe" scripts/check-standalone.mjs "./dist/Jinrou Replay Studio"` | 用包内 Node.js 验证独立版。 |

## 目录职责

| 目录 | 用途 |
| --- | --- |
| `assets/brand/` | 网页、窗口和可执行文件使用的品牌图标。 |
| `templates/` | 原始分层 PSD 与从原工程提取的默认布景、数字光栅、字体及许可。 |
| `automation/` | 旧版 v1 工程的 CLI、MCP 服务及共用的工程读写与校验入口。 |
| `studio/` | 新版界面、v2 工程、分视点时间线、导入、取景和音视频导出。 |
| `desktop/` | Mac 启动器、Windows 桌面宿主、本地工程服务、素材存储与 PSD 解析。 |
| `desktop/vendor/` | WebView2 SDK 程序集、加载器和许可证。 |
| `docs/` | [操作手册](docs/操作手册.html)、[AI 接入](docs/AI接入.md)和[维护手册](docs/维护手册.md)。旧版的「帮助」打开图文操作手册，截图在 `images/`。 |
| `scripts/` | Mac 启动器、Windows 独立版打包、示例恢复和验收脚本。 |
| `src/` | 旧版入口、v1 模型与导出。两版共享原版画面渲染器、流程演出、素材处理与色彩转换。 |
| `src/locales/` | 中英文界面词典。 |
| `src/media/` | 媒体地址解析、音频播放及轨道时段计算。 |
| `src/panels/` | 属性控件、发言检查器和角色面板。 |
| `src/rendering/` | 逐帧求值、立绘边界计算、图像与文字绘制。 |
| `src/script-editor/` | 脚本列表、发言与停顿、引用卡及流程编辑器。 |
| `src/studio/` | 工作台的文件操作、撤销、快捷键、场景与导出窗口。 |
| `src/validation/` | 工程、素材、图层、片段与字段校验。 |
| `src/vendor/mediabunny/`、`src/vendor/ui-sdk/` | 分别提供 MP4 封装，以及拖动、事件和数值步长处理。 |
| `Workspace/` | 工程资源。源码版从仓库根目录读取，独立版从 EXE 同级目录读取。首次打包到新目录会创建空工作区，更新已有安装会保留其中的数据。`assets/imported/` 存放导入媒体，`assets/fonts/` 存放字体，`assets/higurashi-flow/source/` 存放夜景背景。 |
| `runtime/` | 本地运行时和 PSD 依赖。`python/` 为解释器，`psd_vendor/` 为 Python 库。 |
| `.build/`、`dist/` | 打包时生成的宿主中间文件和可分发的软件。 |
| `.desktop-data/` | 桌面 WebView2 的本机数据、缓存和自动草稿。 |
