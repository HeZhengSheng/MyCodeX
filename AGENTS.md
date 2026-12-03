# MX Code

MX Code 是一个面向编程代理（coding agents）的极简 GUI。它通过 Node WebSocket 服务器封装各个提供商的 CLI 与代理（Codex、Claude Code、Cursor、Grok、OpenCode、Antigravity、Kiro、Pi、Muse Code、fx），并为 Web、桌面端和移动端客户端提供服务。

你可以把 MX Code 看作 Claude Desktop、Codex App、Cursor Glass 和 Conductor 等应用的开源“自带订阅（bring-your-own-subscription）”替代方案。

## 产品功能清单维护

- 桌面端功能清单位于仓库上一层的 `../MX Code 产品功能清单（按前端界面结构四级）.xlsx`。需要补充或纠错时，直接更新这份工作簿。`../outputs/` 下的文件是历史交付件。
- 每次提交前都要核对并更新这份清单，按本次改动增删或修订对应的功能条目。功能无变化时，也要在「盘点说明」记录核对结果。
- 提交后在「盘点说明」填入实际提交号。每次推送前再按本次将推送的全部改动更新清单，回读确认条目和盘点基准与待推送的最新提交一致。公开版本与发布链接按实际发布结果填写。
- 按桌面端实际界面维护四级分类，核对入口、显示条件和适用范围。保留原有工作簿结构，写回后核验修改内容。

## MX Code 的独特之处

我们有超过 50 万名喜爱 MX Code 的用户。在持续迭代产品的过程中，守住用户喜爱的核心特质至关重要。以下是我们绝不妥协的原则清单：

### 1. 开源为本

MX Code 是真正开放的。我们公开路线图、公开思考方式，当然也公开所有代码。大量用户会运行自己的分支（MIT 许可证仅涵盖源代码）。我们坚持公开协作，并应努力保持下去。

### 2. 性能绝不妥协

许多应用因为糟糕的技术决策和低质量代码（"slop"）而变得臃肿卡顿。我们没有这样，我们对 MX Code 的性能引以为傲。我们会定期排查性能回退——常见原因包括通过 WebSocket 发送过多数据、CSS 动画导致 GPU 占用飙升、列表渲染困难等。请确保所有改动都充分考虑性能影响。

### 3. 原生支持远程

MX Code 的 WebSocket 层（`t3`）架构支撑了许多强大的远程功能，这些功能已成为产品的核心。无论是用户通过局域网直连、使用 Tailscale，还是全面使用 T3 Connect（我们的隧道方案，同样位于本仓库中），我们都必须确保新功能得到良好支持。

### 4. 多端覆盖

MX Code 拥有 3 个核心应用端：**Web**、**桌面端（Desktop）**和**移动端（Mobile）**。

**Web** 可以算作两个形态：既有面向公众的 `app.t3.codes`，也有通过 `t3` 命令本地托管的 Web 应用。在合理范围内，所有新功能都需要同时支持这两种形态。

**桌面端**是大多数用户最先安装的主要客户端。它是一个完整的 Electron 应用，同时内置了服务器运行器。桌面端应用也可以作为宿主服务器，允许来自 `app.t3.codes` 或移动端的远程连接。

**移动端**是面向 iOS 和 Android 的 React Native 应用，已在 App Store 和 Google Play 上架。移动端应用可连接到任意 MX Code 服务器，实现远程控制工作流。

## 来自 Theo 的寄语

我喜欢有野心的想法、简单的系统，以及“显而易见”的软件。不要仅仅因为复杂性已经存在就保留它。不要因为某种机制看起来架构上很酷就引入它。理解真正的约束条件，然后争取用最小的模型让正确的行为变得自然而然、毫不意外。

践行“三思而后行（measure twice, cut once）”和“YAGNI（你不会需要它）”。抵制需求蔓延（scope creep）。努力以极简且务实的方式尊重开发者的真实意图。

本文档其余部分旨在帮助你熟悉代码库并高效进行修改。请把这些说明更多地看作“良好默认约定”，而非“死板教条”。开发者的明确偏好应能覆盖这里的任何规则。

特别注意：大多数对 MX Code 的贡献都会来自 MX Code 本身（且经常是远程控制的）。这意味着你在访问数据、终止开发服务器以及其他可能损坏贡献者正在使用的 MX Code 实例的操作时，必须格外小心。

## 术语表

- **你（you）** = 正在阅读本文件的代理。**我们（we / us / maintainers）** = Theo、Julius 以及构建 MX Code 的团队成员。**用户（user）** = 在 MX Code 中驱动编程代理的人。**代理（agent）** = 在 MX Code 内部运行的编程代理。
- 领域术语（environment、project、thread、turn、provider、checkpoint 等）：见 [00_glossary.md](docs/internals/00_glossary.md)。

## 自伤的三条红线

1. **按模式匹配杀进程。** 绝不要使用 `pkill -f`、`pgrep | kill`，或对通过名称、路径、worktree 字符串匹配到的 PID 执行 `kill`。你自己的代理进程命令行参数中就包含当前 worktree 的路径，而且这台机器上同时运行着好几个其他开发服务器。只允许终止你在启动时捕获的 PID，或者在确认 `/proc/<pid>/cwd` 属于你的 worktree 后，终止通过 `ss -H -ltnp` 查到的对应端口所属进程。
2. **写入线上安装目录。** `~/.t3/userdata` 是开发者真实的 MX Code 数据库，在你工作期间可能正在被使用。读取或从中复制是可以的，但绝不要针对它启动服务器、绝不要以读写模式打开它、也绝不要清理它。
3. **硬编码源站（origin）。** 开发环境下绝不要设置 `VITE_HTTP_URL` 或 `VITE_WS_URL`。开发环境采用单源模式，由 Vite 代理 `/api`、`/ws`、`/oauth` 和 `/.well-known`。设置这些变量会把 localhost 打包进构建产物，并静默破坏所有远程浏览器访问。

## 覆盖所有端与入口

本仓库中最常见的缺陷是：改动在你测试的那条路径上有效，但在其他地方全漏了。在宣布前端工作完成之前，请逐项检查以下清单，并说明哪些条目适用：

- **入口点（Entry points）。** 聊天视图、设置（Settings）、命令面板和快捷键。只修一个入口不算修完功能。
- **客户端（Clients）。** Web、桌面端（Electron shell/IPC）和移动端（React Native）。共享逻辑位于 `packages/client-runtime`。
- **提供商（Providers）。** 每个提供商适配器都需要明确处理决策，哪怕决策是“此处不支持”。
- **代理能力（Agents）。** 用户触发的功能应封装为可被 MCP 工具和定时任务调用的服务方法，而不是内联在事件处理器中的代码。
- **契约（Contracts）。** 通信协议变更放在 `packages/contracts`，以便服务端、Web、移动端和桌面端同步遵循。
- **反向状态（Reverse states）。** 每个进入路径都需要对应的退出路径和查看状态的方式（如暂停提醒/取消暂停、关闭/重新打开）。单行道就是 Bug。
- **连接模式（Connection modes）。** 本地、远程/中继（relay）和隧道（tunnel）；多设备与多环境。
- **多语言（Languages）。** 翻译 `apps/{web,mobile}/src/i18n/translations`（使用 `vp run i18n:generate` / `vp run i18n:check`）和 `apps/marketing/src/i18n` 中的用户可见文案。详见 [14_i18n.md](docs/internals/14_i18n.md)。
- **文档（Docs）。** 检查改动是否使现有指南不再准确。遵循[文档](#文档)规范。

## 开发服务器与测试数据

环境搭建、端口、数据填充（`vp run migrate-dev-db`）以及[可复用的开发认证](docs/operations/00_development.md#reusable-dev-credential)，请参见 [00_development.md](docs/operations/00_development.md)。针对代理的专项规则：

- **Worktree 初始化：** 如果 `.t3/setup-running` 中记录了仍在运行的 PID，请等待其完成；不要并发运行 `vp i`。如果不存在 `.t3/setup-*` 标记文件，请自行运行 `vp i`。
- **进程生命周期：** 从你自己的 shell 中启动开发服务器、Metro 和构建任务，使其随你的会话一同退出——除非明确要求，否则绝不要使用 `systemd-run`、`nohup`、`setsid` 或 `tmux` 将其分离到后台。停止后台任务时使用你所在工具链自身的停止机制（`vp` 不会向子进程 Vite/服务器转发 SIGTERM）。
- **分享连接（`vp run dev --share`）：** 等待输出 `pairingUrl:` 后将完整 URL 交给用户。绝不要手动配置 `tailscale serve`、不要自己打开该 URL，也不要消耗用户的一次性配对链接。如有需要，可通过 `node apps/server/src/bin.ts pair` 生成新的配对链接。
- **测试数据：** 务必复制（绝不要软链接）并刷新 `statev2.sqlite`，而不是 `state.sqlite`。仅在待测流程需要时再带入 `secrets` / `settings.json`。
- **额外检出目录：** 使用 `git worktree add` 时应放在当前 worktree 旁边，不要放在 `/tmp`，用完后及时移除。

## 验证

- 推送前运行 `vp run check:changed`。除非明确要求，否则**不要运行全仓库范围的检查**（`vp check`、`vp run -r test`、`vp run -r typecheck`）——完整测试套件由 CI 负责。
- 迭代开发时使用 `vp test run <files>`（大文件可加 `-t "<name>"`）和 `vp run typecheck`（`effect-tsgo tsrs --noEmit`）。运行 `node -e` 代码片段时请在所属包目录下执行（`effect` 无法从仓库根目录解析）。
- 遵循 [15_testing.md](docs/internals/15_testing.md) 中关于测试内容、Bug 修复证明、排空异步任务（禁止 sleep/轮询）、Web 浏览器测试（`await using screen = await render(...)`）以及真实应用[场景测试](docs/internals/15_testing.md#scenarios)（`vp run scenarios:prove`）的规范。
- 对用户可见的前端改动，在真实客户端中走一遍集成验证：Web 端使用 `test-t3-app`，移动端使用 `test-t3-mobile`（仅限主代理执行；子代理不启动开发服务器）。检查渲染结果，并以使用该功能的真实用户视角完整走一遍流程——检查布局、视觉层级和交互体验——打磨到自己满意后再交付。除非改动依赖真实提供商（此时选择其最便宜的模型，如 Haiku 或 Luna），否则请使用免费的 `Replay (dev)` 提供商。在移动端上，启动 Metro 前请先运行 `vp run mobile:install <ios|android> [device-id]`，而不是从头重新构建。

## 评估（Evals）

`evals/` 用于检验真实模型在面对 MX Code 面向模型的文本时的表现，包括代理指令、MCP 工具描述与 schema，以及生成的标题。修改此类文本前，请阅读 [evals/README.md](evals/README.md) 并运行其中指定的评估。修复模型行为 Bug 时，请添加一个在修复前会失败的测试用例。

## Pull Requests

- 除非开发者明确要求，否则绝不要创建 PR。
- `origin` 不一定是 GitHub。在执行第一条代码托管平台命令前，先运行 `git remote get-url origin` 确认，并使用对应平台的 CLI 和 skill。参见[代码托管镜像](docs/operations/00_development.md#forge-mirror-optional)。
- 使用约定式提交（Conventional Commits）标题，语言通俗易懂：`fix(web): new threads no longer spike CPU`。
- 正文：用一两句话说明问题，再说明你是如何修复的。末尾注明完成工作的模型和工具链（harness）。
- UI 改动需要附上修改前/后的对比截图；涉及动效或时序的改动需要附上短视频。将 PR 证明材料直接上传到 GitHub——绝不要把仅用于 PR 展示的截图或资源提交到仓库。
- 一个请求对应一个 PR。仅在被要求时才拆分。
- 看护 PR（babysitting）时：调用 `watch_pull_request` 并结束当前轮次。不要轮询或 sleep。对照源码核实机器人指出的每条问题，修复真实问题，对误报给出书面理由并忽略。没有新动态时保持安静；当最新提交上的所有机器人检查均通过（绿灯）时停止。

## 文档

大多数代码改动都不需要修改内部文档。代理能够直接阅读代码。

- `docs/internals/` 用于记录架构决策及其原因、跨组件的约束，以及仅从源码难以发现的实现陷阱。新增段落前，先问自己：如果没有这段话，维护者会搞错什么？如果阅读相关代码就能回答这个问题，就不要写。
- 不要为每个功能写文档，不要枚举字段、方法、常量、超时时间或迁移版本号，不要流水账式地复述控制流，不要维护文件目录索引，也不要追加 PR 摘要。任何可能过时的内容最终都会过时；类型、测试和代码本身已经记录了实现细节。术语表用于定义共享词汇，而不是功能索引。
- 代码本身无法体现的局部原因，应写在附近简短的代码注释中。当原因跨越多个边界或需要代码难以承载的背景上下文时，再使用内部文档。请链接到相关源码，而不是复制代码。
- 当已记录的决策或约束发生变化时，重写或删除受影响的文本，不要在后面追加一段对新行为的说明。新建内部文档页面必须有明确且持久存在的理由。
- `docs/user/` 用于以已发布产品的口吻帮助用户完成任务，不包含实现细节或贡献者工具说明。重点写清楚功能的作用、如何开始以及任何反直觉的地方——不要描述按钮、布局或 UI 微调。
- `docs/operations/` 存放维护者的环境搭建、发布和调试运行手册（runbook）。面向最终用户的服务器说明请留在 `docs/user/`。

## 计划与工作产物

- 不要提交实现计划、调研笔记或代理临时文件（将临时材料保存在 worktree 之外）。
- 维护者的活跃工作追踪在对应的 GitHub Issue 或 Project 条目中；外部提案请放在 Ideas 讨论区。已合并的 PR 本身就是实现记录。

## 代码目录结构

- `apps/server` - WebSocket、事件溯源编排（`Orchestrator` → `EventSink` → `EffectWorker`）、提供商（providers）、检查点（checkpointing）。阅读 [02_effect-services.md](docs/internals/02_effect-services.md) 和 `.repos/effect/LLMS.md`。
- `apps/web` - React/Vite UI。`apps/desktop` 对其进行包装；`apps/mobile` 是 React Native 应用；`apps/marketing` 是官网。
- `packages/contracts` - Effect/Schema 通信契约以及少量派生辅助函数。不包含繁重的运行时逻辑。
- `packages/shared` - 共享运行时工具，采用子路径导出（subpath exports），不使用 barrel 文件。
- `packages/client-runtime` - Web 和移动端共享的客户端连接与领域状态。
- `.repos/` - 引入的只读参考仓库。绝不要编辑或从中导入（`vpr sync:repos` 用于更新它们；如果处于稀疏检出状态，可通过 `git show origin/main:.repos/<path>` 读取）。

### 按领域划分的内部文档

在修改某个领域的代码前，请先阅读对应的文档；代码审查会严格检查这一点。

| 领域                               | 必读文档                                                                                                                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 架构与编排                         | [00_glossary.md](docs/internals/00_glossary.md), [01_architecture.md](docs/internals/01_architecture.md)                                                                                          |
| 服务端 Effect 服务与错误           | [02_effect-services.md](docs/internals/02_effect-services.md)                                                                                                                                     |
| 提供商与 ACP                       | [03_providers.md](docs/internals/03_providers.md)                                                                                                                                                 |
| 认证、MCP、访客链接、资产与安全    | [04_environment-auth.md](docs/internals/04_environment-auth.md)                                                                                                                                   |
| 远程路由、对等链接与预览           | [05_remote.md](docs/internals/05_remote.md)                                                                                                                                                       |
| T3 Connect 与中继                  | [06_t3-connect.md](docs/internals/06_t3-connect.md)                                                                                                                                               |
| 服务端更新与崩溃恢复               | [07_server-updates.md](docs/internals/07_server-updates.md)                                                                                                                                       |
| 遥测与数据分析                     | [08_product-analytics.md](docs/internals/08_product-analytics.md)                                                                                                                                 |
| 客户端连接与同步运行时             | [09_connection-runtime.md](docs/internals/09_connection-runtime.md)                                                                                                                               |
| Web UI 原语、样式与 React Compiler | [10_web-ui.md](docs/internals/10_web-ui.md)                                                                                                                                                       |
| 移动端布局、导航与开发生命周期     | [11_mobile-layout.md](docs/internals/11_mobile-layout.md), [12_mobile-navigation.md](docs/internals/12_mobile-navigation.md), [13_mobile-development.md](docs/internals/13_mobile-development.md) |
| 翻译与 UI 文案                     | [14_i18n.md](docs/internals/14_i18n.md)                                                                                                                                                           |
| 编写与审查测试                     | [15_testing.md](docs/internals/15_testing.md)                                                                                                                                                     |
| 通信带宽预算、服务端指标与性能     | [16_performance-regressions.md](docs/internals/16_performance-regressions.md)                                                                                                                     |
| 仓库与包脚本                       | [17_scripts.md](docs/internals/17_scripts.md)                                                                                                                                                     |

## 工程品味（Taste）

- 复杂性属于适配器边界。编排保持纯粹，UI 保持愚钝（dumb）。
- 客户端变更操作使用 `createEnvironmentRpcCommand`，在 `CLIENT_GUARDED_RPC_SCOPES` 中声明受保护的方法，并使用 `permissionAtom` 控制 UI 门禁（服务端始终是权威来源）。原始 RPC 客户端保留在 `rpc/` 内。
- 服务端功能是采用 `Effect.fn("Service.operation")` 并搭配薄传输层处理器的 Effect 服务；参见 [02_effect-services.md](docs/internals/02_effect-services.md)。
- `apps/web/src/components/ui` 导出的组件拥有自己的外观（`shadcn/no-restyle` 强制执行此规则）；参见 [10_web-ui.md](docs/internals/10_web-ui.md)。
- 优先使用类型推断而非显式类型注解。`any` 是公敌。
- 默认不写注释。仅在代码本身无法表达的约束、外部怪癖或不变量处写注释（最多 1–4 行；`mxcode/no-low-value-comments` 强制执行此规则）。
- React `useEffect` 仅用于与外部系统同步。在渲染阶段派生状态，在事件处理器中执行动作；任何保留下来的 effect 都必须通过 `// oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- <原因>` 说明理由。
- 禁止持续重绘的动画；它们会在高刷新率屏幕上打满 GPU。
- 安全很重要，但不要过度关注开发模式或仅限维护者的功能。
- 如果这里的某条规则与你眼前的任务相冲突，请大声说出来，并在打破规则前获得人类确认。
