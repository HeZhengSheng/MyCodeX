import {
  BotId,
  BotMemoryId,
  IsoDateTime,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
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
