param(
    [switch]$AutoClose,
    [switch]$SkipLaunch,
    [switch]$BuildOnly,
    [switch]$UpdateUpstream,
    [string]$UpstreamTag = '',
    [string]$RuntimeDir = '',
    [string]$InstallDir = ''
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$RepoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($RuntimeDir)) {
    $legacyRuntime = Join-Path $env:USERPROFILE '.gemini\antigravity_zh_2352'
    if ((Test-Path (Join-Path $legacyRuntime 'localize.py')) -and (Test-Path (Join-Path $legacyRuntime 'zh_data.json'))) {
        $RuntimeDir = $legacyRuntime
    } else {
        $RuntimeDir = Join-Path $RepoRoot '_runtime'
    }
}
if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\antigravity'
}
$BuildScript = Join-Path $PSScriptRoot 'build_isolated.py'
$AdditionsFile = Join-Path $RepoRoot 'config\additions.json'
$TargetAsar = Join-Path $InstallDir 'resources\app.asar'
$TargetExe = Join-Path $InstallDir 'Antigravity.exe'
$BackupRoot = Join-Path $env:USERPROFILE '.gemini\antigravity_backups'
$PatchedAsar = Join-Path $RuntimeDir 'app.asar.patched'
$ReportFile = Join-Path $RuntimeDir 'build_report.json'

function Resolve-PythonExe {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Python\bin\python.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python310\python.exe')
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    $cmd = Get-Command python -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -notmatch 'WindowsApps\\python\.exe$') { return $cmd.Source }
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pyLauncher) { return $pyLauncher.Source }
    throw '未找到可用的 Python 3（需要 3.8 或更高版本），请先安装 Python 后重试。'
}

function Sync-UpstreamRuntime {
    param(
        [string]$DestDir,
        [string]$Tag,
        [switch]$ForceUpdate
    )
    $needFetch = $ForceUpdate -or -not (
        (Test-Path (Join-Path $DestDir 'localize.py')) -and
        (Test-Path (Join-Path $DestDir 'engine.js')) -and
        (Test-Path (Join-Path $DestDir 'zh_data.json'))
    )
    if (-not $needFetch) { return }

    Write-Host '[0/5] 正在从官方 Release 获取未修改上游汉化引擎（QingniaoDawn/Antigravity-YiJianHanHua）...'
    $apiUrl = if ([string]::IsNullOrWhiteSpace($Tag)) {
        'https://api.github.com/repos/QingniaoDawn/Antigravity-YiJianHanHua/releases/latest'
    } else {
        "https://api.github.com/repos/QingniaoDawn/Antigravity-YiJianHanHua/releases/tags/$Tag"
    }
    $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'agy-zh-kit' } -TimeoutSec 25
    $zipAsset = $release.assets | Where-Object { $_.name -match '^Antigravity-YiJianHanHua-windows-v.*\.zip$' } | Select-Object -First 1
    $sumAsset = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
    if (-not $zipAsset -or -not $sumAsset) {
        throw "未能从上游 Release ($($release.tag_name)) 找到 Windows 压缩包或 SHA256SUMS.txt。"
    }

    $stageDir = Join-Path $DestDir '_upstream_stage'
    if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
    $zipPath = Join-Path $stageDir $zipAsset.name
    $sumPath = Join-Path $stageDir 'SHA256SUMS.txt'

    Invoke-WebRequest -Uri $zipAsset.browser_download_url -OutFile $zipPath -TimeoutSec 60 -UseBasicParsing
    Invoke-WebRequest -Uri $sumAsset.browser_download_url -OutFile $sumPath -TimeoutSec 30 -UseBasicParsing

    $actual = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $escaped = [regex]::Escape($zipAsset.name)
    $expectedLine = (Get-Content $sumPath) | Where-Object { $_ -match $escaped } | Select-Object -First 1
    if (-not $expectedLine) { throw "SHA256SUMS.txt 中未找到 $($zipAsset.name) 的校验值。" }
    $expected = ($expectedLine -split '\s+')[0].ToLowerInvariant()
    if ($actual -ne $expected) { throw "上游压缩包 SHA-256 校验失败: $actual != $expected" }

    $unpackedDir = Join-Path $stageDir 'unpacked'
    Expand-Archive -Path $zipPath -DestinationPath $unpackedDir -Force
    $srcDir = (Get-ChildItem -Path $unpackedDir -Directory | Select-Object -First 1).FullName
    if (-not $srcDir) { $srcDir = $unpackedDir }

    New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
    foreach ($f in @('engine.js', 'localize.py', 'zh_data.json', 'README.md', 'LICENSE')) {
        $srcFile = Join-Path $srcDir $f
        if (Test-Path -LiteralPath $srcFile) {
            Copy-Item -Force -LiteralPath $srcFile -Destination (Join-Path $DestDir $f)
        }
    }
    Copy-Item -Force -LiteralPath (Join-Path $srcDir 'zh_data.json') -Destination (Join-Path $DestDir 'zh_data.orig.json')
    Copy-Item -Force -LiteralPath $sumPath -Destination (Join-Path $DestDir 'SHA256SUMS.txt')
    $meta = @{
        tag = [string]$release.tag_name
        zipName = [string]$zipAsset.name
        zipSha256 = $actual
        fetchedAt = (Get-Date -Format 'o')
    } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $DestDir 'upstream_meta.json'), $meta, [System.Text.UTF8Encoding]::new($false))
    Remove-Item -Recurse -Force $stageDir
    Write-Host "      已校验并就绪上游引擎 $($release.tag_name) ($actual)"
}

Write-Host '=== Google Antigravity 自适应简体中文重汉化工具 (agy-zh-kit) ==='
if (-not (Test-Path $TargetAsar)) { throw "未找到 Antigravity 安装包: $TargetAsar" }
if (-not (Test-Path $TargetExe)) { throw "未找到 Antigravity 主程序: $TargetExe" }

$PythonExe = Resolve-PythonExe
Sync-UpstreamRuntime -DestDir $RuntimeDir -Tag $UpstreamTag -ForceUpdate:$UpdateUpstream

if (-not $BuildOnly) {
    $running = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        if (-not $AutoClose) {
            Write-Host '[提示] 检测到 Antigravity 仍在运行。请先保存工作并退出后重试，或追加 -AutoClose 参数。' -ForegroundColor Yellow
            exit 1
        }
        Write-Host '[1/5] 正在温和关闭 Antigravity（最多等待 15 秒）...'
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
            Write-Host '[提示] 等待 15 秒后 Antigravity 仍未完全退出（可能有未保存对话框），请手动关闭后重试。' -ForegroundColor Yellow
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
    Write-Host '[1/5] 已确认 Antigravity 进程完全退出。'
} else {
    Write-Host '[1/5] 仅执行离线预构建模式（-BuildOnly），不会关闭或修改正在运行的客户端。'
}

$ExeVer = (Get-Item $TargetExe).VersionInfo.ProductVersion
$curSha = (Get-FileHash $TargetAsar -Algorithm SHA256).Hash.ToUpperInvariant()
$BackupDir = Join-Path $BackupRoot ("auto_" + $ExeVer)
$BackupAsar = Join-Path $BackupDir ("app.asar." + $ExeVer + ".bak")

$ExpectedOrigSha = ''
$ExpectedPatchedSha = ''
if (Test-Path $ReportFile) {
    $report = Get-Content -Raw -Encoding UTF8 $ReportFile | ConvertFrom-Json
    $ExpectedOrigSha = ([string]$report.original_sha256).ToUpperInvariant()
    $ExpectedPatchedSha = ([string]$report.sha256).ToUpperInvariant()
}

if (-not $BuildOnly -and $ExpectedPatchedSha -and $curSha -eq $ExpectedPatchedSha) {
    Write-Host "[2/5] 当前 Antigravity ($ExeVer) 已是最新汉化版，无需重复替换。"
} else {
    $bytes = [IO.File]::ReadAllBytes($TargetAsar)
    $markerBytes = [Text.Encoding]::ASCII.GetBytes('AGY_ZH_ENGINE_START')
    $hasMarker = $false
    $firstByte = $markerBytes[0]
    for ($idx = [Array]::IndexOf($bytes, $firstByte); $idx -ge 0 -and $idx -le ($bytes.Length - $markerBytes.Length); $idx = [Array]::IndexOf($bytes, $firstByte, $idx + 1)) {
        $match = $true
        for ($j = 1; $j -lt $markerBytes.Length; $j++) {
            if ($bytes[$idx + $j] -ne $markerBytes[$j]) { $match = $false; break }
        }
        if ($match) { $hasMarker = $true; break }
    }

    if ($hasMarker -and -not $BuildOnly) {
        Write-Host "[2/5] 检测到当前 app.asar 已包含汉化引擎印记 ($curSha)，跳过覆盖主包。"
    } else {
        if (-not (Test-Path $BackupAsar)) {
            if ($hasMarker) {
                throw "当前 app.asar 已含汉化标记且未找到 $ExeVer 的原版备份，请先确认原版备份。"
            }
            Write-Host "[2/5] 正在备份 $ExeVer 官方原版 app.asar 并校验 SHA-256..."
            New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
            Copy-Item -Force $TargetAsar $BackupAsar
            $bakSha = (Get-FileHash $BackupAsar -Algorithm SHA256).Hash.ToUpperInvariant()
            if ($bakSha -ne $curSha) { throw "备份 SHA-256 校验失败: $bakSha != $curSha" }
            [IO.File]::WriteAllText((Join-Path $BackupDir 'manifest.txt'), "version=$ExeVer`ntime=$(Get-Date -Format 'o')`nsha256=$bakSha`n", [System.Text.UTF8Encoding]::new($false))
        } else {
            Write-Host "[2/5] 复用已存在的 $ExeVer 原版备份: $BackupAsar"
        }

        if ($BuildOnly -or -not ($ExpectedOrigSha -and $ExpectedOrigSha -eq (Get-FileHash $BackupAsar -Algorithm SHA256).Hash.ToUpperInvariant() -and (Test-Path $PatchedAsar))) {
            Write-Host "[2/5] 正在离线构建带顶栏胶囊保护的 $ExeVer 全量汉化包..."
            $buildOut = & $PythonExe $BuildScript --work-dir $RuntimeDir --additions $AdditionsFile --input $BackupAsar --output $PatchedAsar --report $ReportFile 2>&1
            if ($LASTEXITCODE -ne 0) { throw "离线构建失败 (退出码 $LASTEXITCODE): $buildOut" }
            $buildOut | ForEach-Object { Write-Host "      $_" }
        }

        $report = Get-Content -Raw -Encoding UTF8 $ReportFile | ConvertFrom-Json
        $ExpectedPatchedSha = ([string]$report.sha256).ToUpperInvariant()

        if ($BuildOnly) {
            Write-Host "[完成] 预构建与校验已通过 ($PatchedAsar)。请保存工作后双击 一键汉化与更新.bat 完成替换重启。" -ForegroundColor Green
            exit 0
        }

        $patchedSha = (Get-FileHash $PatchedAsar -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($patchedSha -ne $ExpectedPatchedSha) { throw "汉化包 SHA-256 不一致: $patchedSha != $ExpectedPatchedSha" }
        if (@(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue).Count -gt 0) {
            throw '替换前检测到 Antigravity 重新启动，已安全中止。'
        }

        Write-Host '[3/5] 正在原子替换全量汉化 app.asar...'
        $tmpTarget = "$TargetAsar.zh_tmp"
        Copy-Item -Force $PatchedAsar $tmpTarget
        try {
            [System.IO.File]::Replace($tmpTarget, $TargetAsar, [NullString]::Value)
            $deployedSha = (Get-FileHash $TargetAsar -Algorithm SHA256).Hash.ToUpperInvariant()
            if ($deployedSha -ne $ExpectedPatchedSha) { throw "部署后 SHA-256 不一致: $deployedSha != $ExpectedPatchedSha" }
            Write-Host "      主包替换成功，SHA-256 复验通过: $deployedSha"
        } catch {
            Write-Host "[错误] 主包部署异常，正在自动回滚: $($_.Exception.Message)" -ForegroundColor Red
            if (Test-Path $BackupAsar) {
                $rbTmp = "$TargetAsar.rb_tmp"
                Copy-Item -Force $BackupAsar $rbTmp
                [System.IO.File]::Replace($rbTmp, $TargetAsar, [NullString]::Value)
                Write-Host '[已回滚] app.asar 已恢复为原版。' -ForegroundColor Yellow
            }
            throw
        }
    }
}

Write-Host '[4/5] 正在检查内置插件界面汉化...'
$pyPlugin = @'
import json, os, sys
sys.path.insert(0, sys.argv[1])
import localize
with open(os.path.join(sys.argv[1], 'zh_data.json'), 'r', encoding='utf-8') as f:
    data = json.load(f)
report = []
patched = localize.patch_plugin_ui(data, report)
failed_items = [r for r in report if len(r) >= 3 and r[2] is False]
print(f'BUILTIN_PLUGIN_PATCHED={patched} FAILED={len(failed_items)}')
if failed_items:
    sys.exit(2)
'@
$pyTmp = Join-Path $RuntimeDir '_patch_builtin_plugins.py'
[IO.File]::WriteAllText($pyTmp, $pyPlugin, [System.Text.UTF8Encoding]::new($false))
try {
    $pyOut = & $PythonExe $pyTmp $RuntimeDir 2>&1
    if ($LASTEXITCODE -ne 0) { throw "patch_plugin_ui 退出码 $LASTEXITCODE : $pyOut" }
    $pyOut | ForEach-Object { Write-Host "      $_" }
} finally {
    Remove-Item -Force $pyTmp -ErrorAction SilentlyContinue
}

Write-Host '[5/5] 正在确认快捷方式调试参数（保障顶栏胶囊）...'
$wsh = New-Object -ComObject WScript.Shell
$links = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Antigravity.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Antigravity.lnk')
)
foreach ($lnk in $links) {
    if (Test-Path $lnk) {
        $sc = $wsh.CreateShortcut($lnk)
        $tName = if ($sc.TargetPath) { [IO.Path]::GetFileName($sc.TargetPath) } else { '' }
        if ($tName -ieq 'Antigravity.exe' -and $sc.Arguments -notmatch '--remote-debugging-port') {
            $sc.Arguments = ($sc.Arguments + ' --remote-debugging-port=0').Trim()
            $sc.Save()
        }
    }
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
        Write-Host '正在以顶栏胶囊兼容模式启动 Antigravity...'
        Start-Process -FilePath $ExePath -ArgumentList $debugArg -WorkingDirectory $WorkDir
    }
}

Write-Host "[完成] Antigravity ($ExeVer) 全量简体中文汉化已就绪！" -ForegroundColor Green
if (-not $SkipLaunch -and (Test-Path $TargetExe)) {
    Start-AntigravitySmart $TargetExe $InstallDir
}
