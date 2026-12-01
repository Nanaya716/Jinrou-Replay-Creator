# 人狼 Replay Studio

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
| `python -m pip install --target runtime/psd_vendor psd-tools Pillow` | 新检出源码时安装 PSD 依赖。 |
| `npm run build:host` | 编译 Windows 桌面宿主。 |
| `.\启动编辑器.cmd` | 启动源码目录的桌面编辑器，首次运行会编译宿主。 |
| `npm run package` | 生成独立版到 `dist/Jinrou Replay Studio/`。 |
| `npm run package:sync` | 保留已有宿主，更新默认发行目录。 |
| `& "./dist/Jinrou Replay Studio/runtime/node.exe" scripts/check-standalone.mjs "./dist/Jinrou Replay Studio"` | 用包内 Node.js 验证独立版。 |

## 目录职责

| 目录 | 用途 |
| --- | --- |
| `assets/brand/` | 网页、窗口和可执行文件使用的品牌图标。 |
| `templates/` | 随软件分发的布景示例 PSD，供开局页另存。 |
| `automation/` | CLI、MCP 服务及共用的工程读写与校验入口。 |
| `desktop/` | Windows 桌面宿主、桌面服务、素材存储与 PSD 解析。 |
| `desktop/vendor/` | WebView2 SDK 程序集、加载器和许可证。 |
| `docs/` | [操作手册](docs/操作手册.html)、[AI 接入](docs/AI接入.md)和[维护手册](docs/维护手册.md)。编辑器的「帮助」打开图文操作手册，截图在 `images/`。 |
| `scripts/` | Windows 独立版打包和验收脚本。 |
| `src/` | 前端入口、工程模型、时间线及音视频导出。 |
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
