param([string]$OutputPath = '人狼 Replay Studio.exe')
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw '需要 Windows 自带的 .NET Framework 4.x 编译器。' }
Push-Location -LiteralPath $projectRoot
try {
  $resolvedOutput = if ([IO.Path]::IsPathRooted($OutputPath)) { [IO.Path]::GetFullPath($OutputPath) } else { [IO.Path]::GetFullPath((Join-Path $projectRoot $OutputPath)) }
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($resolvedOutput)) | Out-Null
  & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$resolvedOutput" '/win32manifest:desktop\app.manifest' '/win32icon:assets\brand\replay-studio.ico' /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll '/reference:desktop\vendor\Microsoft.Web.WebView2.Core.dll' '/reference:desktop\vendor\Microsoft.Web.WebView2.WinForms.dll' 'desktop\Program.cs'
  if ($LASTEXITCODE -ne 0) { throw '桌面宿主编译失败。' }
} finally { Pop-Location }
