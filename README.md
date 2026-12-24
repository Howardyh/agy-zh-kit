<p align="left">
  <img src="./assets/logo.svg" width="64" height="64" alt="AGY ZH Kit Logo" />
</p>

# AGY ZH Kit · Google Antigravity 自适应简体中文重汉化套件

<!-- AUTO_BADGES_START -->
[![Antigravity](https://img.shields.io/badge/Antigravity-2.43.1-2563EB.svg)](./versions/history.json)
[![Upstream](https://img.shields.io/badge/%E4%B8%8A%E6%B8%B8%E8%AF%8D%E5%85%B8-v1.25.6-10B981.svg)](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)
[![Topbar Guard](https://img.shields.io/badge/%E9%A1%B6%E6%A0%8F%E8%83%B6%E5%9B%8A%E9%98%B2%E8%AF%AF%E7%BF%BB-%E5%B7%B2%E5%90%AF%E7%94%A8-0EA5E9.svg)](#%E8%A7%A3%E5%86%B3%E4%BB%80%E4%B9%88%E7%97%9B%E7%82%B9)
[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](./LICENSE)
<!-- AUTO_BADGES_END -->

> **每次 Antigravity 官方一更新，中文界面又变回全英文？顶栏监控胶囊里的 `3.5s` 被误翻成 `3。5s`？更新后顶栏插件不见了？**
>
> **这个小工具就是专门给小白准备的“一键无损重汉化 + 顶栏胶囊护航器”——复制一段话发给 AI 就能自动装好，以后更新只需双击一次或喊 AI 一句话！**

---

## 💡 解决什么痛点

- **自动跟随新版、不用等汉化包慢半拍**：运行时自动从 [QingniaoDawn/Antigravity-YiJianHanHua](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua) 拉取并校验最新原版汉化引擎，现场对你的新版 `app.asar` 备份并离线构建，3 秒无缝恢复中文。
- **彻底告别顶栏小数点误翻 `。`**：自动给 `usage-monitor` 与 `gemini-codex-jev` 顶栏状态胶囊注入免疫保护，杜绝 `3.5s` / `84.7 t/s` 被翻译成中文句号 `。`。
- **更新不丢顶栏监控胶囊**：部署时自动维护桌面与开始菜单 `Antigravity.lnk` 快捷方式的 `--remote-debugging-port=0` 参数，重启后顶栏胶囊依旧常驻。
- **安全可回滚，绝不乱改原版**：每次汉化前都会先备份当前版本的官方原版 `app.asar` 并记录 SHA-256；替换采用原子写入 + 自动语法校验 + 失败自动回滚；想变回纯英文原版，随时一键还原。
- **100% 干净零隐私**：本仓库不包含任何官方闭源 `app.asar`、个人路径、密钥或账号信息，所有提交与发布包均强制通过自动化 Zero-PII 门禁。

---

## 📦 超简单安装方式（任选一种）

> **前置准备**：Windows 10/11 电脑已安装 **Google Antigravity** 与 **Python 3.8+**（Node.js 18+ 可选，用于额外 JS 语法校验）。

### ⭐ 方式一：复制一段话发给 AI Agent，全自动帮你装好（最推荐 · 小白零动手）

#### 1）首次安装与汉化（直接复制发给 Antigravity / Codex / Claude Code）

```text
请帮我安装并使用开源项目 agy-zh-kit（仓库地址：https://github.com/Howardyh/agy-zh-kit ）为我的 Google Antigravity 完成全量简体中文汉化与顶栏状态胶囊兼容配置：
1. 将仓库克隆到 %USERPROFILE%\.gemini\antigravity_zh_kit（如果电脑没装 git，请直接下载 https://github.com/Howardyh/agy-zh-kit/archive/refs/heads/main.zip 并解压到该目录，确保 scripts\apply_full_zh.ps1 位于正确位置，不要多套一层文件夹）。
2. 先执行只读检测：读取 Antigravity 当前版本号和 app.asar 的 SHA-256，在 %USERPROFILE%\.gemini\antigravity_backups\auto_<版本号>\ 下备份原版主包并核对 SHA-256。
3. 运行脚本自动拉取并校验上游 QingniaoDawn/Antigravity-YiJianHanHua 最新原版汉化引擎（保留版权声明），调用 scripts\build_isolated.py 在离线目录构建带双顶栏胶囊免疫保护的 app.asar.patched 并完成语法与完整性校验。
4. 注意：如果你当前正在 Antigravity 内部运行，切勿强行结束自身进程！请在预构建校验通过后，明确提示我保存工作并双击运行 %USERPROFILE%\.gemini\antigravity_zh_kit\一键汉化与更新.bat（或给出独立 PowerShell 命令），完成自动关闭、替换与重启。
```

#### 2）以后每次 Antigravity 官方更新后（只需发这一句话）

```text
我更新了，汉化一下
```

### 💻 方式二：小白纯手动双击两步搞定

1. 前往右侧 **[Releases 页面](https://github.com/Howardyh/agy-zh-kit/releases/latest)**，下载最新的 `agy-zh-kit-v*.zip` 并完整解压到任意固定文件夹（如 `C:\Users\你的用户名\.gemini\antigravity_zh_kit`）。
2. 先保存好手头工作，然后直接**双击 `一键汉化与更新.bat`**（首次运行会自动联网拉取上游官方原版词典并校验 SHA-256，然后自动温和关闭 Antigravity、备份原版、构建汉化、维护顶栏参数并重新启动）。

### 🔄 想恢复官方纯英文原版？

直接**双击 `一键还原原版.bat`**，脚本会自动匹配你当前版本对应的 SHA-256 原版备份并无损还原。

---

## 📊 已实测兼容版本一览

> 注：本表记录已在本机完整跑通「原版备份 → 离线构建 → 逐文件校验 → 菜单零漏翻 → 顶栏胶囊免疫注入」的全部版本。出于版权合规考虑，Releases 仅提供工具套件与未修改的上游原版压缩包（含作者声明），**不分发** Google 闭源 `app.asar`。

<!-- AUTO_VERSION_TABLE_START -->
| 客户端版本 | 适配日期 | 原版 `app.asar` 大小 | 原版 SHA-256（前 16 位） | 上游汉化版本 | 更新说明 |
| :--- | :--- | ---: | :--- | :--- | :--- |
| **`2.43.1`** | 2026-12-24 | 8,688,903 B | `8F9BC53C9069BB8D` | `v1.25.6` | 适配 Antigravity 2.43.1：826 个打包文件校验通过，378 个外置引用完整保留，内置 swarm 插件已核验为汉化兼容状态，并上线公开仓库与 Zero-PII 自动同步 |
| **`2.43.0`** | 2026-12-23 | 8,688,903 B | `817D08C3DDAF271B` | `v1.25.6` | 适配 Antigravity 2.43.0：826 个打包文件校验通过，20 个改动 JS 语法校验通过，原生菜单零漏翻 |
| **`2.42.0`** | 2026-12-18 | 8,260,069 B | `BBF8E02CFD449CE2` | `v1.25.6` | 适配 Antigravity 2.42.0：同步上游 v1.25.6（词典 1.26.5 / 引擎 1.15.6），修复模型菜单思考强度与编排器提示混排 |
| **`2.41.1`** | 2026-12-15 | 7,675,748 B | `E9B27E4583B0809D` | `v1.24.0` | 适配 Antigravity 2.41.1：816 个打包文件逐字节校验通过，378 个外置 unpacked 引用完整保留，原生菜单零漏翻 |
| **`2.40.0`** | 2026-12-12 | 7,635,095 B | `2B9919D7AFADF920` | `v1.24.0` | 适配 Antigravity 2.40.0：同步上游 v1.24.0（词典 1.25.0），新增 590 条精确译文与原版 SHA-256 防错版印记 |
| **`2.39.0`** | 2026-12-08 | 7,337,891 B | `5648860BFB7C4ED5` | `v1.21.1` | 适配 Antigravity 2.39.0：原版备份、离线构建、顶栏双胶囊免疫注入与内置插件检查通过 |
| **`2.38.0`** | 2026-12-04 | 7,237,899 B | `2C503F76478789FD` | `v1.21.1` | 适配 Antigravity 2.38.0：原版备份、离线构建、逐文件完整性校验与一键部署就绪 |
| **`2.37.0`** | 2026-12-01 | 6,760,065 B | `7781B2AA00300902` | `v1.21.1` | 适配 Antigravity 2.37.0：升级自适应重汉化脚本，支持自动备份未知新版本并现场离线构建 |
| **`2.36.0`** | 2026-11-28 | 6,729,546 B | `D2BC25EAB00F2FF6` | `v1.21.1` | 适配 Antigravity 2.36.0：隔离重构建通过语法校验，保留顶栏胶囊调试端口与防小数点误翻保护 |
| **`2.35.2`** | 2026-11-25 | 6,729,546 B | `E057115571CF5085` | `v1.21.1` | 首发基线版本：全量简体中文汉化 + 补全增量词条 + 双顶栏胶囊防误翻免疫保护 + 原子替换回滚机制 |
<!-- AUTO_VERSION_TABLE_END -->

完整历史 SHA-256 与变更记录见 [CHANGELOG.md](./CHANGELOG.md) 和 [versions/history.json](./versions/history.json)。

---

## ❓ 常见问题（小白排障）

**Q1：双击后提示「Antigravity 仍在运行」或等了 15 秒没关掉怎么办？**
> 可能是你有未保存的文件弹出了确认框。先手动保存并退出 Antigravity，再重新双击 `一键汉化与更新.bat` 即可。

**Q2：杀毒软件或 Windows SmartScreen 弹出提醒正常吗？**
> 因为本工具需要替你写入 Antigravity 安装目录的 `app.asar` 并读取 GitHub 发布包，脚本全部明文开源可读、零外发隐私数据，可放心查看 `scripts/` 下所有源码或自行运行 `node tests/privacy_check.mjs` 自检。

**Q3：为什么不直接放一个改好的 `app.asar` 供下载？**
> 两个原因：① `app.asar` 是 Google Antigravity 的闭源程序主体，不能公开再分发；② 本地现场基于你电脑上当前版本的官方原包打补丁，永远不会出现“版本号差一个小点导致崩溃或白屏”的问题。

**Q4：以后我更新汉化后，想同步到自己的 GitHub 仓库怎么用？**
> 运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sync_release.ps1` 即可自动更新版本表、执行 Zero-PII 隐私扫描、提交推送并发布对应 Release。

---

## 🙏 核心致谢与版权声明

- 本项目核心翻译引擎、简体中文词典与内置插件补丁能力来源于开源项目 **[QingniaoDawn/Antigravity-YiJianHanHua](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)**（作者：青鸟 / QingniaoDawn）。
- 本仓库源码树 **不包含** 修改后的上游文件；Releases 中归档的上游原版压缩包均**未作任何修改**，并完整附带原作者声明（`UPSTREAM_LICENSE.txt`）与原仓库地址。
- 本仓库原创脚本采用 [MIT License](./LICENSE) 开源。
