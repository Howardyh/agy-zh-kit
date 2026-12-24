/**
 * Zero-PII 隐私与合规自动化门禁脚本（零外部依赖）。
 * 扫描目标仓库源码树、可选 Release 解压目录以及 Git 提交历史。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');

function parseArgs(argv) {
  let scanDir = null;
  let gitExe = 'git';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--scan-dir' && argv[i + 1]) scanDir = resolve(argv[++i]);
    else if (argv[i] === '--git' && argv[i + 1]) gitExe = argv[++i];
  }
  return { scanDir, gitExe };
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '_build', '_runtime', '__pycache__', 'release_dist', '.dist']);
const TEXT_EXT = /\.(?:md|txt|json|js|mjs|cjs|ts|py|ps1|bat|cmd|sh|svg|yml|yaml|gitignore)$/i;
const FORBIDDEN_FILE_NAMES = new Set([
  'engine.js',
  'localize.py',
  'zh_data.json',
  'zh_data.orig.json',
  'build_report.json',
  'SHA256SUMS.txt',
]);
const FORBIDDEN_EXT = /\.(?:asar|bak|tmp|pem|key|pfx|p12)$/i;

const runtimeUser = (() => {
  try { return os.userInfo().username || ''; } catch { return ''; }
})();
const runtimeHost = (() => {
  try { return os.hostname() || ''; } catch { return ''; }
})();
const envComputer = process.env.COMPUTERNAME || '';
const encodedLegacyToken = String.fromCharCode(102, 108, 111, 97, 116);

const forbiddenSubstrings = Array.from(new Set(
  [runtimeUser, runtimeHost, envComputer, encodedLegacyToken]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter((v) => v.length >= 4 && !['admin', 'administrator', 'user', 'root', 'node', 'home', 'test'].includes(v)),
));

const regexRules = [
  { name: 'Windows 用户绝对路径', re: /[a-z]:[\\/]+users[\\/]+(?!%USERPROFILE%|<[^>]+>|\$env:)[a-z0-9._-]+/gi },
  { name: 'Unix/macOS 用户绝对路径', re: /\/(?:Users|home)\/(?!<[^>]+>|\$HOME)[a-z0-9._-]+/gi },
  { name: '非 noreply 邮箱地址', re: /\b[A-Z0-9._%+-]+@(?!users\.noreply\.github\.com\b)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { name: 'GitHub Token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'API Key / Secret', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b|\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { name: 'Bearer Token', re: /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi },
  { name: '私钥块', re: /-----BEGIN (?:RSA |EC |OPENSSH |PRIVATE )?PRIVATE KEY-----/g },
  { name: '36 位会话/账户 UUID', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
];

const violations = [];

function checkText(label, text) {
  const lower = text.toLowerCase();
  for (const token of forbiddenSubstrings) {
    if (lower.includes(token)) {
      violations.push(`[敏感词] ${label}: 命中本机身份或禁止标识（长度 ${token.length}）`);
    }
  }
  for (const rule of regexRules) {
    rule.re.lastIndex = 0;
    const match = rule.re.exec(text);
    if (match) {
      violations.push(`[${rule.name}] ${label}: ${match[0].slice(0, 60)}`);
    }
  }
}

function walkDir(baseDir, relPrefix = '') {
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('_backup') || entry.name.startsWith('_stage')) {
      continue;
    }
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = join(baseDir, entry.name);
    if (entry.isDirectory()) {
      walkDir(full, rel);
      continue;
    }
    if (FORBIDDEN_FILE_NAMES.has(entry.name) || FORBIDDEN_EXT.test(entry.name) || entry.name.toLowerCase().endsWith('.zip')) {
      violations.push(`[禁止追踪文件] ${rel}`);
      continue;
    }
    if (TEXT_EXT.test(entry.name) || entry.name === '.gitignore' || entry.name === 'LICENSE') {
      const content = readFileSync(full, 'utf8');
      checkText(rel, content);
    }
  }
}

function checkGitHistory(repoDir, gitExe) {
  if (!existsSync(join(repoDir, '.git'))) return;
  let logText = '';
  try {
    logText = execFileSync(gitExe, ['-C', repoDir, 'log', '--all', '--format=%H|%an|%ae|%cn|%ce|%B'], {
      encoding: 'utf8',
      timeout: 10000,
    });
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '');
    if (/does not have any commits yet/i.test(msg)) return;
    throw err;
  }
  if (logText.trim()) checkText('git-log-history', logText);
  const tracked = execFileSync(gitExe, ['-C', repoDir, 'ls-files'], { encoding: 'utf8', timeout: 10000 })
    .split(/\r?\n/)
    .filter(Boolean);
  for (const file of tracked) {
    const base = file.split('/').pop() || file;
    if (FORBIDDEN_FILE_NAMES.has(base) || FORBIDDEN_EXT.test(base) || base.toLowerCase().endsWith('.zip')) {
      violations.push(`[Git 已跟踪禁传文件] ${file}`);
    }
  }
}

function main() {
  const { scanDir, gitExe } = parseArgs(process.argv.slice(2));
  const target = scanDir || REPO_ROOT;
  if (!existsSync(target)) throw new Error(`扫描目录不存在: ${target}`);
  walkDir(target);
  if (!scanDir) checkGitHistory(REPO_ROOT, gitExe);

  if (violations.length > 0) {
    console.error(`[FAIL] 隐私与合规门禁拦截（共 ${violations.length} 项）:`);
    for (const v of violations) console.error('  - ' + v);
    process.exit(1);
  }
  console.log(`[PASS] Zero-PII 隐私与合规扫描通过: ${target}`);
}

main();
