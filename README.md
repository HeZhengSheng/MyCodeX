<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="MX Code logo" />
</p>

<h1 align="center">MX Code</h1>

<p align="center">面向多种编程代理（Coding Agents）的开源统一控制平面。</p>

<p align="center">
  <a href="https://github.com/HeZhengSheng/MyCodeX/releases"><strong>下载 Releases</strong></a> ·
  <a href="./docs/README.md">文档</a> ·
  <a href="./docs/operations/00_development.md">开发指南</a> ·
  <a href="https://github.com/HeZhengSheng/MyCodeX/issues">反馈问题</a>
</p>

<p align="center">
  <img src="./.github/readme/hero.webp" width="100%" alt="MX Code 界面预览" />
</p>

**MX Code**（MyCodeX）是一个开源的本地优先编程代理工作台。它在你的机器上运行并统一管理各类 Coding Agent，通过同一个高速桌面端与 Web 界面完成对话、权限审批、代码审查与源码提交。

项目基于开源的 [T3 Code](https://github.com/pingdotgg/t3code) 演进并完成全量 MX Code 品牌化重构，同时移除了外发产品遥测（Telemetry）与中继追踪逻辑，更加专注本地开发体验与隐私可控。

## 支持的代理与工具

MX Code 不绑定单一模型或厂商，只要本地安装并登录好对应工具即可直接调度：

- **内置接入**：Claude Code、Codex、Cursor、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx
- **通用协议**：支持任意兼容 [ACP](./docs/user/providers-acp.md) 的代理，以及通过 [MCP](./docs/user/outside-agents.md) 连接外部代理

## 核心特性

- **自带订阅（BYOS）**：不转售 Token，直接驱动你本地已配置、已登录的各家代理与 CLI。
- **多代理协同与切换**：所有代理集中在一个工作台；支持在同一会话线程中切换模型/代理，也支持子代理编排与任务委派。
- **独立 Git Worktree 与源码控制**：每个线程可使用独立的 Git worktree，内置差异（diff）审查、一键提交、推送与 PR 工作流（支持 GitHub、GitLab、Bitbucket、Azure DevOps、Forgejo、GitCafe 等）。
- **完整工作台能力**：内置终端、内置浏览器预览与自动化、权限模式控制、Skills 与 MCP 管理、Workflows、SnapShots 窗口截图与语音输入。
- **支持远程访问**：以同一套 Node WebSocket 服务端为核心，支持桌面端（Electron）、Web 端协同工作，并支持局域网、SSH 或 Tailscale 等远程连接方式。
- **去遥测、本地可控**：移除了外发遥测埋点与中继追踪请求，代码完全开放可审计。

### 内置浏览器自动化（Computer Use 能力与边界）

MX Code 已内置面向上下文开发的网页自动化能力，同时清晰界定其与 Codex / Antigravity 桌面端自带 Computer Use 的差异：

- **已具备的内置浏览器自动化能力**：代理可通过内置 `preview_*` 工具打开标签页、导航网址或本地/远端开发端口、点击、输入、拖拽、滚动、读取无障碍树（accessibility snapshot）与截图、执行页面脚本并录制操作过程；界面支持浮动预览、代理实时操作光标与**接管控制 / 释放控制**人工交接（详见 [内置浏览器指南](./docs/user/browser.md)），并支持多套隔离的浏览器配置（Profile）及一次性导入其他浏览器的已登录 Cookie（详见 [导入浏览器会话](./docs/user/browser-import.md)）。
- **操作范围聚焦内置浏览器**：目前主要在 MX Code 内置预览浏览器中完成网页操作，暂不提供类似 Codex `@Computer` 针对任意 Windows 原生桌面应用的通用前台控制，也不内置后台接管普通 Chrome 已登录标签页的专用扩展链路（若在 Codex 会话中使用 OpenAI Chrome 扩展，需按 [Codex 指南](./docs/user/providers-codex.md#openai-chrome-extension) 另行建立浏览器连接）。
- **会话复用与登录交接方式**：内置浏览器使用独立 Profile，Windows 端 Cookie 导入目前支持 Firefox、Zen 与 Helium（采用应用绑定加密的 Chromium 浏览器无法直接导入）。遇到登录或人机校验时，需通过**接管控制 / 释放控制**手动暂停并交还代理继续执行，暂不支持像 Antigravity 内置浏览器那样自动识别登录暂停并在原标签页登录后自动接续。

## 安装与使用

### 1. 下载桌面端（Windows）

前往 [GitHub Releases](https://github.com/HeZhengSheng/MyCodeX/releases) 下载最新的 Windows x64 安装包（`NSIS .exe`）。

> 本仓库已配置 [MX Code Windows Release](./.github/workflows/mycodex-win-release.yml) 工作流，可自动构建并发布 Windows 安装包。macOS / Linux 用户目前可通过下方方式从源码构建。

### 2. 登录至少一个编程代理

使用前请先在本地安装并登录至少一个代理，例如：

- [Claude Code](https://claude.com/product/claude-code)：安装后运行 `claude auth login`
- [Codex CLI](https://developers.openai.com/codex/cli)：安装后运行 `codex login`

更多提供商说明请查看 [安装与提供商指南](./docs/user/install.md)。

## 从源码运行与构建

仓库采用 Monorepo 结构（核心目录包括 `apps/desktop`、`apps/web`、`apps/server`、`apps/mobile`、`packages/*`）。

### 环境准备

- 安装 [Vite+](https://viteplus.dev/guide/)（`vp`，会自动匹配 `package.json` 中指定的 Node `26.13.1` 与 `pnpm`）
- 如需构建桌面端安装包或原生资源监控模块（`native/resource-monitor`），需准备 Rust 工具链及对应平台的 C++ 构建环境（详见 [开发运行手册](./docs/operations/00_development.md)）
- Windows 克隆建议开启长路径支持：

```powershell
git clone -c core.longpaths=true https://github.com/HeZhengSheng/MyCodeX.git
cd MyCodeX
```

### 本地开发

```bash
# 安装依赖
vp i

# 启动服务端 + Web 开发模式
vp run dev

# 启动 Electron 桌面端开发模式
vp run dev:desktop
```

### 打包桌面端产物

```bash
# Windows (NSIS x64 / arm64)
vp run dist:desktop:win

# macOS (DMG)
vp run dist:desktop:dmg

# Linux (AppImage)
vp run dist:desktop:linux
```

构建产物默认输出至 `release/` 目录。

## 文档索引

- [用户文档总览](./docs/README.md)
- [安装与首次运行](./docs/user/install.md)
- [内置浏览器](./docs/user/browser.md) · [导入浏览器会话](./docs/user/browser-import.md)
- [权限模式](./docs/user/permission-modes.md)
- [源码控制与 Diff](./docs/user/source-control.md)
- [远程访问指南](./docs/user/remote-access.md)
- [通过 MCP 连接外部代理](./docs/user/outside-agents.md)
- [常见问题（FAQ）](./docs/user/faq.md)
- [开发与构建手册](./docs/operations/00_development.md)
- [架构概览](./docs/internals/01_architecture.md)

## 许可证

本仓库源代码采用 [MIT 许可证](./LICENSE)。
