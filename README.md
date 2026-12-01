<p align="center">
  <a href="https://t3.codes">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="MX Code logo" />
  </a>
</p>

<h1 align="center">MX Code</h1>

<p align="center">面向编程代理（coding agents）的开源控制平面。</p>

<p align="center">
  <a href="https://t3.codes/download"><strong>下载</strong></a> ·
  <a href="https://apps.apple.com/us/app/mx-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.mxcode">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">文档</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="MX Code 桌面端展示已完成的 Claude 会话线程，旁边是手机端应用正在请求批准来自 Codex 的命令" />
  </a>
</p>

MX Code 在你的机器上运行各个编程代理，并为它们提供同一个高速统一的界面。在桌面端开启一个会话线程，然后用手机批准下一步操作。

它支持 Claude Code、Codex、Cursor、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx，以及任何支持 [ACP](./docs/user/providers-acp.md) 的代理。只要你的电脑上配置好了某个代理，MX Code 就能控制它。

## 核心特性

- **自带订阅。** MX Code 不转售 Token，而是直接驱动你已经登录的各类代理。
- **所有代理汇聚一处。** 可在会话线程中途切换模型，让 Claude 把任务交给 Codex 继续。
- **桌面端、Web 端与手机端。** 一个服务端，所有客户端实时同步相同的会话线程。提供原生 iOS 与 Android 应用。
- **原生支持远程。** 在任意机器上运行代理。通过局域网、Tailscale 或 [T3 Connect](./docs/user/remote-access.md) 随时连接。
- **内置 Git。** 每个线程都可以在独立的 worktree 中工作。审查代码差异（diff），然后一键提交、推送并创建 Pull Request。
- **极速体验。** 性能本身就是这里的核心功能。我们持续度量性能，并将哪怕一帧掉帧都视为 Bug。
- **真正开源。** 源代码采用 MIT 许可证。如果你不喜欢某些设计，完全可以使用自己的品牌标识进行 Fork。

## 安装

### 桌面端应用

前往 [下载 MX Code](https://t3.codes/download)（支持 macOS、Windows 和 Linux）。你也可以使用包管理器安装：

| 平台           | 命令                                                                    |
| -------------- | ----------------------------------------------------------------------- |
| macOS          | `brew install --cask mx-code`                                           |
| Windows        | `winget install T3Tools.MXCode` 或 `scoop install extras/mxcode`        |
| Arch Linux     | `yay -S mxcode-bin`                                                     |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#mxcode`            |
| Debian, Ubuntu | 从 [Releases](https://github.com/pingdotgg/mxcode/releases) 下载 `.deb` |

### 命令行

以下命令会安装 `t3` 命令。运行 `t3` 即可启动服务端并打开 Web 应用。

```bash
curl -fsSL https://t3.codes/install.sh | sh
```

在 Windows PowerShell 中运行：

```powershell
irm https://t3.codes/install.ps1 | iex
```

如果想免安装先试用一次，请运行 `npx t3@latest`。

### 手机端

从 [App Store](https://apps.apple.com/us/app/mx-code-remote-claude-more/id6787819824) 或 [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.mxcode) 获取应用。然后按照[远程访问指南](./docs/user/remote-access.md)将其连接到你的电脑。

### 登录一个代理

MX Code 需要你电脑上至少已安装并登录一个代理。例如，安装 [Claude Code](https://claude.com/product/claude-code) 并运行 `claude auth login`，或安装 [Codex CLI](https://developers.openai.com/codex/cli) 并运行 `codex login`。

[提供商配置](./docs/user/install.md#providers)中包含各个代理的具体配置步骤。[安装 MX Code](./docs/user/install.md) 涵盖了 nightly 构建、AppImage、WSL 和 NixOS 等场景。

## “等等，你们到底在卖什么？”

什么都不卖。我们打造 MX Code，是因为我们想要最极致的代理协同开发体验。我们受到了 Codex 桌面端应用、Conductor、Claude Desktop 和 Cursor Glass 等现有方案的启发，但它们都没有达到我们的要求。

我们想要一个高性能、原生支持远程且真正开源的工具。如果有一天我们走偏了方向，我们希望你拥有所需的一切，能够直接 Fork 源代码，并用你自己的名称和品牌打造出你想要的工具。

## 文档

- [安装与首次运行](./docs/user/install.md)
- [从手机或其他机器远程访问](./docs/user/remote-access.md)
- [权限模式](./docs/user/permission-modes.md)
- [源码控制](./docs/user/source-control.md)
- [通过 MCP 连接外部代理](./docs/user/outside-agents.md)
- [常见问题（FAQ）](./docs/user/faq.md)

完整文档列表请见[全部文档](./docs/README.md)。

## 参与贡献

我们的代码审查精力有限。小而聚焦的 Bug 修复最容易被合并。新功能需要先在讨论区获得批准。

- 功能请求请发布在 [Ideas 讨论区](https://github.com/pingdotgg/mxcode/discussions/categories/ideas)。
- 从源码构建请参考[开发运行手册](./docs/operations/00_development.md#first-checkout)。[架构概览](./docs/internals/01_architecture.md)解释了其工作原理。
- 需要帮助请加入 [Discord](https://discord.gg/jn4EGJjrvv)。

## 许可证

本仓库中的源代码采用 [MIT 许可证](./LICENSE)。

## 商标与分支

MIT 许可证**仅适用于源代码**。它不授予任何关于 T3 Tools, Inc. 的商标、品牌标识或商业外观（trade dress）的权利，包括 **MX Code** 名称、文字标识、徽标和应用图标。

如果你对 MX Code 的源代码进行 Fork、重新分发或基于其进行构建：

- **使用你自己的品牌标识。** 在任何公开的 Fork、重新分发的构建产物、网站、软件包或应用商店上架信息中，移除并替换 MX Code 的名称、文字标识、徽标和应用图标。
- **明确表明你的项目是非官方的。** 在你自己的项目中，不得在未毫不含糊地说明该项目为非官方、且与 T3 Tools, Inc. 无关联或未获其认可的情况下，使用 MX Code 的名称、文字标识、徽标或品牌标识。

以暗示官方地位或关联关系的方式使用我们的名称、文字标识、徽标或品牌标识属于商标侵权且违法。**任何在非官方情况下表明或暗示自己是 MX Code 官方版本的项目，都将受到法律允许范围内的全面追究。**
