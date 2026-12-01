# Microsoft Edge WebView2 SDK

来自微软官方 NuGet 包 [Microsoft.Web.WebView2 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40)。使用稳定的 .NET Framework 4.6.2 分发程序集与 x64 原生加载器；浏览器引擎使用机器已有的 Evergreen WebView2 Runtime，不安装系统组件。

官方包地址：<https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg>

原包 SHA-256：`EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74`

| 文件 | 原包路径 | SHA-256 |
| --- | --- | --- |
| Microsoft.Web.WebView2.Core.dll | lib/net462/ | 88A3B62F45225A811CDB85DF6DFD95C2BFF9A0E43E3B04F813B125EACA56CC9F |
| Microsoft.Web.WebView2.WinForms.dll | lib/net462/ | 29FC954C3FDE1749817D158F3DD5EBE9EFD3B3CE9708D86092FB1E9F023A1CB0 |
| WebView2Loader.dll | runtimes/win-x64/native/ | 462B36FD1BE6CA9F7563466A89E57C41EF4A4DEF3E0A84FA885D203AEA4A3AAF |

许可证与第三方声明随附于本目录。重建宿主：`powershell -NoProfile -ExecutionPolicy Bypass -File desktop/build.ps1`。只使用系统编译器，不运行 NuGet 安装。
