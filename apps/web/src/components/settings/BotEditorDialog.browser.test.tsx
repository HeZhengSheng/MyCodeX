import "~/index.css";

import { BotId, EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const upsertBotSpy = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: { updatedCount: 1 } })),
);

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original()),
  useAtomValue: () => null,
}));

vi.mock("../../hooks/useSettings", async (original) => ({
  ...(await original()),
  useEnvironmentSettings: () => ({}),
}));

vi.mock("../../state/environments", async (original) => ({
  ...(await original()),
  useEnvironmentProviders: () => new Map(),
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => upsertBotSpy,
}));

import { BotBulkModelsDialog } from "./BotBulkModelsDialog";
import { BotEditorDialog } from "./BotEditorDialog";

async function createSampleImageFile(
  width: number,
  height: number,
  name = "avatar.png",
  type = "image/png",
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0f766e";
  ctx.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result!), type),
  );
  return new File([blob], name, { type });
}

describe("BotBulkModelsDialog", () => {
  it("only sends selected bots and explicitly changed fields", async () => {
    upsertBotSpy.mockClear();
    const environmentId = EnvironmentId.make("env-test");
    const bots = ["Alpha", "Beta"].map((name) => ({
      id: BotId.make(name),
      name,
      avatarColor: "blue",
      soul: "",
      primaryModel: "old",
      fallbackModel: "backup",
      reflectionModel: "review",
      paused: name === "Beta",
      workspaceDir: "/test",
      knowledgeFiles: [],
      triggers: [],
      memories: [],
      messages: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    const onClose = vi.fn();
    await using _screen = await render(
      <BotBulkModelsDialog environmentId={environmentId} bots={bots} onClose={onClose} />,
    );
    await expect.element(page.getByRole("heading", { name: "批量配置模型" })).toBeVisible();
    await expect
      .element(page.getByText("主模型 old · 备用 backup · 反思 review").first())
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "应用到 2 个 Bot" })).toBeDisabled();
    await page.getByRole("checkbox", { name: /Beta/ }).click();
    const fallbackModel = page.getByRole("combobox", { name: "撞限额备用模型" });
    await expect.element(fallbackModel.getByRole("option", { name: "清空" })).toBeInTheDocument();
    await fallbackModel.selectOptions("clear");
    await page.getByRole("button", { name: "应用到 1 个 Bot" }).click();
    expect(upsertBotSpy).toHaveBeenCalledWith({
      environmentId,
      input: { botIds: [BotId.make("Alpha")], fallbackModel: null },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("BotEditorDialog", () => {
  it("shows selected avatar ring styling and switches between presets", async () => {
    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={() => {}} />,
    );

    const initialsButton = page.getByRole("button", { name: "Name initial" });
    const mascotButton = page.getByRole("button", { name: "Mascot E1" });

    await expect.element(initialsButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(initialsButton).toHaveClass("ring-primary");
    await expect.element(mascotButton).toHaveAttribute("aria-pressed", "false");

    await mascotButton.click();

    await expect.element(mascotButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(mascotButton).toHaveClass("ring-primary");
    await expect.element(initialsButton).toHaveAttribute("aria-pressed", "false");
  });

  it("validates unsupported formats and oversized files before opening the cropper", async () => {
    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={() => {}} />,
    );

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const invalidFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    await userEvent.upload(fileInput, invalidFile);

    await expect.element(page.getByText("仅支持 PNG、JPG、WebP 或 GIF 格式的图片。")).toBeVisible();

    const oversizedFile = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.png", {
      type: "image/png",
    });
    await userEvent.upload(fileInput, oversizedFile);

    await expect.element(page.getByText("图片大小不能超过 5 MB。")).toBeVisible();
  });

  it("crops an uploaded image, inserts it after initials, supports delete, and submits it", async () => {
    upsertBotSpy.mockClear();
    const onClose = vi.fn();

    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={onClose} />,
    );

    await userEvent.fill(page.getByLabelText("Bot 名称"), "Alice");
    await userEvent.fill(page.getByPlaceholder("输入模型名（如 claude-sonnet）"), "gpt-5.4");

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const imageFile = await createSampleImageFile(120, 80);
    await userEvent.upload(fileInput, imageFile);

    await expect.element(page.getByRole("heading", { name: "裁剪头像" })).toBeVisible();
    const confirmCropButton = page.getByRole("button", { name: "确定" });
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();

    await expect.element(page.getByRole("heading", { name: "裁剪头像" })).not.toBeInTheDocument();

    const customAvatarButton = page.getByRole("button", { name: "自定义头像" });
    await expect.element(customAvatarButton).toHaveAttribute("aria-pressed", "true");
    const customImg = customAvatarButton.element().querySelector("img");
    expect(customImg?.getAttribute("src")).toMatch(/^data:image\/(?:webp|png);base64,/);

    // Verify order: initials -> custom avatar -> mascots
    const avatarButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>("fieldset button[aria-pressed]"),
    );
    expect(avatarButtons[0]?.getAttribute("aria-label")).toBe("Name initial");
    expect(avatarButtons[1]?.getAttribute("aria-label")).toBe("自定义头像");

    // Hover custom avatar to reveal actions, then delete -> falls back to initials
    await customAvatarButton.hover();
    const deleteButton = page.getByRole("button", { name: "删除自定义头像" });
    await expect.element(deleteButton).toBeVisible();
    await deleteButton.click();
    await expect.element(customAvatarButton).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Name initial" }))
      .toHaveAttribute("aria-pressed", "true");

    // Upload again, switch to a mascot, hover and delete custom avatar -> mascot stays selected
    const replacementFile = await createSampleImageFile(80, 80, "second.png");
    await userEvent.upload(fileInput, replacementFile);
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();
    await expect.element(customAvatarButton).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Mascot E1" }).click();
    await customAvatarButton.hover();
    await page.getByRole("button", { name: "删除自定义头像" }).click();
    await expect
      .element(page.getByRole("button", { name: "Mascot E1" }))
      .toHaveAttribute("aria-pressed", "true");

    // Upload one last time and save
    const finalFile = await createSampleImageFile(100, 100, "final.png");
    await userEvent.upload(fileInput, finalFile);
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();

    await page.getByRole("button", { name: "创建 Bot" }).click();
    expect(upsertBotSpy).toHaveBeenCalledTimes(1);
    expect(upsertBotSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          name: "Alice",
          avatar: expect.stringMatching(/^data:image\/(?:webp|png);base64,/),
        }),
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
