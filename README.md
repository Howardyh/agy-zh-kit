<p align="left">
  <img src="./assets/logo.svg" width="64" height="64" alt="AGY ZH Kit Logo" />
</p>

# [已归档] AGY ZH Kit · Google Antigravity 自适应简体中文重汉化插件

<!-- AUTO_BADGES_START -->
[![Antigravity](https://img.shields.io/badge/Antigravity-2.43.1-2563EB.svg)](./versions/history.json)
[![Upstream](https://img.shields.io/badge/%E4%B8%8A%E6%B8%B8%E8%AF%8D%E5%85%B8-v1.25.6-10B981.svg)](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)
[![Topbar Guard](https://img.shields.io/badge/%E9%A1%B6%E6%A0%8F%E8%83%B6%E5%9B%8A%E9%98%B2%E8%AF%AF%E7%BF%BB-%E5%B7%B2%E5%90%AF%E7%94%A8-0EA5E9.svg)](#%E8%A7%A3%E5%86%B3%E4%BB%80%E4%B9%88%E7%97%9B%E7%82%B9)
[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](./LICENSE)
<!-- AUTO_BADGES_END -->

> [!IMPORTANT]
> **📢 归档停止维护公告（2026-12-25）：Google Antigravity 官方现已原生提供简体中文！**
>
> 随着官方客户端正式内置中文支持，本第三方汉化项目已完成历史过渡使命并转为**只读归档（Archived）**，不再更新维护。
> - **新用户**：请直接下载/升级至最新版 Google Antigravity 使用官方内置中文，无需安装本套件。
> - **老用户迁移官方中文**：若此前安装过本汉化补丁，请先通过设置页「还原英文」或运行 `一键还原原版.bat` 恢复纯净官方主包，随后删除 `%USERPROFILE%\.gemini\config\plugins\agy-zh-kit` 插件目录即可无缝切换至官方原生中文。

> **每次 Antigravity 官方一更新，中文界面又变回全英文？还要手动退出客户端去找 `.bat` 双击？顶栏监控胶囊里的 `3.5s` 被误翻成 `3。5s`？**
>
> **装一次 `agy-zh-kit v2.0` 插件就一劳永逸：在 `设置 → 通用` 里直接新增「简体中文与热更新」卡片，更新后后台自动静默预构建中文包，点一下按钮 1 秒自动重启恢复全中文 + 顶栏状态胶囊！**

---

## 💡 解决什么痛点

- **永不被官方更新覆盖的 `0 Token` 常驻插件**：放在 Antigravity 全局插件目录（`tools/list` 返回 `[]`，**消耗 0 个大模型 Token**），不会像包内补丁一样随更新消失。
- **设置页原生区块 + 顶栏按需恢复胶囊**：
  - 打开 **设置（Settings）→ 通用（General）**，在 `应用程序` 下方直接提供 **`一键重汉化并重启`**、**`检查新词典`**、**`还原英文`** 与恢复策略切换（`一键确认` / `全自动重启` / `仅手动`）。
  - 平时已汉化时**完全隐身**不占顶栏；一旦官方更新掉了汉化，顶栏自动浮现一枚 `🌏 汉化已就绪 · 点此重启生效` 胶囊（即便官方 NSIS 更新器无参数重启丢了调试端口，也会弹出置顶原生确认框一键修复）。
- **彻底告别顶栏小数点误翻 `。`**：自动为 `usage-monitor` 与 `gemini-codex-jev` 顶栏状态胶囊注入免疫保护，杜绝 `3.5s` / `84.7 t/s` 被翻译成中文句号 `。`。
- **脱离进程树安全重启 + 自动回滚**：采用 `Shell.Application` / WMI 脱离 Windows Job Object 原子替换 `app.asar`，先温和关闭窗口绝不强杀丢稿，失败自动回滚原版 `.bak`。
- **100% 干净零隐私**：本仓库不包含任何官方闭源 `app.asar`、个人路径、密钥或账号信息；维护者 GitHub 同步开关仅在检测到维护者本地仓库时显示，普通用户完全不可见。

---

## 📦 超简单安装方式（任选一种）

> **前置准备**：Windows 10/11 电脑已安装 **Google Antigravity**、**Python 3.8+** 与 **Node.js 18+**。

### ⭐ 方式一：复制一段话发给 AI Agent，全自动装好插件（最推荐 · 小白零动手）

#### 1）首次安装插件与汉化（直接复制发给 Antigravity / Codex / Claude Code）

```text
请帮我安装并使用开源插件 agy-zh-kit（仓库地址：https://github.com/Howardyh/agy-zh-kit ）为我的 Google Antigravity 部署简体中文热更新插件：
1. 将仓库克隆到 Antigravity 全局插件目录 %USERPROFILE%\.gemini\config\plugins\agy-zh-kit（如果电脑没装 git，请下载 https://github.com/Howardyh/agy-zh-kit/archive/refs/heads/main.zip 并解压到该目录，确保 plugin.json 直接位于 agy-zh-kit 根目录下，不要多套一层文件夹）。
2. 运行 node tests\offline.test.mjs 和 node tests\privacy_check.mjs 验证插件与脚本自检通过。
3. 执行 powershell -NoProfile -ExecutionPolicy Bypass -File scripts\apply_full_zh.ps1 -BuildOnly 预构建当前版本的全量中文汉化包（自动拉取并校验上游 QingniaoDawn/Antigravity-YiJianHanHua 原版引擎，保留版权声明，切勿强行结束正在运行的 Antigravity 进程）。
4. 后台启动 server\zh-daemon.mjs 即可立刻在 Antigravity 的「设置 → 通用」中看到「简体中文与热更新」区块，并在顶栏出现一键恢复中文胶囊；提醒我点击按钮即可 1 秒自动重启恢复中文。
```

#### 2）以后每次 Antigravity 官方更新后

- **最省事**：**什么都不用输！** 更新重启后等 3 秒，直接点弹出的确认框、顶栏 `🌏 汉化已就绪 · 点此重启生效` 胶囊，或打开 **设置 → 通用 → 一键重汉化并重启**。
- **也可以喊 AI**：`我更新了，汉化一下`

### 💻 方式二：小白纯手动双击两步搞定（免插件模式同样支持）

1. 前往右侧 **[Releases 页面](https://github.com/Howardyh/agy-zh-kit/releases/latest)**，下载最新的 `agy-zh-kit-v*.zip` 并完整解压到 `%USERPROFILE%\.gemini\config\plugins\agy-zh-kit`（或任意固定目录）。
2. 先保存好手头工作，直接**双击 `一键汉化与更新.bat`**（首次运行会自动拉取上游原版词典并校验 SHA-256，温和关闭客户端、替换主包、修复顶栏端口并自动重启）；解压在 `plugins\agy-zh-kit` 目录时下次重启还会自动启用设置页区块！

### 🔄 想恢复官方纯英文原版？

在 **设置 → 通用 → 简体中文与热更新** 中连点两次 **`还原英文`**，或直接**双击 `一键还原原版.bat`**，自动匹配对应版本原版 `.bak` 无损还原。

---

## 📊 已实测兼容版本一览

> 注：本表记录已在本机完整跑通「原版备份 → 离线构建 → 逐文件校验 → 菜单零漏翻 → 顶栏胶囊免疫注入」的全部版本。出于版权合规考虑，Releases 仅提供工具套件与未修改的上游原版压缩包（含作者声明），**不分发** Google 闭源 `app.asar`。

<!-- AUTO_VERSION_TABLE_START -->
| 客户端版本 | 适配日期 | 原版 `app.asar` 大小 | 原版 SHA-256（前 16 位） | 上游汉化版本 | 更新说明 |
| :--- | :--- | ---: | :--- | :--- | :--- |
| **`2.43.1`** | 2026-12-24 | 8,688,903 B | `8F9BC53C9069BB8D` | `v1.25.6` | 升级为 v2.0.0 原生设置页区块与更新自愈插件（0 Token 常驻），含顶栏按需恢复胶囊、脱离 Job Object 重启替换与 PAC 代理兼容 |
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

**Q1：装了这个插件会浪费 AI 的上下文额度（Token）吗？**
> 不会！`mcp_config.json` 仅用于随客户端自动拉起后台守护进程，`tools/list` 严格返回空数组 `[]`，**消耗 0 个 Token**；且设置页与守护进程走内存绑定通信，**不开任何本地 HTTP/TCP 端口**。

**Q2：点击「一键重汉化并重启」后提示等待退出超时怎么办？**
> 可能是窗口内有未保存文件弹出了确认框。先手动保存并关掉提示框，重新点击一次即可（脚本绝不会暴力强杀导致丢稿）。

**Q3：为什么平时顶栏看不到那个恢复中文的胶囊？**
> 因为当前已经是中文已汉化状态时，它会自动隐藏不占空间；只有客户端更新掉汉化后才会自动浮现提醒你点一下恢复。

**Q4：以后更新词典或想同步自己的仓库怎么操作？**
> 在设置页直接点「检查新词典」即可自动拉取校验并重构建；维护者可在设置页第三行开启「重汉化后自动同步至 GitHub」或运行 `scripts\sync_release.ps1`（自动强制先过 Zero-PII 门禁）。

---

## 🙏 核心致谢与版权声明

- 本项目核心翻译引擎、简体中文词典与内置插件补丁能力来源于开源项目 **[QingniaoDawn/Antigravity-YiJianHanHua](https://github.com/QingniaoDawn/Antigravity-YiJianHanHua)**（作者：青鸟 / QingniaoDawn）。
- 本仓库源码树 **不包含** 修改后的上游文件；Releases 中归档的上游原版压缩包均**未作任何修改**，并完整附带原作者声明（`UPSTREAM_LICENSE.txt`）与原仓库地址。
- 本仓库原创插件与脚本采用 [MIT License](./LICENSE) 开源。
