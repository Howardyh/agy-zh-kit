/**
 * `agy-zh-kit v2.0` 后台守护进程 (`zh-daemon.mjs`)。
 * 职责：
 * 1. 纯 Node 零子进程解析 `app.asar` 头部读取版本与汉化印记；
 * 2. 通过持久 CDP 会话向主页面注册内存绑定 `__agyZhKitBridge`（零 HTTP/TCP 监听端口），挂载原生设置区块与按需顶栏恢复胶囊；
 * 3. 官方更新后自动后台静默预构建 `app.asar.patched`；
 * 4. 当官方 NSIS 更新无参重启导致无 CDP 端口时，按偏好弹出置顶原生确认框或自动触发脱离 Job Object 重启。
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectWindowsProxyLauncher, dispatchDetachedWindowsRelaunch } from './relauncher-win.mjs';
import { buildInjectedUiScript } from './ui-injector.mjs';

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = dirname(SERVER_DIR);
const MANIFEST_PATH = join(PLUGIN_ROOT, 'plugin.json');
const LEASE_FILE = join(tmpdir(), 'agy-zh-kit-daemon.lease.json');
const SETTINGS_FILE = join(homedir(), '.gemini', 'antigravity_zh_kit_settings.json');
const POLL_INTERVAL_MS = 2500;
const LEASE_STALE_MS = 12_000;
const BINDING_NAME = '__agyZhKitBridge';

function readPluginVersion() {
  try {
    if (existsSync(MANIFEST_PATH)) {
      const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    }
  } catch {
    // 忽略
  }
  return '2.0.0';
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function sha256FileUpper(filePath) {
  if (!filePath || !existsSync(filePath)) return '';
  return createHash('sha256').update(readFileSync(filePath)).digest('hex').toUpperCase();
}

function resolveInstallPaths() {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const installDir = join(localAppData, 'Programs', 'antigravity');
  return {
    installDir,
    targetExe: join(installDir, 'Antigravity.exe'),
    targetAsar: join(installDir, 'resources', 'app.asar'),
    backupRoot: join(homedir(), '.gemini', 'antigravity_backups'),
  };
}

function resolveRuntimeDir() {
  const legacyDir = join(homedir(), '.gemini', 'antigravity_zh_2352');
  if (
    existsSync(join(legacyDir, 'localize.py')) &&
    existsSync(join(legacyDir, 'zh_data.json'))
  ) {
    return legacyDir;
  }
  return join(homedir(), '.gemini', 'antigravity_zh_kit_runtime');
}

function resolveMaintainerRepoDir() {
  const cand = join(homedir(), '.gemini', 'antigravity_zh_repo');
  if (existsSync(join(cand, '.git')) && existsSync(join(cand, 'scripts', 'sync_release.ps1'))) {
    return cand;
  }
  return '';
}

function resolvePythonExe() {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const cands = [
    join(localAppData, 'Python', 'bin', 'python.exe'),
    join(localAppData, 'Programs', 'Python', 'Python313', 'python.exe'),
    join(localAppData, 'Programs', 'Python', 'Python312', 'python.exe'),
    join(localAppData, 'Programs', 'Python', 'Python311', 'python.exe'),
    join(localAppData, 'Programs', 'Python', 'Python310', 'python.exe'),
  ];
  return cands.find((p) => existsSync(p)) || 'python';
}

function resolvePowerShellExe() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const cand = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return existsSync(cand) ? cand : 'powershell.exe';
}

function loadSettings() {
  const defaults = {
    autoMode: 'prompt',
    autoSyncGithub: true,
    promptedUnlocalizedVers: {},
  };
  try {
    if (existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
      return {
        ...defaults,
        ...parsed,
        autoMode: ['prompt', 'auto', 'manual'].includes(parsed?.autoMode)
          ? parsed.autoMode
          : 'prompt',
        autoSyncGithub: parsed?.autoSyncGithub !== false,
        promptedUnlocalizedVers:
          parsed?.promptedUnlocalizedVers && typeof parsed.promptedUnlocalizedVers === 'object'
            ? parsed.promptedUnlocalizedVers
            : {},
      };
    }
  } catch {
    // 忽略损坏配置
  }
  return defaults;
}

function saveSettings(next) {
  try {
    writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8');
  } catch {
    // 忽略写入异常
  }
}

/**
 * 纯 Node 读取 `app.asar` 头部 JSON 及包内 `package.json` 版本和 `dist/preload.js` 汉化印记（<3ms，0 子进程）。
 */
export function inspectAsarHeader(asarPath) {
  if (!asarPath || !existsSync(asarPath)) {
    return { exists: false, appVersion: '', isLocalized: false, size: 0 };
  }
  let fd;
  try {
    const size = statSync(asarPath).size;
    fd = openSync(asarPath, 'r');
    const prefix = Buffer.alloc(16);
    readSync(fd, prefix, 0, 16, 0);
    const hsize = prefix.readUInt32LE(4);
    const jsonSize = prefix.readUInt32LE(12);
    if (jsonSize <= 0 || jsonSize > 32 * 1024 * 1024) {
      return { exists: true, appVersion: '', isLocalized: false, size };
    }
    const headerBuf = Buffer.alloc(jsonSize);
    readSync(fd, headerBuf, 0, jsonSize, 16);
    const header = JSON.parse(headerBuf.toString('utf8'));
    const baseOffset = 8 + hsize;

    const readEntry = (relPath) => {
      let node = header;
      for (const part of relPath.split('/')) {
        node = node?.files?.[part];
        if (!node) return null;
      }
      if (node.unpacked || !Number.isFinite(Number(node.size))) return null;
      const buf = Buffer.alloc(Number(node.size));
      readSync(fd, buf, 0, Number(node.size), baseOffset + Number(node.offset || 0));
      return buf;
    };

    let appVersion = '';
    const pkgBuf = readEntry('package.json');
    if (pkgBuf) {
      appVersion = String(JSON.parse(pkgBuf.toString('utf8'))?.version || '');
    }

    let isLocalized = false;
    const preloadBuf = readEntry('dist/preload.js');
    if (preloadBuf) {
      const preloadStr = preloadBuf.toString('utf8');
      isLocalized = preloadStr.includes('AGY_ZH_ENGINE_START');
    }
    return { exists: true, appVersion, isLocalized, size };
  } catch {
    return { exists: true, appVersion: '', isLocalized: false, size: 0 };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // 忽略
      }
    }
  }
}

function readUpstreamTag(runtimeDir) {
  const metaPath = join(runtimeDir, 'upstream_meta.json');
  try {
    if (existsSync(metaPath)) {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      if (meta?.tag) return String(meta.tag);
    }
  } catch {
    // 忽略
  }
  try {
    const zips = readdirSync(runtimeDir)
      .filter((n) => /^Antigravity-YiJianHanHua-windows-v.+\.zip$/i.test(n))
      .map((n) => ({ name: n, mtime: statSync(join(runtimeDir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    const match = zips[0]?.name.match(/-(v[0-9.]+)\.zip$/i);
    if (match) return match[1];
  } catch {
    // 忽略
  }
  return '';
}

function findBackupForVersion(backupRoot, appVersion) {
  if (!appVersion) return '';
  const cands = [
    join(backupRoot, `auto_${appVersion}.0`, `app.asar.${appVersion}.0.bak`),
    join(backupRoot, `auto_${appVersion}`, `app.asar.${appVersion}.bak`),
    join(backupRoot, `auto_${appVersion}.0`, 'app.asar.bak'),
  ];
  return cands.find((p) => existsSync(p)) || '';
}

function runExecFileAsync(bin, args, timeoutMs = 120_000) {
  return new Promise((resolvePromise) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => {
        resolvePromise({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err ? String(stderr || stdout || err.message).trim() : '',
        });
      },
    );
  });
}

function readActiveDevToolsPorts() {
  const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  const file = join(appData, 'Antigravity', 'DevToolsActivePort');
  try {
    if (!existsSync(file)) return [];
    const first = readFileSync(file, 'utf8').split(/\r?\n/)[0]?.trim();
    const port = Number(first);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? [port] : [];
  } catch {
    return [];
  }
}

function isMainPageTarget(target) {
  const url = String(target?.url || '');
  return (
    target?.type === 'page' &&
    typeof target?.webSocketDebuggerUrl === 'string' &&
    (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+(?:\/|$)/i.test(url) ||
      /^vscode-file:\/\/vscode-app\/.+\/workbench(?:\.esm|-jetski-agent)?\.html(?:[?#]|$)/i.test(url))
  );
}

async function listMainPages() {
  const ports = readActiveDevToolsPorts();
  const out = [];
  for (const port of ports) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    timer.unref?.();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list)) continue;
      for (const t of list) {
        if (isMainPageTarget(t)) out.push(t);
      }
    } catch {
      // 忽略端口不可达（例如刚完成 NSIS 更新无参重启）
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function tryAcquireOrRenewLease(version) {
  let existing = null;
  try {
    existing = JSON.parse(readFileSync(LEASE_FILE, 'utf8'));
  } catch {
    // 忽略
  }
  const alive = isPidAlive(Number(existing?.pid));
  const nowMs = Date.now();
  const stale =
    !Number.isFinite(Number(existing?.heartbeatAt)) ||
    nowMs - Number(existing?.heartbeatAt || 0) > LEASE_STALE_MS;
  if (existing?.pid !== process.pid && alive && !stale && existing?.version === version) {
    return false;
  }
  if (existing?.pid !== process.pid && alive && existing?.version !== version) {
    try {
      process.kill(Number(existing.pid), 'SIGTERM');
    } catch {
      // 忽略
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  try {
    writeFileSync(
      LEASE_FILE,
      JSON.stringify({
        pid: process.pid,
        version,
        startedAt: existing?.pid === process.pid ? existing.startedAt : nowMs,
        heartbeatAt: Date.now(),
      }),
      'utf8',
    );
    return true;
  } catch {
    return false;
  }
}

function holdsLease() {
  try {
    return JSON.parse(readFileSync(LEASE_FILE, 'utf8'))?.pid === process.pid;
  } catch {
    return false;
  }
}

export async function startZhDaemon() {
  const pluginVersion = readPluginVersion();
  const bundleVersion = `${pluginVersion}-ui6`;
  const settings = loadSettings();
  const maintainerRepo = resolveMaintainerRepoDir();
  const paths = resolveInstallPaths();
  const runtimeDir = resolveRuntimeDir();
  const psExe = resolvePowerShellExe();
  const applyScript = join(PLUGIN_ROOT, 'scripts', 'apply_full_zh.ps1');

  let shuttingDown = false;
  let building = false;
  let busy = false;
  let busyLabel = '';
  let checkingUpstream = false;
  let syncingGithub = false;
  let statusMessage = '';
  let noCdpStreak = 0;
  let tickInFlight = false;
  let cachedAsarKey = '';
  let cachedAsarSha = '';
  let cachedReportMtime = -1;
  let cachedReport = null;
  let cachedProxyLauncher = { detected: false };
  let lastProxyProbeAt = 0;
  let proxyProbePromise = null;
  const PROXY_PROBE_TTL_MS = 30_000;
  const handledSeqs = new Set();

  function refreshProxyLauncher({ force = false } = {}) {
    if (proxyProbePromise) return proxyProbePromise;
    if (!force && lastProxyProbeAt > 0 && Date.now() - lastProxyProbeAt < PROXY_PROBE_TTL_MS) {
      return Promise.resolve(cachedProxyLauncher);
    }
    proxyProbePromise = detectWindowsProxyLauncher({ psExe })
      .then((res) => {
        cachedProxyLauncher = res?.detected ? res : { detected: false };
        lastProxyProbeAt = Date.now();
        return cachedProxyLauncher;
      })
      .catch(() => {
        lastProxyProbeAt = Date.now();
        return cachedProxyLauncher;
      })
      .finally(() => {
        proxyProbePromise = null;
      });
    return proxyProbePromise;
  }

  const sessions = new Map(); // wsUrl -> { ws, seq, pending, ready }

  function getCachedAsarSha(filePath) {
    try {
      const st = statSync(filePath);
      const key = `${filePath}:${st.size}:${st.mtimeMs}`;
      if (key === cachedAsarKey && cachedAsarSha) return cachedAsarSha;
      cachedAsarKey = key;
      cachedAsarSha = sha256FileUpper(filePath);
      return cachedAsarSha;
    } catch {
      return '';
    }
  }

  function getCachedReport(reportPath) {
    try {
      const st = statSync(reportPath);
      if (st.mtimeMs === cachedReportMtime && cachedReport) return cachedReport;
      cachedReportMtime = st.mtimeMs;
      cachedReport = JSON.parse(readFileSync(reportPath, 'utf8'));
      return cachedReport;
    } catch {
      return null;
    }
  }

  function buildUiState() {
    const asarInfo = inspectAsarHeader(paths.targetAsar);
    const curAsarSha = getCachedAsarSha(paths.targetAsar);
    const backupPath = findBackupForVersion(paths.backupRoot, asarInfo.appVersion);
    const patchedPath = join(runtimeDir, 'app.asar.patched');
    const reportPath = join(runtimeDir, 'build_report.json');
    const report = getCachedReport(reportPath);
    const upstreamTag = readUpstreamTag(runtimeDir);
    const origSha = asarInfo.isLocalized
      ? String(report?.original_sha256 || '').toUpperCase()
      : curAsarSha;
    const prebuildReady = Boolean(
      existsSync(patchedPath) &&
        report &&
        report.app_version === asarInfo.appVersion &&
        (!origSha || String(report.original_sha256 || '').toUpperCase() === origSha),
    );
    return {
      pluginVersion,
      appVersion: asarInfo.appVersion || '',
      isLocalized: asarInfo.isLocalized,
      hasBackup: Boolean(backupPath),
      backupPath,
      patchedPath,
      patchedSha256: prebuildReady ? String(report?.sha256 || '').toUpperCase() : '',
      backupSha256: backupPath && report && report.app_version === asarInfo.appVersion
        ? String(report?.original_sha256 || '').toUpperCase()
        : '',
      origShaShort: origSha ? origSha.slice(0, 12) : '',
      upstreamTag,
      prebuildReady,
      building,
      busy,
      busyLabel,
      checkingUpstream,
      syncingGithub,
      statusMessage,
      autoMode: settings.autoMode,
      autoSyncGithub: settings.autoSyncGithub,
      maintainerMode: Boolean(maintainerRepo),
      hasProxyLauncher: Boolean(cachedProxyLauncher?.detected),
      proxyLauncherLabel: cachedProxyLauncher?.detected ? String(cachedProxyLauncher.label || '独立代理') : '',
    };
  }

  function broadcastState(state = buildUiState()) {
    const expr = `window.__AGYZhKitUpdate?.(${JSON.stringify(state)})`;
    for (const sess of sessions.values()) {
      if (sess.ws.readyState === WebSocket.OPEN) {
        sendCdp(sess, 'Runtime.evaluate', { expression: expr, returnByValue: false });
      }
    }
  }

  function sendCdp(sess, method, params = {}) {
    if (!sess || sess.ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    const id = sess.seq++;
    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        sess.pending.delete(id);
        resolvePromise(null);
      }, 4000);
      timer.unref?.();
      sess.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolvePromise(msg);
      });
      try {
        sess.ws.send(JSON.stringify({ id, method, params }));
      } catch {
        clearTimeout(timer);
        sess.pending.delete(id);
        resolvePromise(null);
      }
    });
  }

  async function runPrebuild({ updateUpstream = false, upstreamTag = '' } = {}) {
    if (building) return { ok: false, error: 'already_building' };
    building = true;
    statusMessage = updateUpstream ? '正在下载并校验最新上游词典...' : '正在后台备份原包并离线构建...';
    broadcastState();
    try {
      const args = [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        applyScript,
        '-BuildOnly',
        '-RuntimeDir',
        runtimeDir,
      ];
      if (updateUpstream) {
        args.push('-UpdateUpstream');
        if (upstreamTag) args.push('-UpstreamTag', upstreamTag);
      }
      const res = await runExecFileAsync(psExe, args, 180_000);
      cachedReportMtime = -1;
      if (!res.ok) {
        statusMessage = `预构建失败：${res.error.slice(0, 90)}`;
        return { ok: false, error: res.error };
      }
      const st = buildUiState();
      statusMessage = st.prebuildReady
        ? '中文包已就绪，点击即可 1 秒重启生效'
        : '预构建完成，请确认版本匹配';
      if (maintainerRepo && settings.autoSyncGithub && st.prebuildReady) {
        void runGithubSync();
      }
      return { ok: true };
    } finally {
      building = false;
      broadcastState();
    }
  }

  async function runGithubSync() {
    if (!maintainerRepo || syncingGithub) return;
    syncingGithub = true;
    statusMessage = '正在执行 Zero-PII 隐私门禁并同步 GitHub...';
    broadcastState();
    try {
      const syncScript = join(maintainerRepo, 'scripts', 'sync_release.ps1');
      const res = await runExecFileAsync(
        psExe,
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', syncScript],
        180_000,
      );
      statusMessage = res.ok
        ? '已通过 Zero-PII 扫描并同步至 GitHub'
        : `GitHub 同步失败：${res.error.slice(0, 80)}`;
    } finally {
      syncingGithub = false;
      broadcastState();
    }
  }

  async function runRepatchAndRelaunch() {
    if (busy) return;
    let st = buildUiState();
    if (!st.prebuildReady) {
      const buildRes = await runPrebuild();
      if (!buildRes.ok) return;
      st = buildUiState();
    }
    if (!st.prebuildReady || !existsSync(st.patchedPath)) {
      statusMessage = '未找到匹配的预构建汉化包，请重试';
      broadcastState();
      return;
    }
    const proxyLauncher = await refreshProxyLauncher({ force: true });
    busy = true;
    busyLabel = proxyLauncher?.detected ? '正在重启并通过独立代理应用中文...' : '正在重启并应用中文...';
    statusMessage = proxyLauncher?.detected
      ? '即将温和关闭窗口、替换主包并通过独立代理重启...'
      : '即将温和关闭窗口并原子替换 app.asar...';
    broadcastState();

    const dispatch = await dispatchDetachedWindowsRelaunch({
      mode: 'apply_zh',
      targetExePath: paths.targetExe,
      targetAsarPath: paths.targetAsar,
      patchedAsarPath: st.patchedPath,
      backupAsarPath: st.backupPath,
      expectedPatchedSha256: st.patchedSha256,
      runtimeDir,
      pythonExe: resolvePythonExe(),
      installDir: paths.installDir,
      proxyLauncher,
    });
    if (!dispatch.ok) {
      busy = false;
      busyLabel = '';
      statusMessage = `脱离重启派发失败：${dispatch.error}`;
      broadcastState();
    }
  }

  async function runRestoreEnglish() {
    if (busy) return;
    const st = buildUiState();
    if (!st.backupPath || !existsSync(st.backupPath)) {
      statusMessage = '未找到当前版本对应的官方原版备份';
      broadcastState();
      return;
    }
    const proxyLauncher = await refreshProxyLauncher({ force: true });
    busy = true;
    busyLabel = proxyLauncher?.detected ? '正在还原并通过独立代理重启...' : '正在还原官方英文原版...';
    statusMessage = proxyLauncher?.detected
      ? '即将温和关闭窗口、还原主包并通过独立代理重启...'
      : '即将温和关闭窗口并还原 app.asar...';
    broadcastState();

    const expectedBakSha = st.backupSha256 || sha256FileUpper(st.backupPath);
    const dispatch = await dispatchDetachedWindowsRelaunch({
      mode: 'restore_en',
      targetExePath: paths.targetExe,
      targetAsarPath: paths.targetAsar,
      backupAsarPath: st.backupPath,
      expectedBackupSha256: expectedBakSha,
      installDir: paths.installDir,
      proxyLauncher,
    });
    if (!dispatch.ok) {
      busy = false;
      busyLabel = '';
      statusMessage = `还原重启派发失败：${dispatch.error}`;
      broadcastState();
    }
  }

  async function runCheckUpstream() {
    if (checkingUpstream) return;
    checkingUpstream = true;
    statusMessage = '正在查询上游词典最新版本...';
    broadcastState();
    const apiUrl = 'https://api.github.com/repos/QingniaoDawn/Antigravity-YiJianHanHua/releases/latest';
    try {
      let rel = null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      timer.unref?.();
      try {
        const res = await fetch(apiUrl, { headers: { 'User-Agent': 'agy-zh-kit' }, signal: controller.signal });
        if (res.ok) rel = await res.json();
      } catch {
        // Node fetch 不解析 Windows PAC 代理时回退至 PowerShell 系统代理
      } finally {
        clearTimeout(timer);
      }
      if (!rel) {
        const psCmd = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Invoke-RestMethod -Uri '${apiUrl}' -Headers @{'User-Agent'='agy-zh-kit'} -TimeoutSec 15) | ConvertTo-Json -Depth 4 -Compress`;
        const psRes = await runExecFileAsync(psExe, ['-NoProfile', '-Command', psCmd], 20_000);
        if (!psRes.ok) throw new Error(psRes.error || 'upstream_fetch_failed');
        rel = JSON.parse(psRes.stdout.trim());
      }
      const latestTag = String(rel?.tag_name || '').trim();
      const curTag = readUpstreamTag(runtimeDir);
      if (!latestTag) {
        statusMessage = '未能读取上游版本号';
      } else if (!curTag || compareSemver(latestTag, curTag) > 0) {
        statusMessage = `发现新词典 ${latestTag}（当前 ${curTag || '未知'}），正在更新并预构建...`;
        checkingUpstream = false;
        broadcastState();
        await runPrebuild({ updateUpstream: true, upstreamTag: latestTag });
        return;
      } else {
        statusMessage = `当前词典 ${curTag} 已是最新`;
      }
    } catch (err) {
      statusMessage = `检查上游失败：${String(err?.message || err).slice(0, 60)}`;
    } finally {
      checkingUpstream = false;
      broadcastState();
    }
  }

  async function handleAction(rawMsg) {
    let req = null;
    try {
      req = JSON.parse(String(rawMsg || ''));
    } catch {
      return;
    }
    const dedupKey = req?.seq ? `${req.seq}:${req.ts || ''}` : '';
    if (dedupKey) {
      if (handledSeqs.has(dedupKey)) return;
      handledSeqs.add(dedupKey);
      if (handledSeqs.size > 100) {
        const first = handledSeqs.values().next().value;
        handledSeqs.delete(first);
      }
    }
    const action = req?.action;
    if (action === 'repatch_and_relaunch') {
      await runRepatchAndRelaunch();
    } else if (action === 'check_upstream') {
      await runCheckUpstream();
    } else if (action === 'restore_english') {
      await runRestoreEnglish();
    } else if (action === 'set_auto_mode') {
      const mode = req?.payload?.mode;
      if (['prompt', 'auto', 'manual'].includes(mode)) {
        settings.autoMode = mode;
        saveSettings(settings);
        statusMessage =
          mode === 'auto'
            ? '已切换为：更新后自动重启恢复中文'
            : mode === 'manual'
              ? '已切换为：仅手动在设置页操作'
              : '已切换为：更新后预构建并一键确认重启';
        broadcastState();
      }
    } else if (action === 'set_auto_sync_github') {
      settings.autoSyncGithub = Boolean(req?.payload?.enabled);
      saveSettings(settings);
      statusMessage = settings.autoSyncGithub
        ? '已开启重汉化后自动同步 GitHub'
        : '已暂停自动同步 GitHub';
      broadcastState();
    } else if (action === 'sync_github_now') {
      await runGithubSync();
    }
  }

  async function maybePromptNoCdpSelfHeal(st) {
    if (st.isLocalized || !st.prebuildReady || settings.autoMode === 'manual') return;
    if (settings.autoMode === 'auto') {
      await runRepatchAndRelaunch();
      return;
    }
    if (!st.appVersion || settings.promptedUnlocalizedVers[st.appVersion]) return;
    settings.promptedUnlocalizedVers[st.appVersion] = Date.now();
    saveSettings(settings);
    const proxyTip = st.hasProxyLauncher ? '（重启时将自动通过独立代理打开）' : '';
    const msg = `检测到 Antigravity 已更新至 ${st.appVersion}（当前为英文原版且缺少调试端口）。\n\n简体中文汉化包已自动预构建并校验通过，是否立即重启恢复中文与顶栏胶囊？${proxyTip}`;
    const psCmd = `Add-Type -AssemblyName System.Windows.Forms; $r = [System.Windows.Forms.MessageBox]::Show('${msg.replace(/'/g, "''")}', 'AGY 简体中文热更新', 'YesNo', 'Information', 'Button1', 'DefaultDesktopOnly'); Write-Output $r`;
    const res = await runExecFileAsync(psExe, ['-NoProfile', '-Command', psCmd], 120_000);
    if (res.ok && res.stdout.trim().endsWith('Yes')) {
      await runRepatchAndRelaunch();
    }
  }

  function ensureSession(wsUrl) {
    if (sessions.has(wsUrl)) return sessions.get(wsUrl);
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      return null;
    }
    const sess = { ws, seq: 1, pending: new Map(), ready: false };
    sessions.set(wsUrl, sess);

    ws.onopen = async () => {
      await sendCdp(sess, 'Runtime.enable', {});
      await sendCdp(sess, 'Runtime.addBinding', { name: BINDING_NAME });
      const st = buildUiState();
      await sendCdp(sess, 'Runtime.evaluate', {
        expression: buildInjectedUiScript(bundleVersion, st),
        returnByValue: true,
      });
      sess.ready = true;
    };

    ws.onmessage = (ev) => {
      let msg = null;
      try {
        msg = JSON.parse(String(ev.data || '{}'));
      } catch {
        return;
      }
      if (msg.id && sess.pending.has(msg.id)) {
        const cb = sess.pending.get(msg.id);
        sess.pending.delete(msg.id);
        cb(msg);
        return;
      }
      if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === BINDING_NAME) {
        void handleAction(msg.params.payload);
      }
    };

    const cleanup = () => {
      for (const cb of sess.pending.values()) cb(null);
      sess.pending.clear();
      sessions.delete(wsUrl);
    };
    ws.onclose = cleanup;
    ws.onerror = cleanup;
    return sess;
  }

  async function tick() {
    if (shuttingDown || tickInFlight) return;
    tickInFlight = true;
    try {
      if (!(await tryAcquireOrRenewLease(bundleVersion))) return;
      void refreshProxyLauncher();
      const pages = await listMainPages();
      const aliveUrls = new Set(pages.map((p) => p.webSocketDebuggerUrl));
      for (const [url, sess] of sessions.entries()) {
        if (!aliveUrls.has(url)) {
          try {
            sess.ws.close();
          } catch {
            // 忽略
          }
          sessions.delete(url);
        }
      }

      const st = buildUiState();

      if (pages.length === 0) {
        noCdpStreak += 1;
        if (!st.isLocalized && settings.autoMode !== 'manual' && !building && !busy) {
          if (!st.prebuildReady) {
            void runPrebuild().then(() => {
              if (noCdpStreak >= 2) void maybePromptNoCdpSelfHeal(buildUiState());
            });
          } else if (noCdpStreak >= 2) {
            void maybePromptNoCdpSelfHeal(st);
          }
        }
        return;
      }

      noCdpStreak = 0;
      for (const page of pages) {
        const sess = ensureSession(page.webSocketDebuggerUrl);
        if (!sess || !sess.ready || sess.ws.readyState !== WebSocket.OPEN) continue;
        // 同时从页面读取兜底队列与实时版本
        const probe = await sendCdp(sess, 'Runtime.evaluate', {
          expression: `({ ver: window.__AGYZhKitState?.version || '', q: window.__AGYZhKitDrainQueue?.() || [] })`,
          returnByValue: true,
        });
        const val = probe?.result?.result?.value;
        if (Array.isArray(val?.q)) {
          for (const item of val.q) {
            await handleAction(item);
          }
        }
        const latestSt = buildUiState();
        if (val?.ver !== bundleVersion) {
          await sendCdp(sess, 'Runtime.addBinding', { name: BINDING_NAME });
          await sendCdp(sess, 'Runtime.evaluate', {
            expression: buildInjectedUiScript(bundleVersion, latestSt),
            returnByValue: true,
          });
        } else {
          await sendCdp(sess, 'Runtime.evaluate', {
            expression: `window.__AGYZhKitUpdate?.(${JSON.stringify(latestSt)})`,
            returnByValue: false,
          });
        }
      }

      const postSt = buildUiState();
      if (!postSt.isLocalized && !postSt.prebuildReady && !building && settings.autoMode !== 'manual') {
        void runPrebuild();
      }
    } finally {
      tickInFlight = false;
    }
  }

  async function shutdown({ disposeUi = false } = {}) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(pollTimer);
    if (disposeUi && holdsLease()) {
      for (const sess of sessions.values()) {
        if (sess.ws.readyState === WebSocket.OPEN) {
          await sendCdp(sess, 'Runtime.evaluate', {
            expression: 'window.__AGYZhKitDispose?.(); true;',
            returnByValue: true,
          });
        }
      }
    }
    for (const sess of sessions.values()) {
      try {
        sess.ws.close();
      } catch {
        // 忽略
      }
    }
    sessions.clear();
    try {
      if (existsSync(LEASE_FILE)) {
        const cur = JSON.parse(readFileSync(LEASE_FILE, 'utf8'));
        if (cur?.pid === process.pid) unlinkSync(LEASE_FILE);
      }
    } catch {
      // 忽略
    }
    setImmediate(() => process.exit(0));
  }

  if (process.stdin && !process.stdin.destroyed) {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      buf += String(chunk || '');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const cmd = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (cmd === 'SHUTDOWN_DISPOSE') void shutdown({ disposeUi: true });
      }
      if (buf.length > 4096) buf = '';
    });
    process.stdin.on('end', () => void shutdown({ disposeUi: false }));
    process.stdin.on('close', () => void shutdown({ disposeUi: false }));
    process.stdin.resume();
  }

  process.on('SIGTERM', () => void shutdown({ disposeUi: true }));
  process.on('SIGINT', () => void shutdown({ disposeUi: true }));

  void refreshProxyLauncher({ force: true });
  void tick();
  const pollTimer = setInterval(() => void tick(), POLL_INTERVAL_MS);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
) {
  void startZhDaemon();
}
