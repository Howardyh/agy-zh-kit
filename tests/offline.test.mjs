/**
 * `agy-zh-kit v2.0` 离线单元测试套件（零网络、零外部依赖）。
 * 覆盖：0-Token MCP 握手（line / LSP 双帧）、注入脚本语法与关键结构、
 * 脱离 Windows Job Object 重拉脚本生成、纯 Node `app.asar` 头部解析器。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TESTS_DIR, '..');
const MCP_ENTRY = join(REPO_ROOT, 'server', 'mcp-entry.mjs');

const { buildInjectedUiScript } = await import(pathToFileURL(join(REPO_ROOT, 'server', 'ui-injector.mjs')).href);
const { buildRelaunchPowerShellScript } = await import(pathToFileURL(join(REPO_ROOT, 'server', 'relauncher-win.mjs')).href);
const { inspectAsarHeader } = await import(pathToFileURL(join(REPO_ROOT, 'server', 'zh-daemon.mjs')).href);

function createMiniAsar(files) {
  const tree = { files: {} };
  const chunks = [];
  let offset = 0;
  for (const [rel, contentStr] of Object.entries(files)) {
    const buf = Buffer.from(contentStr, 'utf8');
    const parts = rel.split('/');
    let cur = tree;
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur.files[parts[i]] = cur.files[parts[i]] || { files: {} };
      cur = cur.files[parts[i]];
    }
    cur.files[parts[parts.length - 1]] = { size: buf.length, offset: String(offset) };
    chunks.push(buf);
    offset += buf.length;
  }
  const jsonBuf = Buffer.from(JSON.stringify(tree), 'utf8');
  const paddedLen = (jsonBuf.length + 3) & ~3;
  const header = Buffer.alloc(16 + paddedLen);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(8 + paddedLen, 4);
  header.writeUInt32LE(4 + paddedLen, 8);
  header.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(header, 16);
  return Buffer.concat([header, ...chunks]);
}

function testUiInjectorScript() {
  const state = {
    pluginVersion: '2.0.0',
    appVersion: '2.43.1',
    isLocalized: false,
    hasBackup: true,
    prebuildReady: true,
    upstreamTag: 'v1.25.6',
    origShaShort: '8F9BC53C9069',
    autoMode: 'prompt',
    autoSyncGithub: true,
    maintainerMode: true,
  };
  const script = buildInjectedUiScript('2.0.0-ui6', state);
  assert.doesNotThrow(() => new Function(script));
  for (const token of [
    'agy-zh-kit-settings-section',
    '#autoCheckForUpdates',
    'ag-zh-kit-restore-capsule',
    'data-ag-localization-skip',
    '__agyZhKitBridge',
    'repatch_and_relaunch',
    'restore_english',
    'check_upstream',
    'set_auto_mode',
    'sync_github_now',
    '.agy-zh-btn:not(.agy-zh-btn-primary):not(.agy-zh-btn-danger):hover:not(:disabled)',
    '.agy-zh-btn.agy-zh-btn-primary:hover:not(:disabled)',
    '#1d4ed8',
    '独立代理已关联',
  ]) {
    assert.ok(script.includes(token), `注入脚本缺少标记: ${token}`);
  }
  console.log('[PASS] ui-injector syntax & DOM anchor markers');
}

function testRelaunchScript() {
  const applyPs = buildRelaunchPowerShellScript({
    mode: 'apply_zh',
    targetExePath: 'C:\\Example\\Antigravity.exe',
    targetAsarPath: 'C:\\Example\\resources\\app.asar',
    patchedAsarPath: 'C:\\Example\\app.asar.patched',
    backupAsarPath: 'C:\\Example\\app.asar.bak',
    expectedPatchedSha256: 'ABCD1234',
    runtimeDir: 'C:\\Example\\runtime',
    pythonExe: 'C:\\Example\\python.exe',
    installDir: 'C:\\Example',
  });
  for (const marker of ['.ack', 'CloseMainWindow', '[System.IO.File]::Replace', '--remote-debugging-port=0', 'patch_plugin_ui']) {
    assert.ok(applyPs.includes(marker), `apply_zh 重拉脚本缺少: ${marker}`);
  }
  const restorePs = buildRelaunchPowerShellScript({
    mode: 'restore_en',
    targetExePath: 'C:\\Example\\Antigravity.exe',
    targetAsarPath: 'C:\\Example\\resources\\app.asar',
    backupAsarPath: 'C:\\Example\\app.asar.bak',
    expectedBackupSha256: '1234ABCD',
    installDir: 'C:\\Example',
  });
  assert.ok(restorePs.includes('.agyzhbak'), 'restore_en 脚本应还原内置插件 .agyzhbak');
  assert.ok(restorePs.includes('CloseMainWindow'));

  const proxyPs = buildRelaunchPowerShellScript({
    mode: 'apply_zh',
    targetExePath: 'C:\\Example\\Antigravity.exe',
    targetAsarPath: 'C:\\Example\\resources\\app.asar',
    patchedAsarPath: 'C:\\Example\\app.asar.patched',
    backupAsarPath: 'C:\\Example\\app.asar.bak',
    expectedPatchedSha256: 'ABCD1234',
    installDir: 'C:\\Example',
    proxyLauncher: {
      detected: true,
      kind: 'shortcut_target',
      label: 'Antigravity (Proxy)',
      lnkPath: 'C:\\Mock\\Antigravity-Proxy.lnk',
      targetPath: 'C:\\Windows\\System32\\wscript.exe',
      arguments: '//NoLogo "C:\\Mock\\Proxy.vbs"',
      workingDirectory: 'C:\\Mock',
    },
  });
  assert.ok(proxyPs.includes('language_server*'), '重拉脚本应排空 language_server 进程');
  assert.ok(proxyPs.includes("//NoLogo \"C:\\Mock\\Proxy.vbs\""), '重拉脚本应保留独立代理包装器参数');
  assert.ok(!proxyPs.includes('Proxy.vbs" --remote-debugging-port=0'), '严禁向 .vbs 包装器拼接调试端口参数');
  console.log('[PASS] relauncher-win apply_zh & restore_en script generation');
}

function testAsarHeaderInspector() {
  const dir = mkdtempSync(join(tmpdir(), 'agy-zh-asar-test-'));
  try {
    const enPath = join(dir, 'en.asar');
    writeFileSync(enPath, createMiniAsar({
      'package.json': JSON.stringify({ version: '2.43.1' }),
      'dist/preload.js': 'console.log("clean english");',
    }));
    assert.deepEqual(
      { v: inspectAsarHeader(enPath).appVersion, loc: inspectAsarHeader(enPath).isLocalized },
      { v: '2.43.1', loc: false },
    );

    const zhPath = join(dir, 'zh.asar');
    writeFileSync(zhPath, createMiniAsar({
      'package.json': JSON.stringify({ version: '2.43.1' }),
      'dist/preload.js': '// AGY_ZH_ENGINE_START\nconsole.log("zh");',
    }));
    assert.deepEqual(
      { v: inspectAsarHeader(zhPath).appVersion, loc: inspectAsarHeader(zhPath).isLocalized },
      { v: '2.43.1', loc: true },
    );
    console.log('[PASS] pure-Node app.asar header inspector');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function testMcpZeroToken(mode) {
  const child = spawn(process.execPath, [MCP_ENTRY], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, AGY_ZH_DISABLE_DAEMON: '1' },
  });
  let buf = Buffer.alloc(0);
  const pending = new Map();
  const drain = () => {
    while (buf.length > 0) {
      if (mode === 'lsp') {
        const sep = buf.indexOf('\r\n\r\n');
        if (sep === -1) break;
        const m = buf.subarray(0, sep).toString('ascii').match(/Content-Length:\s*(\d+)/i);
        const end = sep + 4 + Number(m[1]);
        if (buf.length < end) break;
        const msg = JSON.parse(buf.subarray(sep + 4, end).toString('utf8'));
        buf = buf.subarray(end);
        pending.get(msg.id)?.(msg);
      } else {
        const nl = buf.indexOf('\n');
        if (nl === -1) break;
        const msg = JSON.parse(buf.subarray(0, nl).toString('utf8'));
        buf = buf.subarray(nl + 1);
        pending.get(msg.id)?.(msg);
      }
    }
  };
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    drain();
  });
  const call = (payload) => new Promise((resolvePromise) => {
    pending.set(payload.id, resolvePromise);
    const body = JSON.stringify(payload);
    if (mode === 'lsp') {
      child.stdin.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);
    } else {
      child.stdin.write(`${body}\n`);
    }
  });
  try {
    const init = await call({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    });
    assert.equal(init.result.serverInfo.name, 'agy-zh-kit-host');
    const tools = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    assert.deepEqual(tools.result.tools, [], '0-Token 保活入口必须返回空工具列表');
    console.log(`[PASS] mcp-entry 0-Token handshake (${mode})`);
  } finally {
    child.stdin.end();
    await new Promise((r) => child.once('exit', r));
  }
}

async function main() {
  testUiInjectorScript();
  testRelaunchScript();
  testAsarHeaderInspector();
  await testMcpZeroToken('line');
  await testMcpZeroToken('lsp');
  console.log('ALL AGY-ZH-KIT OFFLINE TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
