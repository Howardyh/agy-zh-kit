param(
    [switch]$AutoClose,
    [switch]$SkipLaunch,
    [string]$InstallDir = ''
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\antigravity'
}
$TargetAsar = Join-Path $InstallDir 'resources\app.asar'
$TargetExe = Join-Path $InstallDir 'Antigravity.exe'
$BackupRoot = Join-Path $env:USERPROFILE '.gemini\antigravity_backups'

Write-Host '=== Google Antigravity 一键还原官方英文原版 ==='
if (-not (Test-Path $TargetExe)) { throw "未找到 Antigravity 主程序: $TargetExe" }

$running = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
    if (-not $AutoClose) {
        Write-Host '[提示] 检测到 Antigravity 仍在运行。请先保存工作并退出后重试，或追加 -AutoClose 参数。' -ForegroundColor Yellow
        exit 1
    }
    foreach ($p in $running) { try { $null = $p.CloseMainWindow() } catch {} }
    $exited = $false
    for ($i = 0; $i -lt 50; $i++) {
        if (@(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue).Count -eq 0) {
            $exited = $true
            break
        }
        Start-Sleep -Milliseconds 300
    }
    if (-not $exited) {
        Write-Host '[提示] 等待 15 秒后 Antigravity 仍未退出，请手动关闭后重试。' -ForegroundColor Yellow
        exit 1
    }
}

$ExeVer = (Get-Item $TargetExe).VersionInfo.ProductVersion
$candidates = @(
    (Join-Path $BackupRoot ("auto_" + $ExeVer + "\app.asar." + $ExeVer + ".bak")),
    (Join-Path $BackupRoot ("auto_" + $ExeVer + "\app.asar.bak"))
)
$BackupAsar = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $BackupAsar) {
    throw "未在 $BackupRoot 下找到对应版本 ($ExeVer) 的原版备份 app.asar。"
}

$tmpTarget = "$TargetAsar.restore_tmp"
Copy-Item -Force $BackupAsar $tmpTarget
[System.IO.File]::Replace($tmpTarget, $TargetAsar, [NullString]::Value)
$hBak = (Get-FileHash $BackupAsar -Algorithm SHA256).Hash.ToUpperInvariant()
$hCur = (Get-FileHash $TargetAsar -Algorithm SHA256).Hash.ToUpperInvariant()
if ($hBak -ne $hCur) { throw "还原后 SHA-256 校验失败: $hCur != $hBak" }
Write-Host "[1/2] app.asar 已完整还原为 $ExeVer 官方原版 ($hCur)。"

$builtinRoot = Join-Path $env:USERPROFILE '.gemini\antigravity\builtin\plugins'
if (Test-Path $builtinRoot) {
    $restored = 0
    Get-ChildItem -Path $builtinRoot -Recurse -Filter '*.agyzhbak' -File | ForEach-Object {
        $origPath = $_.FullName.Substring(0, $_.FullName.Length - '.agyzhbak'.Length)
        Copy-Item -Force $_.FullName $origPath
        $restored++
    }
    Write-Host "[2/2] 已检查并还原 $restored 个内置插件备份文件。"
}

Write-Host "[完成] Antigravity ($ExeVer) 已恢复官方英文原版！" -ForegroundColor Green
if (-not $SkipLaunch -and (Test-Path $TargetExe)) {
    Start-Process -FilePath $TargetExe -ArgumentList '--remote-debugging-port=0' -WorkingDirectory $InstallDir
}
