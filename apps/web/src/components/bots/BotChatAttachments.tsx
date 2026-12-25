import type {
  ChatAttachment,
  ChatFileAttachment as ContractChatFileAttachment,
  EnvironmentId,
} from "@t3tools/contracts";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { T, useGT, useMessages } from "gt-react";
import { DownloadIcon, ImageIcon, XIcon } from "lucide-react";

import { useAssetUrls } from "../../assets/assetUrls";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { useAttachmentUploadProgress } from "../../hooks/useAttachmentUploadProgress";
import { retryAttachmentUpload, useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import {
  attachmentUploadFailureText,
  type AttachmentUploadState,
} from "../../lib/attachmentUploadState";
import { formatBytes } from "../../lib/formatBytes";
import { isHeicImageFile } from "../../lib/imageCompression";
import { cn } from "../../lib/utils";
import { selectMessageImageResources } from "../../session-logic";
import {
  type ChatImageAttachment,
  isFileAttachment,
  isImageAttachment,
  isVideoAttachment,
} from "../../types";
import { ComposerImageThumbnail } from "../chat/ComposerImageThumbnail";
import {
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "../chat/ExpandedImagePreview";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface BotPreparingImage {
  readonly id: string;
  readonly name: string;
  readonly file: File;
}

export interface BotFilePreviewTarget {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly file?: File | null;
  readonly attachmentId?: string;
  readonly localId?: string;
}

function BotAttachmentUploadProgress({
  id,
  upload,
  fallback,
}: {
  readonly id: string;
  readonly upload: AttachmentUploadState | undefined;
  readonly fallback?: string;
}) {
  return useAttachmentUploadProgress(id, upload) ?? fallback ?? null;
}

export function formatBotAttachmentPreviewText(
  attachments: ReadonlyArray<ChatAttachment> | undefined,
  gt: ReturnType<typeof useGT>,
): string | undefined {
  if (!attachments?.length) return undefined;
  const first = attachments[0]!;
  if (attachments.length === 1) {
    return first.type === "image"
      ? gt("[图片] {name}", { name: first.name })
      : gt("[文件] {name}", { name: first.name });
  }
  const allImages = attachments.every((item) => item.type === "image");
  return allImages
    ? gt("[{count} 张图片]", { count: attachments.length })
    : gt("[{count} 个附件] {name}", { count: attachments.length, name: first.name });
}

export function BotComposerAttachmentStrip({
  images,
  preparingImages,
  files,
  existingAttachments = [],
  environmentId,
  resolvedTheme,
  disabled,
  onExpandImage,
  onPreviewFile,
  onRemoveImage,
  onRemoveFile,
  onRemoveExistingAttachment,
}: {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly preparingImages: ReadonlyArray<BotPreparingImage>;
  readonly files: ReadonlyArray<ComposerFileAttachment>;
  readonly existingAttachments?: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly resolvedTheme: "light" | "dark";
  readonly disabled: boolean;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onPreviewFile: (target: BotFilePreviewTarget) => void;
  readonly onRemoveImage: (imageId: string) => void;
  readonly onRemoveFile: (fileId: string) => void;
  readonly onRemoveExistingAttachment?: (attachmentId: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const existingImages = existingAttachments.filter(isImageAttachment);
  const existingFiles = existingAttachments.filter(isFileAttachment);
  const existingImageResources = selectMessageImageResources(existingImages);
  const existingPreviewUrls = useAssetUrls(environmentId, existingImageResources);
  const existingPreviewById = new Map(
    existingImageResources.flatMap((resource, index) => {
      const url = existingPreviewUrls[index];
      return url ? [[resource.attachmentId, url] as const] : [];
    }),
  );

  if (
    images.length === 0 &&
    preparingImages.length === 0 &&
    files.length === 0 &&
    existingImages.length === 0 &&
    existingFiles.length === 0
  ) {
    return null;
  }

  const resolvedExistingImages: ChatImageAttachment[] = existingImages.map((attachment) => {
    const previewUrl = existingPreviewById.get(attachment.id);
    return previewUrl ? { ...attachment, previewUrl } : attachment;
  });

  return (
    <div className="mb-3 flex flex-col gap-2">
      {resolvedExistingImages.length > 0 || images.length > 0 || preparingImages.length > 0 ? (
        <div className="flex max-w-full flex-wrap gap-2">
          {resolvedExistingImages.map((image) => (
            <div
              key={image.id}
              className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-border/80 bg-background"
            >
              {image.previewUrl ? (
                <button
                  type="button"
                  className="h-full w-full cursor-zoom-in"
                  aria-label={gt("预览 {name}", { name: image.name })}
                  onClick={() => {
                    const preview = buildExpandedImagePreview(resolvedExistingImages, image.id);
                    if (preview) onExpandImage(preview);
                  }}
                >
                  <AttachmentImage
                    src={image.previewUrl}
                    alt={image.name}
                    name={image.name}
                    mimeType={image.mimeType}
                    className="h-full w-full object-cover"
                  />
                </button>
              ) : (
                <span className="flex size-full items-center justify-center text-muted-foreground">
                  <ImageIcon aria-hidden="true" className="size-4" />
                </span>
              )}
              {onRemoveExistingAttachment ? (
                <Button
                  variant="media-close"
                  size="icon-xs"
                  className="absolute top-1 right-1"
                  disabled={disabled}
                  aria-label={gt("移除 {name}", { name: image.name })}
                  onClick={() => onRemoveExistingAttachment(image.id)}
                >
                  <XIcon />
                </Button>
              ) : null}
            </div>
          ))}
          {[
            ...images.map((image) => ({ image, ready: image })),
            ...preparingImages.map((image) => ({ image, ready: null })),
          ].map(({ image, ready }) => {
            const upload = ready ? uploadsByImageId[image.id] : undefined;
            return (
              <div
                key={image.id}
                className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-border/80 bg-background"
              >
                <button
                  type="button"
                  className={cn("h-full w-full", ready && "cursor-zoom-in")}
                  aria-label={gt("预览 {name}", { name: image.name })}
                  disabled={!ready}
                  onClick={() => {
                    const preview = buildExpandedImagePreview(images, image.id);
                    if (preview) onExpandImage(preview);
                  }}
                >
                  <ComposerImageThumbnail
                    file={image.file}
                    alt={image.name}
                    className="h-full w-full object-cover"
                    fallback={
                      ready && isHeicImageFile({ name: ready.name, type: ready.mimeType }) ? (
                        <AttachmentImage
                          name={ready.name}
                          mimeType={ready.mimeType}
                          src={ready.previewUrl}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center text-muted-foreground">
                          <ImageIcon aria-hidden="true" className="size-4" />
                        </span>
                      )
                    }
                  />
                </button>
                {(!ready || upload?.status === "uploading") && (
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                    {upload?.status === "uploading" ? (
                      <BotAttachmentUploadProgress id={image.id} upload={upload} />
                    ) : (
                      gt("处理中")
                    )}
                  </span>
                )}
                {ready && upload?.status === "failed" && (
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="overlay"
                        size="icon-xs"
                        className="absolute bottom-1 left-1"
                        disabled={disabled}
                        aria-label={gt("重试上传 {name}", { name: image.name })}
                        onClick={() =>
                          retryAttachmentUpload({
                            environmentId,
                            image: ready,
                          })
                        }
                      />
                    }
                    label={attachmentUploadFailureText(upload, messages)}
                  >
                    <RefreshIcon />
                  </SharedTooltipTrigger>
                )}
                <Button
                  variant="media-close"
                  size="icon-xs"
                  className="absolute top-1 right-1"
                  aria-label={gt("移除 {name}", { name: image.name })}
                  onClick={() => onRemoveImage(image.id)}
                >
                  <XIcon />
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}

      {existingFiles.length > 0 || files.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {existingFiles.map((file) => (
            <div
              key={file.id}
              className="flex max-w-full min-w-0 items-center gap-2 rounded-lg border border-border/80 bg-background/80 px-2.5 py-1.5 text-xs text-foreground"
            >
              <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
              <button
                type="button"
                className="max-w-44 min-w-0 truncate text-left font-medium hover:underline"
                onClick={() =>
                  onPreviewFile({
                    name: file.name,
                    mimeType: file.mimeType,
                    sizeBytes: file.sizeBytes,
                    attachmentId: file.id,
                  })
                }
              >
                {file.name}
              </button>
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {formatAttachmentSize(file.sizeBytes, messages)}
              </span>
              {onRemoveExistingAttachment ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={disabled}
                  aria-label={gt("移除 {name}", { name: file.name })}
                  onClick={() => onRemoveExistingAttachment(file.id)}
                >
                  <XIcon />
                </Button>
              ) : null}
            </div>
          ))}
          {files.map((file) => {
            const upload = uploadsByImageId[file.id];
            return (
              <div
                key={file.id}
                className="flex max-w-full min-w-0 items-center gap-2 rounded-lg border border-border/80 bg-background/80 px-2.5 py-1.5 text-xs text-foreground"
              >
                <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
                <button
                  type="button"
                  className="max-w-44 min-w-0 truncate text-left font-medium hover:underline"
                  onClick={() =>
                    onPreviewFile({
                      name: file.name,
                      mimeType: file.mimeType,
                      sizeBytes: file.sizeBytes,
                      file: file.file,
                      localId: file.id,
                      ...(upload?.status === "ready" ? { attachmentId: upload.attachmentId } : {}),
                    })
                  }
                >
                  {file.name}
                </button>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {upload?.status === "uploading" ? (
                    <BotAttachmentUploadProgress
                      id={file.id}
                      upload={upload}
                      fallback={formatAttachmentSize(file.sizeBytes, messages)}
                    />
                  ) : (
                    formatAttachmentSize(file.sizeBytes, messages)
                  )}
                </span>
                {upload?.status === "failed" ? (
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={disabled}
                        aria-label={gt("重试上传 {name}", { name: file.name })}
                        onClick={() =>
                          retryAttachmentUpload({
                            environmentId,
                            image: file,
                          })
                        }
                      />
                    }
                    label={attachmentUploadFailureText(upload, messages)}
                  >
                    <RefreshIcon />
                  </SharedTooltipTrigger>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt("移除 {name}", { name: file.name })}
                  onClick={() => onRemoveFile(file.id)}
                >
                  <XIcon />
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function BotMessageAttachments({
  attachments,
  environmentId,
  resolvedTheme,
  alignEnd,
  onExpandImage,
  onPreviewFile,
  onDownloadFile,
}: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly resolvedTheme: "light" | "dark";
  readonly alignEnd?: boolean;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onPreviewFile: (target: BotFilePreviewTarget) => void;
  readonly onDownloadFile: (attachment: ContractChatFileAttachment) => void;
}) {
  const gt = useGT();
  const resources = selectMessageImageResources(attachments);
  const previewUrls = useAssetUrls(environmentId, resources);
  const previewUrlById = new Map(
    resources.flatMap((resource, index) => {
      const url = previewUrls[index];
      return url ? [[resource.attachmentId, url] as const] : [];
    }),
  );

  const images: ChatImageAttachment[] = attachments.filter(isImageAttachment).map((attachment) => {
    const previewUrl = previewUrlById.get(attachment.id);
    return previewUrl ? { ...attachment, previewUrl } : attachment;
  });
  const files = attachments.filter(isFileAttachment);

  if (images.length === 0 && files.length === 0) return null;

  return (
    <div className={cn("flex max-w-[85%] flex-col gap-2", alignEnd ? "items-end" : "items-start")}>
      {images.length > 0 ? (
        <div
          className={cn(
            "flex max-w-full flex-wrap gap-2",
            alignEnd ? "justify-end" : "justify-start",
          )}
        >
          {images.map((image) => (
            <div
              key={image.id}
              className="size-22 shrink-0 overflow-clip rounded-xl border border-border/70 bg-muted/40"
            >
              {image.previewUrl ? (
                <button
                  type="button"
                  className="block size-full cursor-zoom-in text-left"
                  aria-label={gt("查看大图 {name}", { name: image.name })}
                  onClick={() => {
                    const preview = buildExpandedImagePreview(images, image.id);
                    if (preview) onExpandImage(preview);
                  }}
                >
                  <AttachmentImage
                    src={image.previewUrl}
                    alt={image.name}
                    name={image.name}
                    mimeType={image.mimeType}
                    className="block size-full object-cover"
                  />
                </button>
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-1 p-2 text-center text-2xs text-muted-foreground">
                  <ImageIcon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="max-w-full truncate">{image.name}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {files.length > 0 ? (
        <div className={cn("flex flex-wrap gap-2", alignEnd ? "justify-end" : "justify-start")}>
          {files.map((file) => {
            const extension =
              /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase() ?? gt("文件");
            return (
              <div
                key={file.id}
                className="flex w-64 max-w-full items-center gap-1 rounded-2xl border border-border/70 bg-card px-2 py-2 text-foreground"
              >
                <button
                  type="button"
                  aria-label={gt("预览 {name}", { name: file.name })}
                  onClick={() => {
                    if (isVideoAttachment(file)) {
                      const videoPreview = buildAttachmentVideoPreview(environmentId, file);
                      if (videoPreview) {
                        onExpandImage(videoPreview);
                        return;
                      }
                    }
                    onPreviewFile({
                      name: file.name,
                      mimeType: file.mimeType,
                      sizeBytes: file.sizeBytes,
                      attachmentId: file.id,
                    });
                  }}
                  className="group/file flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/60">
                    <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium group-hover/file:underline">
                      {file.name}
                    </span>
                    <span className="block text-2xs text-muted-foreground tabular-nums">
                      {extension} · {formatBytes(file.sizeBytes)}
                    </span>
                  </span>
                </button>
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt("下载 {name}", { name: file.name })}
                      onClick={() => onDownloadFile(file)}
                    />
                  }
                  label={<T>下载文件</T>}
                >
                  <DownloadIcon />
                </SharedTooltipTrigger>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function BotFilePreviewDialog({
  target,
  environmentId,
  onRemove,
  onClose,
}: {
  readonly target: BotFilePreviewTarget;
  readonly environmentId: EnvironmentId;
  readonly onRemove?: ((localId: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{target.name}</DialogTitle>
        <AttachmentFilePreview
          key={target.attachmentId ?? target.localId ?? target.name}
          name={target.name}
          mimeType={target.mimeType}
          sizeBytes={target.sizeBytes}
          file={target.file ?? null}
          origin={target.localId ? gt("待发送") : gt("会话附件")}
          {...(target.attachmentId
            ? {
                asset: {
                  environmentId,
                  attachmentId: target.attachmentId,
                },
              }
            : {})}
          {...(target.localId && onRemove
            ? {
                onRemove: () => {
                  onRemove(target.localId!);
                  onClose();
                },
              }
            : {})}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}
