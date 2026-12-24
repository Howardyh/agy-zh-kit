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
        $winLeft = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
        if ($winLeft.Count -eq 0) {
            $exited = $true
            break
        }
        Start-Sleep -Milliseconds 300
    }
    if (-not $exited) {
        Write-Host '[提示] 等待 15 秒后 Antigravity 仍未退出，请手动关闭后重试。' -ForegroundColor Yellow
        exit 1
    }
    $appRootPrefix = $InstallDir.TrimEnd('\') + '\'
    $findBackend = {
        $list = @()
        $list += Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue
        $list += Get-Process -Name 'language_server*' -ErrorAction SilentlyContinue | Where-Object {
            try { $_.Path -and $_.Path.StartsWith($appRootPrefix, [StringComparison]::OrdinalIgnoreCase) } catch { $true }
        }
        @($list)
    }
    for ($i = 0; $i -lt 16; $i++) {
        if ((& $findBackend).Count -eq 0) { break }
        Start-Sleep -Milliseconds 250
    }
    $orphans = & $findBackend
    foreach ($op in $orphans) {
        try { if ($op.MainWindowHandle -eq 0) { Stop-Process -Id $op.Id -Force -ErrorAction SilentlyContinue } } catch {}
    }
    for ($i = 0; $i -lt 8; $i++) {
        if ((& $findBackend).Count -eq 0) { break }
        Start-Sleep -Milliseconds 250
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

function Start-AntigravitySmart([string]$ExePath, [string]$WorkDir) {
    $debugArg = '--remote-debugging-port=0'
    $launched = $false
    try {
        $wshLocal = New-Object -ComObject WScript.Shell
        $roots = @(
            @{ Path = [Environment]::GetFolderPath('Programs'); Rank = 1 },
            @{ Path = [Environment]::GetFolderPath('Desktop'); Rank = 2 },
            @{ Path = [Environment]::GetFolderPath('CommonPrograms'); Rank = 3 },
            @{ Path = [Environment]::GetFolderPath('CommonDesktopDirectory'); Rank = 4 }
        )
        $cands = @()
        foreach ($r in $roots) {
            $d = [string]$r.Path
            if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }
            $lnks = @()
            $lnks += Get-ChildItem -LiteralPath $d -Filter '*Antigravity*.lnk' -File -ErrorAction SilentlyContinue
            Get-ChildItem -LiteralPath $d -Directory -ErrorAction SilentlyContinue | ForEach-Object {
                $lnks += Get-ChildItem -LiteralPath $_.FullName -Filter '*Antigravity*.lnk' -File -ErrorAction SilentlyContinue
            }
            foreach ($lnk in $lnks) {
                $bn = $lnk.BaseName
                if ($bn -notmatch '(独立代理|代理|proxy)' -or $bn -match '(uninstall|卸载)') { continue }
                $sc = $wshLocal.CreateShortcut($lnk.FullName)
                $t = ([string]$sc.TargetPath).Trim()
                $a = ([string]$sc.Arguments).Trim()
                $w = ([string]$sc.WorkingDirectory).Trim()
                $validT = $false
                if ($t -and (Test-Path -LiteralPath $t)) {
                    $validT = $true
                    $ms = [regex]::Matches($a, '"([^"]+\.(?:vbs|ps1|bat|cmd))"')
                    foreach ($m in $ms) {
                        if ($m.Groups[1].Value -and -not (Test-Path -LiteralPath $m.Groups[1].Value)) { $validT = $false }
                    }
                }
                $cands += [PSCustomObject]@{
                    Kind             = if ($validT) { 'shortcut_target' } else { 'shortcut_shell' }
                    Priority         = if ($validT) { 0 } else { 10 }
                    RootRank         = [int]$r.Rank
                    LnkPath          = $lnk.FullName
                    TargetPath       = if ($validT) { $t } else { '' }
                    Arguments        = if ($validT) { $a } else { '' }
                    WorkingDirectory = if ($validT) { $w } else { '' }
                }
            }
        }
        $best = $cands | Sort-Object Priority, RootRank, LnkPath | Select-Object -First 1
        if ($best) {
            Write-Host '检测到独立代理快捷方式，正在通过独立代理启动 Antigravity...'
            if ($best.Kind -eq 'shortcut_target' -and $best.TargetPath) {
                $tFile = [IO.Path]::GetFileName($best.TargetPath)
                $launchWd = if ($best.WorkingDirectory -and (Test-Path -LiteralPath $best.WorkingDirectory)) { $best.WorkingDirectory } else { Split-Path -Parent $best.TargetPath }
                if ($tFile -ieq 'Antigravity.exe') {
                    $finalArgs = if ($best.Arguments -match '--remote-debugging-port') { $best.Arguments } else { ($best.Arguments + ' ' + $debugArg).Trim() }
                    Start-Process -FilePath $best.TargetPath -ArgumentList $finalArgs -WorkingDirectory $launchWd
                } elseif ($best.Arguments) {
                    Start-Process -FilePath $best.TargetPath -ArgumentList $best.Arguments -WorkingDirectory $launchWd
                } else {
                    Start-Process -FilePath $best.TargetPath -WorkingDirectory $launchWd
                }
                $launched = $true
            } elseif ($best.LnkPath) {
                Start-Process -FilePath $best.LnkPath
                $launched = $true
            }
        }
    } catch {
        $launched = $false
    }
    if (-not $launched -and $ExePath -and (Test-Path -LiteralPath $ExePath)) {
        Start-Process -FilePath $ExePath -ArgumentList $debugArg -WorkingDirectory $WorkDir
    }
}

Write-Host "[完成] Antigravity ($ExeVer) 已恢复官方英文原版！" -ForegroundColor Green
if (-not $SkipLaunch -and (Test-Path $TargetExe)) {
    Start-AntigravitySmart $TargetExe $InstallDir
}
