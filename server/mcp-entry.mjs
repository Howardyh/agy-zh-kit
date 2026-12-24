/**
 * 零工具开销的轻量 MCP Stdio 宿主保活入口 (`mcp_config.json`)。
 * 1. `tools/list` 严格返回空数组 `[]`，消耗 0 个大模型上下文 Token；
 * 2. 自动托管并监管 `zh-daemon.mjs`（官方更新后即使缺少调试端口仍可后台自启预构建）；
 * 3. 客户端退出或禁用插件导致 `stdin` 关闭时，通知守护进程卸载 DOM 并干净退出。
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const DAEMON_PATH = join(SERVER_DIR, 'zh-daemon.mjs');
const MANIFEST_PATH = join(dirname(SERVER_DIR), 'plugin.json');

const SUPPORTED_MCP_VERSIONS = new Set([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);
const DEFAULT_MCP_VERSION = '2025-03-26';

function readVersion() {
  try {
    if (existsSync(MANIFEST_PATH)) {
      const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    }
  } catch {
    // 忽略清单读取异常
  }
  return '2.0.0';
}

export function handleJsonRpcMessage(msg, version = '2.0.0') {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    const requested = String(params?.protocolVersion || '');
    const protocolVersion = SUPPORTED_MCP_VERSIONS.has(requested)
      ? requested
      : DEFAULT_MCP_VERSION;
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'agy-zh-kit-host', version },
      },
    };
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'ping') {
    return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: [] },
    };
  }

  if (method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: [] } };
  }

  if (method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: [] } };
  }

  if (isNotification) return null;
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer() {
  const version = readVersion();
  let framingMode = null;
  let rawBuffer = Buffer.alloc(0);
  let stdinClosed = false;
  let shuttingDown = false;
  let daemonChild = null;
  let respawnTimer = null;
  let rapidCrashCount = 0;

  function spawnDaemon() {
    if (shuttingDown || process.env.AGY_ZH_DISABLE_DAEMON === '1' || !existsSync(DAEMON_PATH)) {
      return;
    }
    const startedAt = Date.now();
    let finished = false;
    const onFinish = (code) => {
      if (finished) return;
      finished = true;
      daemonChild = null;
      if (shuttingDown) return;
      const stable = code === 0 || Date.now() - startedAt >= 10_000;
      rapidCrashCount = stable ? 0 : rapidCrashCount + 1;
      const delay = stable
        ? 1500
        : Math.min(15_000, 1000 * 2 ** Math.min(rapidCrashCount - 1, 4));
      respawnTimer = setTimeout(spawnDaemon, delay);
      respawnTimer.unref?.();
    };
    try {
      daemonChild = spawn(process.execPath, [DAEMON_PATH], {
        cwd: SERVER_DIR,
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      daemonChild.stdin?.on('error', () => {});
      daemonChild.on('error', () => onFinish(null));
      daemonChild.on('exit', onFinish);
    } catch {
      onFinish(null);
    }
  }

  function disposeDaemon() {
    shuttingDown = true;
    clearTimeout(respawnTimer);
    if (!daemonChild) return;
    const child = daemonChild;
    daemonChild = null;
    try {
      child.stdin?.write('SHUTDOWN_DISPOSE\n');
      child.stdin?.end();
    } catch {
      try {
        child.kill();
      } catch {
        // 忽略清理异常
      }
    }
  }

  function writeResponse(payload, mode) {
    const body = JSON.stringify(payload);
    if (mode === 'lsp') {
      const byteLen = Buffer.byteLength(body, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
    } else {
      process.stdout.write(`${body}\n`);
    }
  }

  function parseFrames() {
    while (rawBuffer.length > 0) {
      const probe = rawBuffer.subarray(0, Math.min(rawBuffer.length, 32)).toString('ascii');
      if (framingMode === 'lsp' || /^Content-Length:/i.test(probe)) {
        framingMode = 'lsp';
        const crlfIdx = rawBuffer.indexOf('\r\n\r\n');
        const lfIdx = rawBuffer.indexOf('\n\n');
        let sepIdx = -1;
        let sepLen = 0;
        if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx < lfIdx)) {
          sepIdx = crlfIdx;
          sepLen = 4;
        } else if (lfIdx !== -1) {
          sepIdx = lfIdx;
          sepLen = 2;
        }
        if (sepIdx === -1) break;
        const header = rawBuffer.subarray(0, sepIdx).toString('ascii');
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          rawBuffer = rawBuffer.subarray(sepIdx + sepLen);
          continue;
        }
        const totalLen = sepIdx + sepLen + Number(match[1]);
        if (rawBuffer.length < totalLen) break;
        const text = rawBuffer.subarray(sepIdx + sepLen, totalLen).toString('utf8');
        rawBuffer = rawBuffer.subarray(totalLen);
        try {
          const resp = handleJsonRpcMessage(JSON.parse(text), version);
          if (resp) writeResponse(resp, 'lsp');
        } catch {
          // 忽略损坏帧
        }
      } else {
        const nlIdx = rawBuffer.indexOf('\n');
        if (nlIdx === -1) break;
        const line = rawBuffer.subarray(0, nlIdx).toString('utf8').trim();
        rawBuffer = rawBuffer.subarray(nlIdx + 1);
        if (!line) continue;
        if (!framingMode) framingMode = 'line';
        try {
          const resp = handleJsonRpcMessage(JSON.parse(line), version);
          if (resp) writeResponse(resp, framingMode);
        } catch {
          // 忽略损坏行
        }
      }
    }
  }

  spawnDaemon();

  process.stdin.on('data', (chunk) => {
    rawBuffer = Buffer.concat([rawBuffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    parseFrames();
  });

  const onExit = () => {
    if (stdinClosed) return;
    stdinClosed = true;
    disposeDaemon();
    setImmediate(() => process.exit(0));
  };

  process.stdin.on('end', onExit);
  process.stdin.on('close', onExit);
  process.on('SIGINT', onExit);
  process.on('SIGTERM', onExit);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
) {
  startStdioServer();
}
