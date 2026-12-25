import {
  BotId,
  BotMemoryId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type BotDispatchRequest,
  type BotRecord,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const mockProviders = vi.hoisted(() => vi.fn<() => ReadonlyArray<ServerProvider>>(() => []));

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    useEnvironmentProviders: () => new Map([[EnvironmentId.make("env-test"), mockProviders()]]),
  };
});

vi.mock("../../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useSettings")>();
  return {
    ...actual,
    useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
  };
});

import { BotDetailsDrawer } from "./BotDetailsDrawer";

function createTestBot(): BotRecord {
  const createdAt = IsoDateTime.make("2026-12-08T09:00:00.000Z");
  return {
    id: BotId.make("bot_alam"),
    name: "Alam",
    roleTitle: "数据治理",
    avatarColor: "#3b82f6",
    soul: "负责数据治理与质量核查。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "C:/Users/hank/.t3/bots/bot_alam",
    knowledgeFiles: ["指标口径定义.md"],
    triggers: [
      {
        id: "manual",
        label: "手动 / @提及触发",
        kind: "manual",
        enabled: true,
      },
    ],
    memories: [
      {
        id: BotMemoryId.make("mem_seed"),
        text: "Bot 已创建，定时任务关闭",
        source: "系统冷启动写入",
        createdAt,
        undoable: false,
      },
      {
        id: BotMemoryId.make("mem_1"),
        text: "优先核查 SAP 与 DMS 物料编码映射。",
        source: "对话沉淀",
        createdAt,
        undoable: true,
      },
    ],
    messages: [],
    createdAt,
    updatedAt: createdAt,
  };
}

function createTestDispatches(botId: BotId): BotDispatchRequest[] {
  return [
    {
      id: "disp_1",
      source: { kind: "bot", botId, messageId: "msg_1" },
      botId: BotId.make("bot_bob"),
      botName: "Bob",
      mode: "ask",
      summary: "核查 FDL 主数据映射",
      status: "completed",
      depth: 1,
      callChain: [botId, BotId.make("bot_bob")],
      createdAt: IsoDateTime.make("2026-12-08T09:30:00.000Z"),
    },
  ];
}

it("stays hidden when closed and renders drill-down inspector home when opened", async () => {
  const bot = createTestBot();
  const dispatches = createTestDispatches(bot.id);
  const onClose = vi.fn();
  const onAddKnowledge = vi.fn(async () => true);
  const onUndoMemory = vi.fn(async () => {});
  const onUpdateBot = vi.fn(async () => true);

  await using screen = await render(
    <BotDetailsDrawer
      open={false}
      onClose={onClose}
      bot={bot}
      dispatches={dispatches}
      onAddKnowledge={onAddKnowledge}
      onUndoMemory={onUndoMemory}
      onUpdateBot={onUpdateBot}
      animationDurationMs={0}
    />,
  );

  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  await screen.rerender(
    <BotDetailsDrawer
      open
      onClose={onClose}
      bot={bot}
      dispatches={dispatches}
      onAddKnowledge={onAddKnowledge}
      onUndoMemory={onUndoMemory}
      onUpdateBot={onUpdateBot}
      animationDurationMs={0}
    />,
  );

  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByLabelText("Bot 名称")).toHaveValue("Alam");
  await expect.element(page.getByLabelText("角色头衔")).toHaveValue("数据治理");
  await expect
    .element(page.getByLabelText("人设与职责（SOUL.md）"))
    .toHaveValue("负责数据治理与质量核查。");

  await page.getByRole("button", { name: /触发器、工作目录与协作/ }).click();
  await expect.element(page.getByText("@Bob · 核查 FDL 主数据映射")).toBeVisible();
  await page.getByRole("button", { name: "返回概览" }).click();
  await expect.element(page.getByLabelText("Bot 名称")).toBeVisible();

  await page.getByRole("button", { name: "关闭详情" }).click();
  expect(onClose).toHaveBeenCalledTimes(1);
  await page.viewport(1280, 800);

  await screen.rerender(
    <BotDetailsDrawer
      open
      docked
      onClose={onClose}
      bot={bot}
      dispatches={dispatches}
      onAddKnowledge={onAddKnowledge}
      onUndoMemory={onUndoMemory}
      onUpdateBot={onUpdateBot}
      animationDurationMs={0}
    />,
  );
  await expect.element(page.getByRole("complementary", { name: "Bot 配置与详情" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "关闭详情" })).not.toBeInTheDocument();
});

it("drills into knowledge and memory sub-pages, creates docs on demand, and undoes memory", async () => {
  const bot = createTestBot();
  const onAddKnowledge = vi.fn(async () => true);
  const onUndoMemory = vi.fn(async () => {});

  await using _screen = await render(
    <BotDetailsDrawer
      open
      onClose={() => {}}
      bot={bot}
      dispatches={[]}
      onAddKnowledge={onAddKnowledge}
      onUndoMemory={onUndoMemory}
      animationDurationMs={0}
    />,
  );

  await page.getByRole("button", { name: /知识资料库/ }).click();
  await expect.element(page.getByText("指标口径定义.md")).toBeVisible();
  await expect.element(page.getByPlaceholder("文件名（如 口径定义.md）")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "新建" }).click();
  const nameInput = page.getByPlaceholder("文件名（如 口径定义.md）");
  const contentInput = page.getByPlaceholder("粘贴文本内容...");
  await expect.element(nameInput).toBeVisible();

  await nameInput.click();
  await userEvent.type(nameInput.element(), "治理规范.md");
  await contentInput.click();
  await userEvent.type(contentInput.element(), "规范正文");
  await page.getByRole("button", { name: "写入知识库" }).click();

  expect(onAddKnowledge).toHaveBeenCalledWith("治理规范.md", "规范正文");
  await expect.element(nameInput).not.toBeInTheDocument();

  await page.getByRole("button", { name: "返回概览" }).click();
  await page.getByRole("button", { name: /长期记忆/ }).click();
  await expect.element(page.getByText("优先核查 SAP 与 DMS 物料编码映射。")).toBeVisible();
  const undoButton = page.getByRole("button", { name: "撤销" });
  await expect.element(undoButton).toBeVisible();
  expect(undoButton.elements()).toHaveLength(1);
  await undoButton.click();

  expect(onUndoMemory).toHaveBeenCalledWith(BotMemoryId.make("mem_1"));
});

it("opens a growth diff and requests rollback", async () => {
  const bot = createTestBot();
  const memory = bot.memories[1]!;
  const event = {
    id: "growth-test",
    createdAt: bot.createdAt,
    trigger: "manual_edit" as const,
    memoryChanges: 1,
    knowledgeChanges: 0,
    soulChanged: false,
    changes: [
      {
        target: "memory" as const,
        id: memory.id,
        before: memory,
        after: { ...memory, text: "Use leading commas." },
      },
    ],
  };
  const onRead = vi.fn(async () => event);
  const onRevert = vi.fn(async () => true);
  await using _screen = await render(
    <BotDetailsDrawer
      open
      onClose={() => {}}
      bot={{ ...bot, evolutionEvents: [event] }}
      dispatches={[]}
      onAddKnowledge={async () => false}
      onUndoMemory={async () => {}}
      onReadEvolution={onRead}
      onRevertEvolution={onRevert}
      requestedGrowthId={event.id}
      animationDurationMs={0}
    />,
  );

  await expect.element(page.getByText("Use leading commas.")).toBeVisible();
  await page.getByRole("button", { name: "Undo growth change" }).click();
  expect(onRevert).toHaveBeenCalledWith(event.id);
});

it("keeps status phrases collapsed by default, saves manual edits, and triggers regenerate", async () => {
  const bot = createTestBot();
  const onUpdateBot = vi.fn(async () => true);
  const onRegenerateStatusPhrases = vi.fn(async () => ({ ok: true }));

  await using _screen = await render(
    <BotDetailsDrawer
      open
      onClose={() => {}}
      bot={bot}
      dispatches={[]}
      onAddKnowledge={async () => false}
      onUndoMemory={async () => {}}
      onUpdateBot={onUpdateBot}
      onRegenerateStatusPhrases={onRegenerateStatusPhrases}
      animationDurationMs={0}
    />,
  );

  // Collapsed by default: phase inputs are not visible yet.
  await expect.element(page.getByLabelText("思考推演")).not.toBeVisible();
  await page.getByText("工作状态文案").click();

  const thinkingInput = page.getByLabelText("思考推演");
  await expect.element(thinkingInput).toBeVisible();
  await userEvent.clear(thinkingInput.element());
  await userEvent.type(thinkingInput.element(), "核对口径来源…、查验字段一致性…");
  await page.getByRole("button", { name: "保存文案" }).click();

  expect(onUpdateBot).toHaveBeenCalledWith(
    expect.objectContaining({
      statusPhrases: expect.objectContaining({
        thinking: ["核对口径来源…", "查验字段一致性…"],
      }),
    }),
  );

  await page.getByRole("button", { name: "按当前人设重新生成" }).click();
  expect(onRegenerateStatusPhrases).toHaveBeenCalledTimes(1);
});

it("aligns effort and Fast controls for primary model in the details drawer and clears options on switch", async () => {
  const instanceId = ProviderInstanceId.make("codex");
  const envId = EnvironmentId.make("env-test");
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  mockProviders.mockReturnValue([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gpt-5.4",
          name: "GPT-5.4",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "reasoningEffort",
                label: "Reasoning",
                type: "select",
                options: [
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
              {
                id: "serviceTier",
                label: "Service Tier",
                type: "select",
                currentValue: "default",
                options: [
                  { id: "default", label: "Standard" },
                  { id: "fast", label: "Fast" },
                ],
              },
            ],
          },
        },
        {
          slug: "gpt-plain",
          name: "GPT Plain",
          isCustom: false,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
  ]);

  const bot: BotRecord = {
    ...createTestBot(),
    primaryModel: `${instanceId}::gpt-5.4`,
  };
  const onUpdateBot = vi.fn(async () => true);

  await using screen = await render(
    <BotDetailsDrawer
      open
      environmentId={envId}
      onClose={() => {}}
      bot={bot}
      dispatches={[]}
      onAddKnowledge={async () => false}
      onUndoMemory={async () => {}}
      onUpdateBot={onUpdateBot}
      animationDurationMs={0}
    />,
  );

  await page.getByRole("button", { name: /主模型/ }).click();
  const trigger = page.getByRole("button", { name: /GPT-5\.4/ });
  await expect.element(trigger).toBeVisible();
  expect(trigger.element().querySelector("svg.lucide-zap")).toBeNull();

  await userEvent.click(trigger);
  expect(document.querySelector("[data-composer-permissions-trigger]")).toBeNull();
  await userEvent.click(page.getByRole("radio", { name: "High" }));
  expect(onUpdateBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      primaryModel: `${instanceId}::gpt-5.4`,
      primaryModelOptions: expect.arrayContaining([{ id: "reasoningEffort", value: "high" }]),
    }),
  );

  await userEvent.click(page.getByRole("radio", { name: "Fast" }));
  expect(onUpdateBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      primaryModel: `${instanceId}::gpt-5.4`,
      primaryModelOptions: expect.arrayContaining([{ id: "serviceTier", value: "fast" }]),
    }),
  );

  await screen.rerender(
    <BotDetailsDrawer
      open
      environmentId={envId}
      onClose={() => {}}
      bot={{
        ...bot,
        primaryModelOptions: [
          { id: "reasoningEffort", value: "high" },
          { id: "serviceTier", value: "fast" },
        ],
      }}
      dispatches={[]}
      onAddKnowledge={async () => false}
      onUndoMemory={async () => {}}
      onUpdateBot={onUpdateBot}
      animationDurationMs={0}
    />,
  );
  expect(
    page
      .getByRole("button", { name: /GPT-5\.4/ })
      .element()
      .querySelector("svg.lucide-zap"),
  ).not.toBeNull();

  await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
  expect(onUpdateBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      primaryModel: `${instanceId}::gpt-plain`,
      primaryModelOptions: null,
    }),
  );
  mockProviders.mockReturnValue([]);
});
