param(
  [string]$Destination,
  [switch]$CreateShortcut,
  [switch]$KeepExistingHost
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$Destination) { $Destination = Join-Path $projectRoot 'dist/Jinrou Replay Studio' }
$target = [IO.Path]::GetFullPath($Destination).TrimEnd('\', '/')
if ($target -eq [IO.Path]::GetPathRoot($target).TrimEnd('\') -or $target -eq $projectRoot) { throw '分发目录必须是独立的软件文件夹。' }
$nodeSource = (Get-Command node.exe -ErrorAction Stop).Source
$nodeVersion = (& $nodeSource --version).Trim()
if ([int]$nodeVersion.TrimStart('v').Split('.')[0] -lt 20) { throw '现有 Node.js 版本需为20或更高。' }
$nodeLicense = Join-Path (Split-Path -Parent $nodeSource) 'LICENSE'
if (!(Test-Path -LiteralPath $nodeLicense)) { throw '未找到现有Node官方LICENSE，不制作不完整分发包。' }

$manifestPath = Join-Path $target 'distribution.json'
$targetExe = Join-Path $target '人狼 Replay Studio.exe'
if ($KeepExistingHost) {
  if (!(Test-Path -LiteralPath $manifestPath) -or !(Test-Path -LiteralPath $targetExe)) { throw 'KeepExistingHost requires an existing owned installation.' }
  $owned = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $hostRecord = @($owned.files | Where-Object { $_.path -eq '人狼 Replay Studio.exe' })
  if ($owned.name -ne '人狼 Replay Studio' -or $hostRecord.Count -ne 1 -or (Get-FileHash -LiteralPath $targetExe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hostRecord[0].sha256) { throw 'Existing host does not match the owned distribution manifest.' }
  $compiled = $targetExe
} else {
  $compiled = Join-Path $projectRoot '.build\人狼 Replay Studio.exe'
  & (Join-Path $projectRoot 'desktop\build.ps1') -OutputPath $compiled
  if ($LASTEXITCODE -ne 0) { throw '独立宿主构建失败。' }
}

$files = [ordered]@{}
$files['THIRD-PARTY-NOTICES.txt'] = Join-Path $projectRoot 'THIRD-PARTY-NOTICES.txt'
$files['templates/人狼演出模板.psd'] = Join-Path $projectRoot 'templates/人狼演出模板.psd'
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'templates/default-skin') -File -Recurse | ForEach-Object {
  $relative = $_.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
  $files[$relative] = $_.FullName
}
foreach ($file in @('index.html', 'package.json', 'server.mjs', 'desktop/server.mjs', 'desktop/studio-projects.mjs', 'desktop/psd-service.mjs', 'desktop/media-vault.mjs', 'desktop/psd-import.py', 'desktop/psd_text_variants.py', 'desktop/render-text-variants.jsx', 'docs/操作手册.html', 'docs/AI接入.md', 'assets/brand/replay-studio.png', 'assets/brand/replay-studio.ico')) {
  $files[$file] = Join-Path $projectRoot $file
}
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'docs/images') -File -Filter '*.webp' | ForEach-Object {
  $files['docs/images/' + $_.Name] = $_.FullName
}
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'automation') -File -Filter '*.mjs' | ForEach-Object {
  $files['automation/' + $_.Name] = $_.FullName
}
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'desktop/vendor') -File | Where-Object {
  $_.Extension -in '.dll', '.txt'
} | ForEach-Object { $files['desktop/vendor/' + $_.Name] = $_.FullName }
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'studio') -File | Where-Object { $_.Extension -in '.js', '.html', '.css' } | ForEach-Object {
  $files['studio/' + $_.Name] = $_.FullName
}
Get-ChildItem -LiteralPath (Join-Path $projectRoot 'src') -File -Recurse | ForEach-Object {
  $relative = $_.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
  if ($_.Extension -in '.js', '.css' -or $relative.StartsWith('src/vendor/')) {
    $files[$relative] = $_.FullName
  }
}
$files['人狼 Replay Studio.exe'] = $compiled
$files['runtime/node.exe'] = $nodeSource
$files['runtime/LICENSE-node.txt'] = $nodeLicense

# Bundle the isolated PSD parser runtime; supports repo runtime/, env overrides, or existing target runtime/.
$systemPython = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$pythonCandidates = @(
  $env:JINROU_PYTHON_HOME,
  (Join-Path $projectRoot 'runtime/python'),
  (Join-Path $target 'runtime/python')
  $(if ($systemPython) { Split-Path -Parent $systemPython.Source })
) | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'python.exe')) -and (Test-Path -LiteralPath (Join-Path $_ 'Lib') -PathType Container) }
$pythonSource = $pythonCandidates | Select-Object -First 1

$psdVendorCandidates = @(
  $env:JINROU_PSD_VENDOR,
  (Join-Path $projectRoot 'runtime/psd_vendor'),
  (Join-Path $target 'runtime/psd_vendor')
) | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'psd_tools/__init__.py')) }
$psdVendor = $psdVendorCandidates | Select-Object -First 1

if (!$pythonSource -or !$psdVendor) {
  throw ('Missing PSD parser runtime. Set JINROU_PYTHON_HOME / JINROU_PSD_VENDOR or place runtime/psd_vendor in the repo.')
}
foreach ($required in @((Join-Path $pythonSource 'python.exe'), (Join-Path $psdVendor 'psd_tools/__init__.py'), (Join-Path $psdVendor 'PIL/__init__.py'))) {
  if (!(Test-Path -LiteralPath $required)) { throw ('Missing existing PSD runtime: ' + $required) }
}
Get-ChildItem -LiteralPath $pythonSource -File | Where-Object { $_.Name -eq 'python.exe' -or $_.Extension -eq '.dll' -or $_.Name -eq 'LICENSE.txt' } | ForEach-Object {
  $files['runtime/python/' + $_.Name] = $_.FullName
}
foreach ($folder in @('Lib', 'DLLs')) {
  $base = Join-Path $pythonSource $folder
  Get-ChildItem -LiteralPath $base -File -Recurse | ForEach-Object {
    $relative = $_.FullName.Substring($pythonSource.Length).TrimStart('\', '/')
    if ($relative -notmatch '(^|[\\/])(site-packages|test|tests|__pycache__|turtledemo|idlelib|tkinter)([\\/]|$)' -and $_.Extension -ne '.pyc') {
      $files['runtime/python/' + $relative.Replace('\', '/')] = $_.FullName
    }
  }
}
Get-ChildItem -LiteralPath $psdVendor -Directory | Where-Object { $_.Name -in 'attr', 'attrs', 'numpy', 'numpy.libs', 'PIL', 'psd_tools', 'psd_tools.libs' -or $_.Name -like '*.dist-info' } | ForEach-Object {
  Get-ChildItem -LiteralPath $_.FullName -File -Recurse | ForEach-Object {
    $relative = $_.FullName.Substring($psdVendor.Length).TrimStart('\', '/')
    if ($relative -notmatch '(^|[\\/])(tests|__pycache__)([\\/]|$)' -and $_.Extension -ne '.pyc') {
      $files['runtime/psd_vendor/' + $relative.Replace('\', '/')] = $_.FullName
    }
  }
}

if (Test-Path -LiteralPath $target) {
  if (!(Test-Path -LiteralPath $manifestPath) -and (Get-ChildItem -LiteralPath $target -Force | Select-Object -First 1)) { throw '目标目录已有内容且不是本软件分发目录；请指定新的空目录。' }
  $targetExe = Join-Path $target '人狼 Replay Studio.exe'
  if (!$KeepExistingHost -and (Test-Path -LiteralPath $targetExe)) {
    try { $probe = [IO.File]::Open($targetExe, 'Open', 'Write', 'None'); $probe.Dispose() }
    catch { throw '请先关闭正在运行的独立编辑器，再更新软件。' }
  }
  $previous = if (Test-Path -LiteralPath $manifestPath) { Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json } else { $null }
  foreach ($item in $previous.files) {
    if ($files.Contains($item.path)) { continue }
    $obsolete = [IO.Path]::GetFullPath((Join-Path $target $item.path))
    if (!$obsolete.StartsWith($target + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '分发清单包含越界路径。' }
    if ((Test-Path -LiteralPath $obsolete) -and (Get-FileHash -LiteralPath $obsolete -Algorithm SHA256).Hash -eq $item.sha256) {
      Remove-Item -LiteralPath $obsolete
    }
  }
}
[IO.Directory]::CreateDirectory($target) | Out-Null
$records = @()
foreach ($entry in $files.GetEnumerator()) {
  $output = [IO.Path]::GetFullPath((Join-Path $target $entry.Key))
  if (!$output.StartsWith($target + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '分发文件路径越界。' }
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output)) | Out-Null
  $sourceHash = (Get-FileHash -LiteralPath $entry.Value -Algorithm SHA256).Hash.ToLowerInvariant()
  if (!(Test-Path -LiteralPath $output) -or (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sourceHash) {
    Copy-Item -LiteralPath $entry.Value -Destination $output -Force
  }
  $records += [ordered]@{ path = $entry.Key; sha256 = $sourceHash }
}
[IO.Directory]::CreateDirectory((Join-Path $target 'Workspace')) | Out-Null
[IO.Directory]::CreateDirectory((Join-Path $target '导出')) | Out-Null
$manifestJson = [ordered]@{ name = '人狼 Replay Studio'; node = $nodeVersion; built = (Get-Date).ToString('s'); files = $records } | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText($manifestPath, $manifestJson, (New-Object Text.UTF8Encoding($false)))

if ($CreateShortcut) {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shortcutPath = Join-Path $desktop '人狼 Replay Studio.lnk'
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = Join-Path $target '人狼 Replay Studio.exe'
  $shortcut.WorkingDirectory = $target
  $shortcut.IconLocation = (Join-Path $target 'assets/brand/replay-studio.ico') + ',0'
  $shortcut.Description = '人狼 Replay 制作器'
  $shortcut.Save()
}
Write-Output ("独立软件：" + $target)
Write-Output ("内置运行时：" + $nodeVersion + "，无需安装Node或npm依赖。")
