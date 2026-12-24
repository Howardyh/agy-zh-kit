param(
    [string]$AppVersion = '',
    [long]$OrigSize = 0,
    [string]$OrigSha256 = '',
    [string]$UpstreamTag = '',
    [string]$UpstreamZipName = '',
    [string]$UpstreamZipSha256 = '',
    [string]$Notes = '',
    [string]$BuildReportPath = '',
    [string]$UpstreamDir = '',
    [switch]$IncludeUpstreamAsset,
    [switch]$SkipPush,
    [switch]$SkipRelease
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$HistoryPath = Join-Path $RepoRoot 'versions\history.json'
$ChangelogPath = Join-Path $RepoRoot 'CHANGELOG.md'
$ReadmePath = Join-Path $RepoRoot 'README.md'
$PrivacyScript = Join-Path $RepoRoot 'tests\privacy_check.mjs'
$GhExe = 'C:\Program Files\GitHub CLI\gh.exe'

function Resolve-GitExe {
    $cmd = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    $desktopBase = Join-Path $env:LOCALAPPDATA 'GitHubDesktop'
    if (Test-Path $desktopBase) {
        $found = Get-ChildItem -Path $desktopBase -Directory -Filter 'app-*' |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName 'resources\app\git\cmd\git.exe' } |
            Where-Object { Test-Path $_ } |
            Select-Object -First 1
        if ($found) { return $found }
    }
    throw '未找到 git.exe，请先安装 Git 或 GitHub Desktop。'
}

function Resolve-NodeExe {
    $cmd = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    $cand = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path $cand) { return $cand }
    throw '未找到 node.exe，无法运行 Zero-PII 隐私门禁脚本。'
}

$GitExe = Resolve-GitExe
$NodeExe = Resolve-NodeExe
$LocalZhDir = if ([string]::IsNullOrWhiteSpace($UpstreamDir)) {
    Join-Path $env:USERPROFILE '.gemini\antigravity_zh_2352'
} else {
    $UpstreamDir
}
if ([string]::IsNullOrWhiteSpace($BuildReportPath)) {
    $BuildReportPath = Join-Path $LocalZhDir 'build_report.json'
}

# 自动从 build_report.json 与当前本机客户端补齐参数
if (Test-Path $BuildReportPath) {
    $rep = Get-Content -Raw -Encoding UTF8 $BuildReportPath | ConvertFrom-Json
    if ([string]::IsNullOrWhiteSpace($AppVersion)) { $AppVersion = [string]$rep.app_version }
    if ([string]::IsNullOrWhiteSpace($OrigSha256)) { $OrigSha256 = ([string]$rep.original_sha256).ToUpperInvariant() }
    if ($OrigSize -le 0 -and $rep.original_size) { $OrigSize = [long]$rep.original_size }
}
$targetAsar = Join-Path $env:LOCALAPPDATA 'Programs\antigravity\resources\app.asar'
if ($OrigSize -le 0 -and (Test-Path $targetAsar)) {
    $OrigSize = (Get-Item $targetAsar).Length
}
if ([string]::IsNullOrWhiteSpace($AppVersion)) {
    throw '无法自动确定 AppVersion，请显式传入 -AppVersion 参数。'
}
$OrigSha256 = $OrigSha256.ToUpperInvariant()

$history = Get-Content -Raw -Encoding UTF8 $HistoryPath | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($UpstreamTag)) {
    $latestZip = Get-ChildItem -Path $LocalZhDir -Filter 'Antigravity-YiJianHanHua-windows-v*.zip' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($latestZip -and $latestZip.Name -match '-(v[0-9.]+)\.zip$') {
        $UpstreamTag = $matches[1]
        $UpstreamZipName = $latestZip.Name
        $UpstreamZipSha256 = (Get-FileHash $latestZip.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    } else {
        $UpstreamTag = [string]$history.latestUpstreamTag
    }
}
if ([string]::IsNullOrWhiteSpace($UpstreamZipName) -and -not [string]::IsNullOrWhiteSpace($UpstreamTag)) {
    $UpstreamZipName = "Antigravity-YiJianHanHua-windows-$UpstreamTag.zip"
}
if ([string]::IsNullOrWhiteSpace($UpstreamZipSha256)) {
    $zipCand = Join-Path $LocalZhDir $UpstreamZipName
    if (Test-Path $zipCand) {
        $UpstreamZipSha256 = (Get-FileHash $zipCand -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}
if ([string]::IsNullOrWhiteSpace($Notes)) {
    $Notes = "适配 Antigravity ${AppVersion}：离线构建与顶栏双胶囊免疫校验通过（上游 $UpstreamTag）"
}

$today = (Get-Date).ToString('yyyy-MM-dd')
$versionsList = @($history.versions)
$existingIdx = -1
for ($i = 0; $i -lt $versionsList.Count; $i++) {
    if ($versionsList[$i].appVersion -eq $AppVersion) {
        $existingIdx = $i
        break
    }
}
$entry = [ordered]@{
    appVersion = $AppVersion
    date = $today
    origSize = $OrigSize
    origSha256 = $OrigSha256
    upstreamTag = $UpstreamTag
    upstreamZipName = $UpstreamZipName
    upstreamZipSha256 = $UpstreamZipSha256
    includeUpstreamAsset = [bool]$IncludeUpstreamAsset
    notes = $Notes
}
if ($existingIdx -ge 0) {
    $prev = $versionsList[$existingIdx]
    $entry.date = $prev.date
    if (-not $PSBoundParameters.ContainsKey('Notes')) { $entry.notes = $prev.notes }
    if (-not $PSBoundParameters.ContainsKey('IncludeUpstreamAsset')) { $entry.includeUpstreamAsset = [bool]$prev.includeUpstreamAsset }
    $versionsList[$existingIdx] = [pscustomobject]$entry
} else {
    $versionsList += [pscustomobject]$entry
}

# 按语义版本号升序存储
$versionsList = $versionsList | Sort-Object {
    $parts = $_.appVersion -split '\.'
    [version]::new(
        [int]$parts[0],
        $(if ($parts.Count -gt 1) { [int]$parts[1] } else { 0 }),
        $(if ($parts.Count -gt 2) { [int]$parts[2] } else { 0 }),
        $(if ($parts.Count -gt 3) { [int]$parts[3] } else { 0 })
    )
}
$latestEntry = $versionsList[$versionsList.Count - 1]
$history.latestAppVersion = $latestEntry.appVersion
$history.latestUpstreamTag = $latestEntry.upstreamTag
$history.versions = @($versionsList)

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($HistoryPath, ($history | ConvertTo-Json -Depth 10) + "`n", $utf8NoBom)

# 重写 CHANGELOG 自动区块（倒序最新在前）
$descList = @($versionsList)
[array]::Reverse($descList)
$clLines = @()
foreach ($v in $descList) {
    $sizeStr = ('{0:N0}' -f [long]$v.origSize)
    $clLines += "## v$($v.appVersion) ($($v.date))"
    $clLines += "- **对应客户端**：Google Antigravity ``$($v.appVersion)``（原版 ``app.asar`` 大小 ``$sizeStr`` B）"
    $clLines += "- **原版 SHA-256**：``$($v.origSha256)``"
    $clLines += "- **上游汉化引擎**：``QingniaoDawn/Antigravity-YiJianHanHua`` ``$($v.upstreamTag)``"
    $clLines += "- **说明**：$($v.notes)"
    $clLines += ''
}
$clBody = ($clLines -join "`n").TrimEnd()
$clRaw = [IO.File]::ReadAllText($ChangelogPath, $utf8NoBom)
$clNew = [regex]::Replace(
    $clRaw,
    '(?s)(<!-- AUTO_CHANGELOG_START -->).*?(<!-- AUTO_CHANGELOG_END -->)',
    "`$1`n$clBody`n`$2"
)
[IO.File]::WriteAllText($ChangelogPath, $clNew, $utf8NoBom)

# 重写 README 徽章与兼容表自动区块
$tblLines = @(
    '| 客户端版本 | 适配日期 | 原版 `app.asar` 大小 | 原版 SHA-256（前 16 位） | 上游汉化版本 | 更新说明 |',
    '| :--- | :--- | ---: | :--- | :--- | :--- |'
)
foreach ($v in $descList) {
    $sizeStr = ('{0:N0}' -f [long]$v.origSize)
    $shortSha = if ($v.origSha256.Length -ge 16) { $v.origSha256.Substring(0, 16) } else { $v.origSha256 }
    $tblLines += "| **``$($v.appVersion)``** | $($v.date) | $sizeStr B | ``$shortSha`` | ``$($v.upstreamTag)`` | $($v.notes) |"
}
$tblBody = ($tblLines -join "`n")
$rmRaw = [IO.File]::ReadAllText($ReadmePath, $utf8NoBom)
$rmNew = [regex]::Replace(
    $rmRaw,
    '(?s)(<!-- AUTO_VERSION_TABLE_START -->).*?(<!-- AUTO_VERSION_TABLE_END -->)',
    "`$1`n$tblBody`n`$2"
)
$badges = @(
    "[![Antigravity](https://img.shields.io/badge/Antigravity-$($latestEntry.appVersion)-2563EB.svg)](./versions/history.json)",
    "[![Upstream](https://img.shields.io/badge/%E4%B8%8A%E6%B8%B8%E8%AF%8D%E5%85%B8-$($latestEntry.upstreamTag)-10B981.svg)](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)",
    "[![Topbar Guard](https://img.shields.io/badge/%E9%A1%B6%E6%A0%8F%E8%83%B6%E5%9B%8A%E9%98%B2%E8%AF%AF%E7%BF%BB-%E5%B7%B2%E5%90%AF%E7%94%A8-0EA5E9.svg)](#%E8%A7%A3%E5%86%B3%E4%BB%80%E4%B9%88%E7%97%9B%E7%82%B9)",
    "[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](./LICENSE)"
) -join "`n"
$rmNew = [regex]::Replace(
    $rmNew,
    '(?s)(<!-- AUTO_BADGES_START -->).*?(<!-- AUTO_BADGES_END -->)',
    "`$1`n$badges`n`$2"
)
[IO.File]::WriteAllText($ReadmePath, $rmNew, $utf8NoBom)

# 强制先执行 Zero-PII 隐私扫描
Write-Host '[SYNC 1/4] 正在执行 Zero-PII 隐私与合规门禁扫描...'
& $NodeExe $PrivacyScript --git $GitExe
if ($LASTEXITCODE -ne 0) { throw 'Zero-PII 隐私扫描未通过，已阻断提交与上传！' }

# 暂存并提交变更（仅当有变动时）
if (-not $SkipPush) {
    Write-Host '[SYNC 2/4] 正在提交并推送至 GitHub 公开仓库...'
    & $GitExe -C $RepoRoot add -A
    $diffOut = & $GitExe -C $RepoRoot status --porcelain
    if ($diffOut) {
        & $GitExe -C $RepoRoot commit -m "chore(release): 同步适配 Antigravity $AppVersion（上游 $UpstreamTag）"
        if ($LASTEXITCODE -ne 0) { throw 'git commit 失败。' }
        & $NodeExe $PrivacyScript --git $GitExe
        if ($LASTEXITCODE -ne 0) { throw '提交后 Git 历史隐私扫描未通过，已阻断推送！' }
        & $GitExe -C $RepoRoot push origin main
        if ($LASTEXITCODE -ne 0) { throw 'git push 失败。' }
    } else {
        Write-Host '      仓库内容无新增变动，跳过重复提交。'
    }
}

if (-not $SkipRelease) {
    Write-Host "[SYNC 3/4] 正在打包便携分发压缩包 agy-zh-kit-v$AppVersion.zip ..."
    $distDir = Join-Path $RepoRoot 'release_dist'
    $stageDir = Join-Path $distDir "pkg_$AppVersion"
    $kitZip = Join-Path $distDir "agy-zh-kit-v$AppVersion.zip"
    if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
    if (Test-Path $kitZip) { Remove-Item -Force $kitZip }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    foreach ($item in @('plugin.json', 'mcp_config.json', 'README.md', 'CHANGELOG.md', 'LICENSE', '一键汉化与更新.bat', '一键还原原版.bat', 'assets', 'config', 'scripts', 'server', 'tests', 'versions')) {
        $src = Join-Path $RepoRoot $item
        if (Test-Path $src) {
            Copy-Item -Recurse -Force $src (Join-Path $stageDir $item)
        }
    }
    # 再跑一次压缩包内容隐私扫描
    & $NodeExe $PrivacyScript --scan-dir $stageDir
    if ($LASTEXITCODE -ne 0) { throw 'Release 便携包隐私扫描未通过，已阻断上传！' }

    Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $kitZip -Force
    $kitSha = (Get-FileHash $kitZip -Algorithm SHA256).Hash.ToLowerInvariant()

    $assets = @($kitZip)
    $noteExtra = ''
    $curEntry = $versionsList | Where-Object { $_.appVersion -eq $AppVersion } | Select-Object -First 1
    if ($curEntry -and $curEntry.includeUpstreamAsset -and $curEntry.upstreamZipName) {
        $upZipPath = Join-Path $LocalZhDir $curEntry.upstreamZipName
        if (Test-Path $upZipPath) {
            $actualUpSha = (Get-FileHash $upZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($curEntry.upstreamZipSha256 -and $actualUpSha -ne $curEntry.upstreamZipSha256.ToLowerInvariant()) {
                throw "上游原版压缩包哈希不匹配: $actualUpSha != $($curEntry.upstreamZipSha256)"
            }
            $upLic = Join-Path $stageDir 'UPSTREAM_LICENSE.txt'
            $candLic = Join-Path $LocalZhDir 'LICENSE'
            if (Test-Path $candLic) {
                Copy-Item -Force $candLic $upLic
                $assets += $upLic
            }
            $assets += $upZipPath
            $noteExtra = "`n- **未修改上游原版压缩包**：``$($curEntry.upstreamZipName)``（SHA-256: ``$actualUpSha``，完整保留青鸟/QingniaoDawn 版权声明 ``UPSTREAM_LICENSE.txt`` 与原仓库地址 [QingniaoDawn/Antigravity-YiJianHanHua](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)）"
        }
    }

    $notesFile = Join-Path $distDir "notes_$AppVersion.md"
    $relNotes = @"
## Google Antigravity ``$AppVersion`` 自适应汉化与顶栏胶囊兼容套件

- **适配客户端**：Google Antigravity ``$AppVersion``（原版 ``app.asar`` 大小 ``$('{0:N0}' -f $curEntry.origSize)`` B）
- **原版 SHA-256**：``$($curEntry.origSha256)``
- **对应上游引擎**：``QingniaoDawn/Antigravity-YiJianHanHua`` ``$($curEntry.upstreamTag)``
- **便携套件包**：``agy-zh-kit-v$AppVersion.zip``（SHA-256: ``$kitSha``）$noteExtra
- **说明**：$($curEntry.notes)

### 小白快速使用
1. 下载 ``agy-zh-kit-v$AppVersion.zip`` 并完整解压；
2. 双击 ``一键汉化与更新.bat`` 即可自动拉取上游引擎、备份原版、构建带顶栏胶囊保护的汉化包并重启客户端；
3. 想变回官方英文原版，随时双击 ``一键还原原版.bat``。

> 合规提示：本 Release 不分发 Google Antigravity 闭源 ``app.asar`` 文件，所有文件已通过 Zero-PII 隐私扫描。
"@
    [IO.File]::WriteAllText($notesFile, $relNotes, $utf8NoBom)

    Write-Host "[SYNC 4/4] 正在同步 GitHub Release v$AppVersion ..."
    $isLatest = ($AppVersion -eq $latestEntry.appVersion)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $null = & $GhExe release view "v$AppVersion" -R $history.repo 2>&1
    $relExists = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $prevEap
    if ($relExists) {
        & $GhExe release edit "v$AppVersion" -R $history.repo --title "v$AppVersion · 适配 Antigravity $AppVersion" --notes-file $notesFile
        & $GhExe release upload "v$AppVersion" -R $history.repo --clobber @assets
    } else {
        $latestFlag = if ($isLatest) { '--latest' } else { '--latest=false' }
        & $GhExe release create "v$AppVersion" -R $history.repo --title "v$AppVersion · 适配 Antigravity $AppVersion" --notes-file $notesFile $latestFlag @assets
    }
    if ($LASTEXITCODE -ne 0) { throw "GitHub Release v$AppVersion 发布失败。" }
    Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
}

Write-Host "[完成] 已完成 Antigravity $AppVersion 的 Zero-PII 校验与 GitHub 同步！" -ForegroundColor Green
