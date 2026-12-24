/**
 * 脱离 Windows Job Object 的安全重拉与原子替换模块 (`relauncher-win.mjs`)。
 * 保证 Antigravity 主进程退出时替换脚本不会被连带杀死，并在退出后完成：
 * 温和关闭 -> 等待句柄释放 -> SHA-256 原子替换 app.asar（异常自动回滚）-> 同步内置插件/快捷方式 -> 带调试端口重启。
 */

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function psQuote(value) {
  return `'${String(value ?? '').replace(/'/g, "''")}'`;
}

function resolvePowerShellExe() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const cand = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return existsSync(cand) ? cand : 'powershell.exe';
}

const DETECT_PROXY_LAUNCHER_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$wsh = New-Object -ComObject WScript.Shell
$roots = @(
    @{ Path = [Environment]::GetFolderPath('Programs'); Rank = 1 },
    @{ Path = [Environment]::GetFolderPath('Desktop'); Rank = 2 },
    @{ Path = [Environment]::GetFolderPath('CommonPrograms'); Rank = 3 },
    @{ Path = [Environment]::GetFolderPath('CommonDesktopDirectory'); Rank = 4 }
)
$candidates = @()
foreach ($root in $roots) {
    $dir = [string]$root.Path
    if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
    $lnks = @()
    $lnks += Get-ChildItem -LiteralPath $dir -Filter '*Antigravity*.lnk' -File -ErrorAction SilentlyContinue
    Get-ChildItem -LiteralPath $dir -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $lnks += Get-ChildItem -LiteralPath $_.FullName -Filter '*Antigravity*.lnk' -File -ErrorAction SilentlyContinue
    }
    foreach ($lnk in $lnks) {
        $baseName = $lnk.BaseName
        if ($baseName -notmatch '(独立代理|代理|proxy)') { continue }
        if ($baseName -match '(uninstall|卸载)') { continue }
        $sc = $wsh.CreateShortcut($lnk.FullName)
        $target = ([string]$sc.TargetPath).Trim()
        $args = ([string]$sc.Arguments).Trim()
        $wd = ([string]$sc.WorkingDirectory).Trim()
        $hasValidTarget = $false
        if ($target -and (Test-Path -LiteralPath $target)) {
            $hasValidTarget = $true
            $scriptMatches = [regex]::Matches($args, '"([^"]+\\.(?:vbs|ps1|bat|cmd))"')
            foreach ($m in $scriptMatches) {
                $sp = $m.Groups[1].Value
                if ($sp -and -not (Test-Path -LiteralPath $sp)) {
                    $hasValidTarget = $false
                }
            }
        }
        $candidates += [PSCustomObject]@{
            Kind             = if ($hasValidTarget) { 'shortcut_target' } else { 'shortcut_shell' }
            Priority         = if ($hasValidTarget) { 0 } else { 10 }
            RootRank         = [int]$root.Rank
            Label            = $baseName
            LnkPath          = $lnk.FullName
            TargetPath       = if ($hasValidTarget) { $target } else { '' }
            Arguments        = if ($hasValidTarget) { $args } else { '' }
            WorkingDirectory = if ($hasValidTarget) { $wd } else { '' }
        }
    }
}
$best = $candidates | Sort-Object Priority, RootRank, LnkPath | Select-Object -First 1
if ($best) {
    @{
        detected         = $true
        kind             = $best.Kind
        label            = $best.Label
        lnkPath          = $best.LnkPath
        targetPath       = $best.TargetPath
        arguments        = $best.Arguments
        workingDirectory = $best.WorkingDirectory
    } | ConvertTo-Json -Compress
} else {
    '{"detected":false}'
}
`.trim();

export async function detectWindowsProxyLauncher({
  psExe = resolvePowerShellExe(),
  env = process.env,
} = {}) {
  if (process.platform !== 'win32') return { detected: false };
  try {
    const out = await runExecFile(
      psExe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', DETECT_PROXY_LAUNCHER_PS],
      { env, timeoutMs: 8_000 },
    );
    const jsonLine = String(out || '')
      .trim()
      .split(/\r?\n/)
      .reverse()
      .find((line) => line.trim().startsWith('{'));
    if (jsonLine) {
      const parsed = JSON.parse(jsonLine);
      if (parsed?.detected) {
        return {
          detected: true,
          kind: String(parsed.kind || 'shortcut_shell'),
          label: String(parsed.label || '独立代理'),
          lnkPath: String(parsed.lnkPath || ''),
          targetPath: String(parsed.targetPath || ''),
          arguments: String(parsed.arguments || ''),
          workingDirectory: String(parsed.workingDirectory || ''),
          proxyEnv: null,
        };
      }
    }
  } catch {
    // 扫描异常时继续回退环境变量探测
  }
  const httpProxy = String(env.HTTP_PROXY || env.http_proxy || '').trim();
  const httpsProxy = String(env.HTTPS_PROXY || env.https_proxy || '').trim();
  const allProxy = String(env.ALL_PROXY || env.all_proxy || '').trim();
  const noProxy = String(env.NO_PROXY || env.no_proxy || '').trim();
  if (httpProxy || httpsProxy || allProxy) {
    return {
      detected: true,
      kind: 'env_proxy',
      label: '环境变量代理',
      lnkPath: '',
      targetPath: '',
      arguments: '',
      workingDirectory: '',
      proxyEnv: {
        HTTP_PROXY: httpProxy,
        HTTPS_PROXY: httpsProxy,
        ALL_PROXY: allProxy,
        NO_PROXY: noProxy,
      },
    };
  }
  return { detected: false };
}

export function buildRelaunchPowerShellScript({
  mode = 'apply_zh',
  targetExePath,
  targetAsarPath,
  patchedAsarPath = '',
  backupAsarPath = '',
  expectedPatchedSha256 = '',
  expectedBackupSha256 = '',
  runtimeDir = '',
  pythonExe = '',
  installDir = '',
  proxyLauncher = null,
  debugPortFlag = '--remote-debugging-port=0',
  waitExitTimeoutMs = 20_000,
}) {
  const sourceAsar = mode === 'restore_en' ? backupAsarPath : patchedAsarPath;
  const expectedSha = String(
    mode === 'restore_en' ? expectedBackupSha256 : expectedPatchedSha256,
  )
    .trim()
    .toUpperCase();
  const maxLoops = Math.max(10, Math.ceil(waitExitTimeoutMs / 250));
  const proxyKind = proxyLauncher?.detected ? String(proxyLauncher.kind || '') : '';
  const proxyLnkPath = proxyLauncher?.detected ? String(proxyLauncher.lnkPath || '') : '';
  const proxyTargetPath = proxyLauncher?.detected ? String(proxyLauncher.targetPath || '') : '';
  const proxyArgs = proxyLauncher?.detected ? String(proxyLauncher.arguments || '') : '';
  const proxyWorkDir = proxyLauncher?.detected ? String(proxyLauncher.workingDirectory || '') : '';
  const proxyEnvHttp = proxyLauncher?.proxyEnv?.HTTP_PROXY || '';
  const proxyEnvHttps = proxyLauncher?.proxyEnv?.HTTPS_PROXY || '';
  const proxyEnvAll = proxyLauncher?.proxyEnv?.ALL_PROXY || '';
  const proxyEnvNo = proxyLauncher?.proxyEnv?.NO_PROXY || '';

  return `
$ErrorActionPreference = 'Stop'
$ackFile = if ($PSCommandPath) { $PSCommandPath + '.ack' } else { '' }
if ($ackFile) {
    try { [IO.File]::WriteAllText($ackFile, "started=$(Get-Date -Format 'o')", [System.Text.UTF8Encoding]::new($false)) } catch {}
}

$mode = ${psQuote(mode)}
$exe = ${psQuote(targetExePath)}
$targetAsar = ${psQuote(targetAsarPath)}
$sourceAsar = ${psQuote(sourceAsar)}
$backupAsar = ${psQuote(backupAsarPath)}
$expectedSha = ${psQuote(expectedSha)}
$runtimeDir = ${psQuote(runtimeDir)}
$pythonExe = ${psQuote(pythonExe)}
$installDir = ${psQuote(installDir)}
$debugArg = ${psQuote(debugPortFlag)}
$proxyKind = ${psQuote(proxyKind)}
$proxyLnkPath = ${psQuote(proxyLnkPath)}
$proxyTargetPath = ${psQuote(proxyTargetPath)}
$proxyArgs = ${psQuote(proxyArgs)}
$proxyWorkDir = ${psQuote(proxyWorkDir)}
$proxyEnvHttp = ${psQuote(proxyEnvHttp)}
$proxyEnvHttps = ${psQuote(proxyEnvHttps)}
$proxyEnvAll = ${psQuote(proxyEnvAll)}
$proxyEnvNo = ${psQuote(proxyEnvNo)}

function Show-Alert([string]$Text, [string]$Title = 'AGY ZH Kit') {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($Text, $Title, 'OK', 'Warning', 'Button1', 'DefaultDesktopOnly')
    } catch {}
}

function Cleanup-Self {
    if ($ackFile -and (Test-Path -LiteralPath $ackFile)) {
        Remove-Item -LiteralPath $ackFile -Force -ErrorAction SilentlyContinue
    }
    if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {
        Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
    }
}

$mySid = (Get-Process -Id $PID).SessionId
$appRootPrefix = ''
if ($exe) {
    $appRootPrefix = (Split-Path -Parent $exe).TrimEnd('\\') + '\\'
} elseif ($installDir) {
    $appRootPrefix = $installDir.TrimEnd('\\') + '\\'
}

$findWindowedTargets = {
    @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $mySid -and $_.MainWindowHandle -ne 0
    })
}

$findAllTargets = {
    @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $mySid
    })
}

$findBackendTargets = {
    $list = @()
    $list += Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $mySid
    }
    $list += Get-Process -Name 'language_server*' -ErrorAction SilentlyContinue | Where-Object {
        if ($_.SessionId -ne $mySid) { return $false }
        if (-not $appRootPrefix) { return $true }
        try {
            $p = $_.Path
            return [bool]($p -and $p.StartsWith($appRootPrefix, [StringComparison]::OrdinalIgnoreCase))
        } catch {
            return $true
        }
    }
    @($list)
}

# 1. 两阶段安全退出：先温和关闭所有主窗口（绝不强杀带窗口进程），再等待/清理无窗口后台残余（含 language_server*）
$runningAll = & $findAllTargets
if ($runningAll.Count -gt 0) {
    foreach ($p in $runningAll) {
        try { $null = $p.CloseMainWindow() } catch {}
    }
    $winExited = $false
    for ($i = 0; $i -lt ${maxLoops}; $i++) {
        if ((& $findWindowedTargets).Count -eq 0) {
            $winExited = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $winExited) {
        Show-Alert '等待 Antigravity 退出超时（可能有未保存对话框）。请先保存并手动关闭窗口后再重试。'
        Cleanup-Self
        exit 1
    }

    # 主窗口均已关闭，给后台子进程与 language_server* 最多 4 秒自然退出时间
    for ($i = 0; $i -lt 16; $i++) {
        if ((& $findBackendTargets).Count -eq 0) { break }
        Start-Sleep -Milliseconds 250
    }
    $orphans = & $findBackendTargets
    if ($orphans.Count -gt 0) {
        foreach ($op in $orphans) {
            try {
                if ($op.MainWindowHandle -eq 0) {
                    Stop-Process -Id $op.Id -Force -ErrorAction SilentlyContinue
                }
            } catch {}
        }
        for ($i = 0; $i -lt 8; $i++) {
            if ((& $findBackendTargets).Count -eq 0) { break }
            Start-Sleep -Milliseconds 250
        }
    }
}

Start-Sleep -Milliseconds 400

# 2. 原子替换 app.asar 并校验 SHA-256（失败自动回滚备份）
if (-not (Test-Path -LiteralPath $sourceAsar)) {
    Show-Alert ("未找到目标主包文件：" + $sourceAsar)
    Cleanup-Self
    exit 1
}
$srcSha = (Get-FileHash -LiteralPath $sourceAsar -Algorithm SHA256).Hash.ToUpperInvariant()
if ($expectedSha -and $srcSha -ne $expectedSha) {
    Show-Alert ("主包 SHA-256 校验不一致，已中止替换以保护客户端。")
    Cleanup-Self
    exit 1
}

$tmpTarget = $targetAsar + '.agy_zh_tmp'
Copy-Item -Force -LiteralPath $sourceAsar -Destination $tmpTarget
try {
    [System.IO.File]::Replace($tmpTarget, $targetAsar, [NullString]::Value)
    $afterSha = (Get-FileHash -LiteralPath $targetAsar -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($afterSha -ne $srcSha) {
        throw "替换后 SHA-256 校验失败: $afterSha != $srcSha"
    }
} catch {
    if ($backupAsar -and (Test-Path -LiteralPath $backupAsar)) {
        try {
            $rbTmp = $targetAsar + '.agy_rb_tmp'
            Copy-Item -Force -LiteralPath $backupAsar -Destination $rbTmp
            [System.IO.File]::Replace($rbTmp, $targetAsar, [NullString]::Value)
        } catch {}
    }
    Show-Alert ("替换 app.asar 失败，已尝试自动回滚：" + $_.Exception.Message)
    Cleanup-Self
    exit 1
}

# 3. 同步内置插件汉化或还原
if ($mode -eq 'apply_zh') {
    if ($runtimeDir -and $pythonExe -and (Test-Path -LiteralPath $pythonExe) -and (Test-Path -LiteralPath (Join-Path $runtimeDir 'localize.py'))) {
        $pyTmp = Join-Path $env:TEMP ("agy_zh_plugin_patch_" + $PID + ".py")
        $pyCode = @"
import json, os, sys
sys.path.insert(0, sys.argv[1])
import localize
with open(os.path.join(sys.argv[1], 'zh_data.json'), 'r', encoding='utf-8') as f:
    data = json.load(f)
report = []
localize.patch_plugin_ui(data, report)
"@
        try {
            [IO.File]::WriteAllText($pyTmp, $pyCode, [System.Text.UTF8Encoding]::new($false))
            & $pythonExe $pyTmp $runtimeDir *> $null
        } catch {} finally {
            Remove-Item -LiteralPath $pyTmp -Force -ErrorAction SilentlyContinue
        }
    }
} elseif ($mode -eq 'restore_en') {
    $builtinRoot = Join-Path $env:USERPROFILE '.gemini\\antigravity\\builtin\\plugins'
    if (Test-Path -LiteralPath $builtinRoot) {
        Get-ChildItem -Path $builtinRoot -Recurse -Filter '*.agyzhbak' -File -ErrorAction SilentlyContinue | ForEach-Object {
            $origPath = $_.FullName.Substring(0, $_.FullName.Length - '.agyzhbak'.Length)
            try { Copy-Item -Force -LiteralPath $_.FullName -Destination $origPath } catch {}
        }
    }
}

# 4. 仅对直接指向 Antigravity.exe 的标准快捷方式保留调试端口参数（不修改独立代理包装器快捷方式）
try {
    $wsh = New-Object -ComObject WScript.Shell
    $links = @(
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Antigravity.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'Antigravity.lnk')
    )
    foreach ($lnk in $links) {
        if (Test-Path -LiteralPath $lnk) {
            $sc = $wsh.CreateShortcut($lnk)
            $tName = if ($sc.TargetPath) { [IO.Path]::GetFileName($sc.TargetPath) } else { '' }
            if ($tName -ieq 'Antigravity.exe' -and $sc.Arguments -notmatch '--remote-debugging-port') {
                $sc.Arguments = ($sc.Arguments + ' ' + $debugArg).Trim()
                $sc.Save()
            }
        }
    }
} catch {}

# 5. 清理继承环境变量并优先通过独立代理干净重启 Antigravity
foreach ($ev in @('ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'VSCODE_IPC_HOOK', 'CHROME_CRASHPAD_PIPE_NAME')) {
    Remove-Item -Path ('Env:\\' + $ev) -ErrorAction SilentlyContinue
}

function Find-ProxyShortcutFallback {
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
                    $ms = [regex]::Matches($a, '"([^"]+\\.(?:vbs|ps1|bat|cmd))"')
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
        return ($cands | Sort-Object Priority, RootRank, LnkPath | Select-Object -First 1)
    } catch {
        return $null
    }
}

$launched = $false
$wd = if ($installDir -and (Test-Path -LiteralPath $installDir)) { $installDir } elseif ($exe) { Split-Path -Parent $exe } else { '' }

if (-not $proxyKind) {
    $fb = Find-ProxyShortcutFallback
    if ($fb) {
        $proxyKind = $fb.Kind
        $proxyLnkPath = $fb.LnkPath
        $proxyTargetPath = $fb.TargetPath
        $proxyArgs = $fb.Arguments
        $proxyWorkDir = $fb.WorkingDirectory
    }
}

try {
    if ($proxyKind -eq 'shortcut_target' -and $proxyTargetPath -and (Test-Path -LiteralPath $proxyTargetPath)) {
        $tFile = [IO.Path]::GetFileName($proxyTargetPath)
        $launchWd = if ($proxyWorkDir -and (Test-Path -LiteralPath $proxyWorkDir)) { $proxyWorkDir } else { Split-Path -Parent $proxyTargetPath }
        if ($tFile -ieq 'Antigravity.exe') {
            $finalArgs = if ($proxyArgs -match '--remote-debugging-port') { $proxyArgs } else { ($proxyArgs + ' ' + $debugArg).Trim() }
            Start-Process -FilePath $proxyTargetPath -ArgumentList $finalArgs -WorkingDirectory $launchWd
        } elseif ($proxyArgs) {
            # 包装器（如 wscript.exe + .vbs）原样启动，严禁追加未知参数
            Start-Process -FilePath $proxyTargetPath -ArgumentList $proxyArgs -WorkingDirectory $launchWd
        } else {
            Start-Process -FilePath $proxyTargetPath -WorkingDirectory $launchWd
        }
        $launched = $true
    } elseif ($proxyKind -eq 'shortcut_shell' -and $proxyLnkPath -and (Test-Path -LiteralPath $proxyLnkPath)) {
        Start-Process -FilePath $proxyLnkPath
        $launched = $true
    } elseif ($proxyKind -eq 'env_proxy' -and $exe -and (Test-Path -LiteralPath $exe)) {
        if ($proxyEnvHttp) { $env:HTTP_PROXY = $proxyEnvHttp }
        if ($proxyEnvHttps) { $env:HTTPS_PROXY = $proxyEnvHttps }
        if ($proxyEnvAll) { $env:ALL_PROXY = $proxyEnvAll }
        if ($proxyEnvNo) { $env:NO_PROXY = $proxyEnvNo }
        Start-Process -FilePath $exe -ArgumentList $debugArg -WorkingDirectory $wd
        $launched = $true
    }
} catch {
    $launched = $false
}

if (-not $launched -and $exe -and (Test-Path -LiteralPath $exe)) {
    Start-Process -FilePath $exe -ArgumentList $debugArg -WorkingDirectory $wd
}

Cleanup-Self
exit 0
`.trim();
}

const DISPATCH_OUT_OF_JOB_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$psBin = if ($env:AGY_ZH_PS_EXE) { $env:AGY_ZH_PS_EXE } else { 'powershell.exe' }
$relaunchPs1 = [string]$env:AGY_ZH_RELAUNCH_PS1
$ackFile = $relaunchPs1 + '.ack'
if (Test-Path -LiteralPath $ackFile) { Remove-Item -LiteralPath $ackFile -Force -ErrorAction SilentlyContinue }
$innerArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $relaunchPs1 + '"'
$fullCmd = '"' + $psBin + '" ' + $innerArgs
$mySid = (Get-Process -Id $PID).SessionId

function Wait-Ack([int]$TimeoutMs = 1800) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        if (Test-Path -LiteralPath $ackFile) { return $true }
        Start-Sleep -Milliseconds 50
    }
    return [bool](Test-Path -LiteralPath $ackFile)
}

if (@(Get-Process -Name 'explorer' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $mySid }).Count -gt 0) {
    try {
        $shellApp = New-Object -ComObject Shell.Application
        $shellApp.ShellExecute($psBin, $innerArgs, '', 'open', 0)
        if (Wait-Ack 1800) {
            Write-Output '{"ok":true,"method":"shell_application"}'
            exit 0
        }
    } catch {}
}

try {
    $wmiRes = ([wmiclass]'Win32_Process').Create($fullCmd)
    if ($wmiRes -and $wmiRes.ReturnValue -eq 0 -and (Wait-Ack 1800)) {
        Write-Output '{"ok":true,"method":"wmi_create"}'
        exit 0
    }
} catch {}

try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $psBin
    $psi.Arguments = $innerArgs
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $psi.UseShellExecute = $true
    [void][System.Diagnostics.Process]::Start($psi)
    if (Wait-Ack 1800) {
        Write-Output '{"ok":true,"method":"process_start"}'
        exit 0
    }
} catch {}

Write-Output '{"ok":false,"error":"relaunch_dispatch_blocked"}'
exit 1
`.trim();

function runExecFile(bin, args, { env, timeoutMs = 12_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      bin,
      args,
      { env, timeout: timeoutMs, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) {
          rejectPromise(new Error(stderr?.trim() || stdout?.trim() || err.message));
          return;
        }
        resolvePromise(stdout);
      },
    );
  });
}

export async function dispatchDetachedWindowsRelaunch(opts) {
  const tempRoot = String(process.env.TEMP || process.env.TMP || tmpdir()).trim();
  mkdirSync(tempRoot, { recursive: true });
  const suffix = randomBytes(6).toString('hex');
  const scriptPath = join(tempRoot, `agy-zh-relaunch-${process.pid}-${suffix}.ps1`);
  const psExe = resolvePowerShellExe();
  const body = buildRelaunchPowerShellScript(opts);
  // UTF-8 with BOM 确保 PowerShell 5.1 正确识别中文路径与提示文本
  writeFileSync(scriptPath, `\uFEFF${body}\r\n`, 'utf8');

  try {
    const out = await runExecFile(
      psExe,
      ['-Sta', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', DISPATCH_OUT_OF_JOB_PS],
      {
        timeoutMs: 12_000,
        env: {
          ...process.env,
          AGY_ZH_PS_EXE: psExe,
          AGY_ZH_RELAUNCH_PS1: scriptPath,
        },
      },
    );
    const jsonLine = String(out || '')
      .trim()
      .split(/\r?\n/)
      .reverse()
      .find((line) => line.trim().startsWith('{'));
    const parsed = jsonLine ? JSON.parse(jsonLine) : { ok: false, error: 'empty_dispatch_output' };
    if (!parsed.ok) {
      throw new Error(parsed.error || 'relaunch_dispatch_failed');
    }
    return { ok: true, method: parsed.method };
  } catch (err) {
    try {
      unlinkSync(scriptPath);
    } catch {
      // 忽略
    }
    try {
      unlinkSync(`${scriptPath}.ack`);
    } catch {
      // 忽略
    }
    return { ok: false, error: err?.message || String(err) };
  }
}
