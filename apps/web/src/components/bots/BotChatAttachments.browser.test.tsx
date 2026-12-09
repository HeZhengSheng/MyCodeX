import { ChatAttachmentId, EnvironmentId, type ChatAttachment } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { render } from "../../../test/render";
import { BotComposerAttachmentStrip, BotMessageAttachments } from "./BotChatAttachments";

it("renders staged images and files in the bot composer strip and supports removing them", async () => {
  const envId = EnvironmentId.make("env-test");
  const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "diagram.png", {
    type: "image/png",
  });
  const csvFile = new File(["a,b\n1,2\n"], "report.csv", { type: "text/csv" });
  const previewUrl = URL.createObjectURL(pngFile);

  const images: ComposerImageAttachment[] = [
    {
      type: "image",
      id: "img-1",
      name: "diagram.png",
      mimeType: "image/png",
      sizeBytes: pngFile.size,
      previewUrl,
      file: pngFile,
    },
  ];
  const files: ComposerFileAttachment[] = [
    {
      type: "file",
      id: "file-1",
      name: "report.csv",
      mimeType: "text/csv",
      sizeBytes: csvFile.size,
      file: csvFile,
    },
  ];

  const onRemoveImage = vi.fn<(id: string) => void>();
  const onRemoveFile = vi.fn<(id: string) => void>();
  const onPreviewFile = vi.fn();

  await using screen = await render(
    <BotComposerAttachmentStrip
      images={images}
      preparingImages={[]}
      files={files}
      environmentId={envId}
      resolvedTheme="light"
      disabled={false}
      onExpandImage={vi.fn()}
      onPreviewFile={onPreviewFile}
      onRemoveImage={onRemoveImage}
      onRemoveFile={onRemoveFile}
    />,
  );

  await expect.element(screen.getByText("report.csv")).toBeVisible();
  await userEvent.click(screen.getByText("report.csv"));
  expect(onPreviewFile).toHaveBeenCalledWith(
    expect.objectContaining({ name: "report.csv", localId: "file-1" }),
  );

  await userEvent.click(screen.getByRole("button", { name: "移除 diagram.png" }));
  expect(onRemoveImage).toHaveBeenCalledWith("img-1");

  await userEvent.click(screen.getByRole("button", { name: "移除 report.csv" }));
  expect(onRemoveFile).toHaveBeenCalledWith("file-1");

  URL.revokeObjectURL(previewUrl);
});

it("renders file attachments on sent bot messages with preview and download actions", async () => {
  const envId = EnvironmentId.make("env-test");
  const attachments: ChatAttachment[] = [
    {
      type: "file",
      id: ChatAttachmentId.make("bot-sess_1-00000000-0000-4000-8000-000000000001-pdf"),
      name: "handbook.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
    },
  ];
  const onPreviewFile = vi.fn();
  const onDownloadFile = vi.fn();

  await using screen = await render(
    <BotMessageAttachments
      attachments={attachments}
      environmentId={envId}
      resolvedTheme="light"
      alignEnd
      onExpandImage={vi.fn()}
      onPreviewFile={onPreviewFile}
      onDownloadFile={onDownloadFile}
    />,
  );

  await expect.element(screen.getByText("handbook.pdf")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "预览 handbook.pdf" }));
  expect(onPreviewFile).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "handbook.pdf",
      attachmentId: "bot-sess_1-00000000-0000-4000-8000-000000000001-pdf",
    }),
  );

  await userEvent.click(screen.getByRole("button", { name: "下载 handbook.pdf" }));
  expect(onDownloadFile).toHaveBeenCalledWith(expect.objectContaining({ name: "handbook.pdf" }));
});
