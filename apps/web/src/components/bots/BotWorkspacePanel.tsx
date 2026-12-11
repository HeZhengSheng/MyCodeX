import {
  type BotSessionId,
  type BotId,
  type BotMemoryId,
  type BotUpsertMemoryInput,
  type BotSession,
  type ChatFileAttachment,
  type EnvironmentId,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts";
import {
  clampFileAttachmentUploadBytes,
  fileAttachmentTooLargeMessage,
} from "@t3tools/client-runtime/state/attachments";
import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  CheckIcon,
  MessageSquarePlusIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PaperclipIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  SendHorizontalIcon,
  Settings2Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useTheme } from "../../hooks/useTheme";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import {
  inheritComposerImageThumbnail,
  prepareImageForAttachment,
} from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import { assetEnvironment } from "../../state/assets";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import ChatMarkdown from "../ChatMarkdown";
import { resolveFileAttachmentUrl } from "../ChatView.logic";
import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  composerFileAttachmentMimeType,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "../chat/composerAttachmentFiles";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { expandedImageKey, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { BotEditorDialog, formatBotModelDisplay } from "../settings/BotEditorDialog";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";

import { BotAvatar } from "./BotAvatar";
import {
  BotComposerAttachmentStrip,
  BotFilePreviewDialog,
  BotMessageAttachments,
  type BotFilePreviewTarget,
  type BotPreparingImage,
  formatBotAttachmentPreviewText,
} from "./BotChatAttachments";
import { BotDetailsDrawer } from "./BotDetailsDrawer";
import { BotGrowthNotice } from "./BotGrowthPanel";
import { BotDispatchCard, BotDispatchCards } from "./BotDispatchCards";
import {
  botCollaborationLabels,
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
  type BotConversation,
} from "./botConversations";
import { BotPromptEditor } from "./BotPromptEditor";
import { botMentionsAsText, selectedBotMentions, useBotDirectory } from "./botMentions";

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatSessionTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "numeric", day: "numeric" });
}

function focusRenameInput(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus();
  input.select();
}

function extractClipboardFiles(clipboardData: DataTransfer): File[] {
  const fromFiles = Array.from(clipboardData.files ?? []);
  if (fromFiles.length > 0) return fromFiles;
  const files: File[] = [];
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

export function BotWorkspacePanel({
  botId,
  environmentId,
  sessionId,
  collaborationId,
}: {
  readonly botId: BotId;
  readonly environmentId?: EnvironmentId | undefined;
  readonly sessionId?: BotSessionId | undefined;
  readonly collaborationId?: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const localEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironmentId = environmentId ?? localEnvironmentId;
  const activeEnvironment = useEnvironment(primaryEnvironmentId);
  const { bots, dispatches } = useBotDirectory(primaryEnvironmentId);
  const projects = useProjects();
  const canArchive = useAtomValue(
    serverEnvironment.setBotConversationArchived.permissionAtom(primaryEnvironmentId),
  );

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);
  const renameSession = useAtomCommand(serverEnvironment.renameBotSession);
  const deleteSession = useAtomCommand(serverEnvironment.deleteBotSession);
  const setConversationArchived = useAtomCommand(serverEnvironment.setBotConversationArchived);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const saveMemory = useAtomCommand(serverEnvironment.upsertBotMemory);
  const readEvolution = useAtomCommand(serverEnvironment.getBotEvolutionEvent);
  const revertEvolution = useAtomCommand(serverEnvironment.revertBotEvolution);
  const reflect = useAtomCommand(serverEnvironment.triggerBotReflection);
  const canUpdateGrowth = useAtomValue(
    serverEnvironment.upsertBotMemory.permissionAtom(primaryEnvironmentId),
  );
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });

  const [sessionsOpen, setSessionsOpen] = useLocalStorage(
    "bot-sessions-sidebar-open",
    true,
    Schema.Boolean,
  );
  const [filter, setFilter] = useState<"all" | BotConversation["kind"]>("all");
  const [renamingSessionId, setRenamingSessionId] = useState<BotSessionId | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [requestedGrowthId, setRequestedGrowthId] = useState<string>();
  const [editorOpen, setEditorOpen] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [stagedImages, setStagedImages] = useState<ReadonlyArray<ComposerImageAttachment>>([]);
  const [preparingImages, setPreparingImages] = useState<ReadonlyArray<BotPreparingImage>>([]);
  const [stagedFiles, setStagedFiles] = useState<ReadonlyArray<ComposerFileAttachment>>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [expandedPreview, setExpandedPreview] = useState<ExpandedImagePreview | null>(null);
  const [previewFile, setPreviewFile] = useState<BotFilePreviewTarget | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const stagedRef = useRef<{
    images: ReadonlyArray<ComposerImageAttachment>;
    files: ReadonlyArray<ComposerFileAttachment>;
  }>({ images: [], files: [] });
  const cancelledPreparingIdsRef = useRef<Set<string>>(new Set());

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- revoke object URLs and release unsent pending uploads when leaving the workspace
  useEffect(
    () => () => {
      for (const image of stagedRef.current.images) {
        URL.revokeObjectURL(image.previewUrl);
        releaseAttachmentUpload(image.id);
      }
      for (const file of stagedRef.current.files) {
        releaseAttachmentUpload(file.id);
      }
    },
    [],
  );

  const bot = bots.find((b) => b.id === botId);
  const defaultSessionTitle = gt("默认对话");
  const sessions = bot ? botDirectSessions(bot, defaultSessionTitle) : [];
  const conversations = botConversationList(
    sessions,
    dispatches?.filter((dispatch) => dispatch.botId === botId) ?? [],
  );
  const activeConversations = conversations.filter((entry) => !botConversationArchived(entry));
  const archivedConversations = conversations.filter(botConversationArchived);
  const selectedConversation =
    conversations.find((entry) =>
      collaborationId
        ? entry.kind === "collaboration" && entry.id === collaborationId
        : entry.kind === "direct" && entry.id === sessionId,
    ) ??
    activeConversations.find((entry) => entry.kind === "direct") ??
    activeConversations[0];
  const activeSession =
    selectedConversation?.kind === "direct" ? selectedConversation.session : undefined;
  const collaboration =
    selectedConversation?.kind === "collaboration" ? selectedConversation : undefined;
  const projectNames = new Map(
    projects
      .filter((project) => project.environmentId === primaryEnvironmentId)
      .map((project) => [project.id, project.title]),
  );
  const collaborationFallback = {
    project: gt("项目"),
    bot: gt("Bot"),
    title: gt("协作会话"),
  };
  const collaborationLabels = collaboration
    ? botCollaborationLabels(collaboration, bots, projectNames, collaborationFallback)
    : undefined;
  const source = collaboration?.latest.source;
  const canCompose = Boolean(activeSession && !activeSession.archivedAt);

  const advertisedFileAttachmentBytes =
    activeEnvironment?.serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes ??
    null;
  const fileStagingLimit =
    activeEnvironment?.serverConfig == null
      ? PROVIDER_SEND_TURN_MAX_FILE_BYTES
      : advertisedFileAttachmentBytes === null
        ? null
        : clampFileAttachmentUploadBytes(advertisedFileAttachmentBytes);

  if (!primaryEnvironmentId || !bot) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        <WorkspacePageHeader
          electron={isElectron}
          className="border-b border-border/70 bg-background"
        >
          <span className="text-sm font-medium text-muted-foreground">
            <T>Bot 工作区</T>
          </span>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8">
          <Empty size="compact">
            <EmptyMedia variant="icon">
              <BotIcon />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                <T>未找到该 Bot</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>该数字员工可能已被删除，或当前尚未连接本地运行环境。</T>
              </EmptyDescription>
            </EmptyHeader>
            <Link to="/settings/bots">
              <Button size="sm" variant="outline">
                <Settings2Icon className="size-3.5" />
                <T>前往 Bot 管理</T>
              </Button>
            </Link>
          </Empty>
        </div>
      </SidebarInset>
    );
  }

  const syncStagedImages = (
    updater: (
      prev: ReadonlyArray<ComposerImageAttachment>,
    ) => ReadonlyArray<ComposerImageAttachment>,
  ) => {
    setStagedImages((prev) => {
      const next = updater(prev);
      stagedRef.current = { ...stagedRef.current, images: next };
      return next;
    });
  };

  const syncStagedFiles = (
    updater: (prev: ReadonlyArray<ComposerFileAttachment>) => ReadonlyArray<ComposerFileAttachment>,
  ) => {
    setStagedFiles((prev) => {
      const next = updater(prev);
      stagedRef.current = { ...stagedRef.current, files: next };
      return next;
    });
  };

  const handleAddFiles = async (incomingFiles: ReadonlyArray<File>) => {
    if (!canCompose || incomingFiles.length === 0 || sending || bot.paused) return;
    setSendError(null);

    let reservedCount =
      stagedRef.current.images.length + stagedRef.current.files.length + preparingImages.length;
    const acceptedImages: File[] = [];
    const acceptedFiles: ComposerFileAttachment[] = [];
    let validationError: string | null = null;

    for (const file of incomingFiles) {
      if (reservedCount >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        validationError = gt("每条消息最多可添加 {max} 个附件。", {
          max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
        });
        break;
      }
      const kind = classifyComposerAttachmentFile(file);
      if (kind === "unsupported-image") {
        validationError = gt(
          "不支持的图片格式「{name}」，请上传 GIF、HEIC、HEIF、JPEG、PNG 或 WebP。",
          { name: file.name },
        );
        continue;
      }
      if (kind === "image") {
        acceptedImages.push(normalizeComposerImageFileMimeType(file));
        reservedCount += 1;
        continue;
      }
      if (fileStagingLimit === null) {
        validationError = gt("当前运行环境暂不支持文件附件上传。");
        continue;
      }
      if (file.size <= 0) {
        validationError = gt("文件「{name}」为空或无法读取。", { name: file.name });
        continue;
      }
      if (file.size > fileStagingLimit) {
        validationError = fileAttachmentTooLargeMessage(file.name, fileStagingLimit, messages);
        continue;
      }
      const mimeType = composerFileAttachmentMimeType(file);
      const normalizedFile =
        file.type === mimeType
          ? file
          : new File([file], file.name, { type: mimeType, lastModified: file.lastModified });
      acceptedFiles.push({
        type: "file",
        id: randomUUID(),
        name: normalizedFile.name || "file",
        mimeType,
        sizeBytes: normalizedFile.size,
        file: normalizedFile,
      });
      reservedCount += 1;
    }

    if (acceptedFiles.length > 0) {
      syncStagedFiles((prev) => [...prev, ...acceptedFiles]);
      for (const fileAttachment of acceptedFiles) {
        startAttachmentUpload({
          environmentId: primaryEnvironmentId,
          image: fileAttachment,
        });
      }
    }

    if (acceptedImages.length === 0) {
      if (validationError) setSendError(validationError);
      return;
    }

    const placeholders: BotPreparingImage[] = acceptedImages.map((file) => ({
      id: randomUUID(),
      name: file.name || "image",
      file,
    }));
    setPreparingImages((prev) => [...prev, ...placeholders]);

    const prepared: ComposerImageAttachment[] = [];
    const errors: string[] = validationError ? [validationError] : [];

    for (const placeholder of placeholders) {
      if (cancelledPreparingIdsRef.current.has(placeholder.id)) {
        cancelledPreparingIdsRef.current.delete(placeholder.id);
        continue;
      }
      const result = await prepareImageForAttachment(
        placeholder.file,
        PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      ).catch(() => ({ ok: false, reason: "unreadable" }) as const);

      if (cancelledPreparingIdsRef.current.has(placeholder.id)) {
        cancelledPreparingIdsRef.current.delete(placeholder.id);
        continue;
      }
      if (!result.ok) {
        errors.push(
          result.reason === "unreadable"
            ? gt("无法读取图片「{name}」。", { name: placeholder.name })
            : gt("图片「{name}」压缩后仍超出大小限制。", { name: placeholder.name }),
        );
        continue;
      }
      await inheritComposerImageThumbnail(placeholder.file, result.file);
      prepared.push({
        type: "image",
        id: placeholder.id,
        name: result.file.name || placeholder.name,
        mimeType: result.file.type,
        sizeBytes: result.file.size,
        previewUrl: URL.createObjectURL(result.file),
        file: result.file,
      });
    }

    const finishedIds = new Set(placeholders.map((item) => item.id));
    setPreparingImages((prev) => prev.filter((item) => !finishedIds.has(item.id)));

    if (prepared.length > 0) {
      const limitError = getProviderAttachmentLimitError([
        ...stagedRef.current.images,
        ...stagedRef.current.files,
        ...prepared,
      ]);
      if (limitError) {
        for (const image of prepared) URL.revokeObjectURL(image.previewUrl);
        errors.push(limitError);
      } else {
        syncStagedImages((prev) => [...prev, ...prepared]);
        for (const image of prepared) {
          startAttachmentUpload({
            environmentId: primaryEnvironmentId,
            image,
          });
        }
      }
    }

    if (errors.length > 0) {
      setSendError(errors[errors.length - 1] ?? null);
    }
  };

  const handleRemoveStagedImage = (imageId: string) => {
    if (preparingImages.some((item) => item.id === imageId)) {
      cancelledPreparingIdsRef.current.add(imageId);
      setPreparingImages((prev) => prev.filter((item) => item.id !== imageId));
      return;
    }
    const existing = stagedRef.current.images.find((item) => item.id === imageId);
    if (existing) {
      URL.revokeObjectURL(existing.previewUrl);
      releaseAttachmentUpload(existing.id);
    }
    syncStagedImages((prev) => prev.filter((item) => item.id !== imageId));
  };

  const handleRemoveStagedFile = (fileId: string) => {
    releaseAttachmentUpload(fileId);
    syncStagedFiles((prev) => prev.filter((item) => item.id !== fileId));
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;
    const files = extractClipboardFiles(clipboardData);
    if (files.length === 0) return;

    const plainText = clipboardData.getData("text/plain");
    const html = clipboardData.getData("text/html");
    const htmlImageState = clipboardHtmlImageContent(html);

    if (
      shouldHandleComposerAttachmentPaste({
        files,
        plainText,
        htmlIsOnlyImage: htmlImageState === "only-image",
      })
    ) {
      event.preventDefault();
      void handleAddFiles(files);
      return;
    }

    const besideTextImages = imagesToAttachBesidePastedText({
      files,
      plainText,
      htmlHasImageAndText: htmlImageState === "image-and-text",
    });
    if (besideTextImages.length > 0) {
      void handleAddFiles(besideTextImages);
    }
  };

  const handleDownloadFile = async (attachment: ChatFileAttachment) => {
    const connection = readPreparedConnection(primaryEnvironmentId);
    if (!connection) {
      setSendError(gt("当前未连接到运行环境，无法下载附件。"));
      return;
    }
    const url = await resolveFileAttachmentUrl({
      attachment,
      environmentId: primaryEnvironmentId,
      httpBaseUrl: connection.httpBaseUrl,
      createAssetUrl: createAttachmentAssetUrl,
    }).catch(() => null);
    if (!url) {
      setSendError(gt("下载附件失败，请稍后重试。"));
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = attachment.name;
    anchor.click();
  };

  const selectConversation = (search: ReturnType<typeof botConversationSearch>) => {
    setSendError(null);
    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { environmentId: primaryEnvironmentId, ...search },
    });
  };

  const handleArchiveConversation = async (entry: BotConversation) => {
    if (sessionBusy) return;
    const archived = !botConversationArchived(entry);
    setSessionBusy(true);
    setSendError(null);
    const result = await setConversationArchived({
      environmentId: primaryEnvironmentId,
      input: {
        botId,
        conversation:
          entry.kind === "direct"
            ? { kind: "direct", sessionId: entry.id }
            : { kind: "collaboration", dispatchId: entry.latest.id },
        archived,
      },
    });
    if (result._tag === "Success" && archived && entry === selectedConversation) {
      selectConversation(
        botConversationSearch(activeConversations.find((candidate) => candidate !== entry)),
      );
    }
    setSessionBusy(false);
  };

  const handleCreateSession = async () => {
    if (sessionBusy) return;
    setSessionBusy(true);
    setSendError(null);
    const result = await createSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id },
    });
    if (result._tag === "Success") {
      if (filter === "collaboration") setFilter("all");
      selectConversation({ sessionId: result.value.sessionId });
      setRenamingSessionId(null);
    }
    setSessionBusy(false);
  };

  const handleStartRename = (session: BotSession) => {
    setRenamingSessionId(session.id);
    setRenameDraft(session.title);
  };

  const handleCommitRename = async () => {
    if (!renamingSessionId) return;
    const nextTitle = renameDraft.trim();
    const targetId = renamingSessionId;
    setRenamingSessionId(null);
    const current = sessions.find((s) => s.id === targetId);
    if (!nextTitle || nextTitle === current?.title) return;
    setSessionBusy(true);
    await renameSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId: targetId, title: nextTitle },
    });
    setSessionBusy(false);
  };

  const handleDeleteSession = async (sessionId: BotSessionId) => {
    if (sessionBusy) return;
    setSessionBusy(true);
    setSendError(null);
    const result = await deleteSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId },
    });
    if (result._tag === "Success") {
      if (activeSession?.id === sessionId) {
        selectConversation(
          botConversationSearch(
            activeConversations.find((entry) => entry.kind !== "direct" || entry.id !== sessionId),
          ),
        );
      }
      if (renamingSessionId === sessionId) {
        setRenamingSessionId(null);
      }
    }
    setSessionBusy(false);
  };

  const handleSend = async () => {
    if (!activeSession || !canCompose) return;
    const text = botMentionsAsText(composerText).trim();
    const imagesSnapshot = stagedRef.current.images;
    const filesSnapshot = stagedRef.current.files;
    const allStaged: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment> = [
      ...imagesSnapshot,
      ...filesSnapshot,
    ];
    if ((!text && allStaged.length === 0) || sending || bot.paused || preparingImages.length > 0) {
      return;
    }
    const mentions = selectedBotMentions(composerText, bots);
    if (mentions.length > 8) {
      setSendError(gt("一条消息最多可提及 8 个 Bot。"));
      return;
    }
    setSendError(null);
    setSending(true);

    let uploadedAttachments: ReturnType<typeof getUploadedAttachments> = [];
    if (allStaged.length > 0) {
      await awaitAttachmentUploads(allStaged.map((item) => item.id));
      await refreshExpiredAttachmentUploads({
        environmentId: primaryEnvironmentId,
        images: allStaged,
      });
      uploadedAttachments = getUploadedAttachments({
        environmentId: primaryEnvironmentId,
        images: allStaged,
      });
      if (uploadedAttachments === null) {
        setSendError(gt("部分附件上传失败，请重试或移除后再发送。"));
        setSending(false);
        return;
      }
    }

    const result = await sendMessage({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        sessionId: activeSession.id,
        text,
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        ...(mentions.length ? { mentions } : {}),
      },
    });
    if (result._tag === "Success") {
      setComposerText("");
      const sentImageIds = new Set(imagesSnapshot.map((item) => item.id));
      const sentFileIds = new Set(filesSnapshot.map((item) => item.id));
      for (const image of imagesSnapshot) {
        URL.revokeObjectURL(image.previewUrl);
        releaseAttachmentUpload(image.id);
      }
      for (const file of filesSnapshot) {
        releaseAttachmentUpload(file.id);
      }
      syncStagedImages((prev) => prev.filter((item) => !sentImageIds.has(item.id)));
      syncStagedFiles((prev) => prev.filter((item) => !sentFileIds.has(item.id)));
    } else {
      setSendError(gt("发送失败，请检查连接后重试。"));
    }
    setSending(false);
  };

  const handleUndoMem = async (memoryId: BotMemoryId) => {
    await undoMemory({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, memoryId },
    });
  };

  const handleSaveMemory = async (input: Omit<BotUpsertMemoryInput, "botId">) => {
    const result = await saveMemory({
      environmentId: primaryEnvironmentId,
      input: { ...input, botId: bot.id },
    });
    return result._tag === "Success";
  };
  const handleReadEvolution = async (eventId: string) => {
    const result = await readEvolution({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, eventId },
    });
    return result._tag === "Success" ? result.value : null;
  };
  const handleRevertEvolution = async (eventId: string) => {
    const result = await revertEvolution({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, eventId },
    });
    return result._tag === "Success";
  };
  const handleReflect = async () => {
    const result = await reflect({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, ...(activeSession ? { sessionId: activeSession.id } : {}) },
    });
    return result._tag === "Success" ? result.value.changed : null;
  };
  const growthNotices = (key: string, kind: "message" | "dispatch") =>
    (bot.evolutionEvents ?? [])
      .filter((event) =>
        kind === "message" ? event.sourceMessageId === key : event.sourceDispatchId === key,
      )
      .map((event) => (
        <BotGrowthNotice
          key={event.id}
          event={event}
          onView={() => {
            setRequestedGrowthId(event.id);
            setDrawerOpen(true);
          }}
          {...(canUpdateGrowth ? { onRevert: () => handleRevertEvolution(event.id) } : {})}
        />
      ));

  const handleAddKnowledge = async (fileName: string, content: string): Promise<boolean> => {
    const trimmedName = fileName.trim();
    if (!trimmedName) return false;
    const result = await addKnowledge({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        fileName: trimmedName,
        content,
      },
    });
    return result._tag === "Success";
  };

  const visibleMessages =
    activeSession?.messages.filter((msg) => msg.dispatchId === undefined) ?? [];
  const detailCount = bot.knowledgeFiles.length + bot.memories.length;
  const hasAttachments = stagedImages.length > 0 || stagedFiles.length > 0;
  const canSend =
    canCompose &&
    (composerText.trim().length > 0 || hasAttachments) &&
    !sending &&
    !bot.paused &&
    preparingImages.length === 0;

  const matchesFilter = (entry: BotConversation) => filter === "all" || entry.kind === filter;
  const filteredActive = activeConversations.filter(matchesFilter);
  const filteredArchived = archivedConversations.filter(matchesFilter);

  const renderConversation = (entry: BotConversation) => {
    const isActive = entry === selectedConversation;
    const archived = botConversationArchived(entry);
    const archiveLabel = archived ? gt("取消归档") : gt("归档对话");
    const archiveButton = canArchive && (
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={archiveLabel}
        disabled={sessionBusy || (entry.kind === "direct" ? sending : entry.busy)}
        onClick={() => void handleArchiveConversation(entry)}
      >
        {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
      </Button>
    );
    if (entry.kind === "collaboration") {
      const { sourceName, title } = botCollaborationLabels(
        entry,
        bots,
        projectNames,
        collaborationFallback,
      );
      return (
        <li
          key={entry.id}
          className={
            "group flex items-center gap-1 rounded-lg border px-2.5 py-2 " +
            (isActive
              ? "border-border bg-background shadow-2xs"
              : "border-transparent hover:bg-secondary/60")
          }
        >
          <button
            type="button"
            aria-current={isActive ? "page" : undefined}
            className="min-w-0 flex-1 text-left"
            onClick={() => selectConversation(botConversationSearch(entry))}
          >
            <span className="flex items-center justify-between gap-1.5">
              <span className="truncate text-xs font-medium text-foreground">{title}</span>
              <span className="shrink-0 text-2xs text-muted-foreground">
                {formatSessionTime(entry.updatedAt)}
              </span>
            </span>
            <span className="block truncate text-2xs text-muted-foreground">{sourceName}</span>
          </button>
          <div className="flex shrink-0 items-center gap-0.5 pointer-fine:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            {archiveButton}
          </div>
        </li>
      );
    }
    const { session } = entry;
    const isRenaming = renamingSessionId === session.id;
    const lastMessage = session.messages
      .filter(
        (m) =>
          m.dispatchId === undefined &&
          (m.text.trim().length > 0 || (m.attachments?.length ?? 0) > 0),
      )
      .at(-1);
    const lastPreview = lastMessage?.text.trim()
      ? lastMessage.text.replace(/\s+/g, " ")
      : formatBotAttachmentPreviewText(lastMessage?.attachments, gt);
    return (
      <li key={session.id}>
        <div
          className={`group flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 transition-colors ${
            isActive
              ? "border-border bg-background shadow-2xs"
              : "border-transparent hover:bg-secondary/60"
          }`}
        >
          {isRenaming ? (
            <div className="flex items-center gap-1">
              <input
                ref={focusRenameInput}
                type="text"
                value={renameDraft}
                aria-label={gt("重命名对话")}
                onChange={(event) => setRenameDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleCommitRename();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setRenamingSessionId(null);
                  }
                }}
                onBlur={() => void handleCommitRename()}
                className="min-w-0 flex-1 rounded border border-ring bg-background px-1.5 py-0.5 text-xs text-foreground outline-none"
              />
              <button
                type="button"
                aria-label={gt("保存名称")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void handleCommitRename()}
                className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <CheckIcon className="size-3" />
              </button>
              <button
                type="button"
                aria-label={gt("取消重命名")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setRenamingSessionId(null)}
                className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => selectConversation(botConversationSearch(entry))}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-medium text-foreground">
                    {session.title}
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {formatSessionTime(session.updatedAt)}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-2xs text-muted-foreground">
                  {lastPreview ?? gt("暂无消息")}
                </p>
              </button>
              <div className="flex shrink-0 items-center gap-0.5 pointer-fine:opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                {archiveButton}
                {!archived && (
                  <button
                    type="button"
                    aria-label={gt("重命名对话")}
                    onClick={() => handleStartRename(session)}
                    className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <PencilIcon className="size-3" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={gt("删除对话")}
                  disabled={sessionBusy || sending}
                  onClick={() => void handleDeleteSession(session.id)}
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2Icon className="size-3" />
                </button>
              </div>
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/70 bg-background"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <BotAvatar name={bot.name} avatar={bot.avatar} avatarColor={bot.avatarColor} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm leading-tight font-semibold text-foreground">
                {bot.name}
              </h1>
              <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5 truncate text-2xs leading-tight text-muted-foreground">
              <span className="truncate">
                <T>
                  模型：<Var>{formatBotModelDisplay(bot.primaryModel)}</Var>
                </T>
              </span>
              {bot.fallbackModel ? (
                <span className="truncate">
                  <T>
                    · 兜底：<Var>{formatBotModelDisplay(bot.fallbackModel)}</Var>
                  </T>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void setPaused({
                environmentId: primaryEnvironmentId,
                input: { id: bot.id, paused: !bot.paused },
              })
            }
          >
            {bot.paused ? (
              <>
                <PlayIcon className="size-3" />
                <T>恢复</T>
              </>
            ) : (
              <>
                <PauseIcon className="size-3" />
                <T>暂停</T>
              </>
            )}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setEditorOpen(true)}>
            <Settings2Icon className="size-3.5" />
            <T>配置</T>
          </Button>
          <Button
            size="xs"
            variant={drawerOpen ? "secondary" : "outline"}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <PanelRightIcon className="size-3.5" />
            <T>详情</T>
            {detailCount > 0 ? (
              <Badge variant="secondary" size="sm" className="ml-0.5">
                <span className="tabular-nums">{detailCount}</span>
              </Badge>
            ) : null}
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sessionsOpen ? (
          <aside
            aria-label={gt("Bot 对话列表")}
            className="flex w-56 shrink-0 flex-col border-r border-border/70 bg-card/40 sm:w-60"
          >
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span>
                  <T>对话</T>
                </span>
                <Badge variant="secondary" size="sm">
                  <span className="tabular-nums">{activeConversations.length}</span>
                </Badge>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={sessionBusy}
                onClick={() => void handleCreateSession()}
              >
                <MessageSquarePlusIcon className="size-3" />
                <T>新建</T>
              </Button>
            </div>

            <div className="flex items-center gap-0.5 px-2 pt-2">
              <Button
                size="xs"
                variant={filter === "all" ? "secondary" : "ghost"}
                aria-pressed={filter === "all"}
                onClick={() => setFilter("all")}
              >
                <T>全部</T>
              </Button>
              <Button
                size="xs"
                variant={filter === "direct" ? "secondary" : "ghost"}
                aria-pressed={filter === "direct"}
                onClick={() => setFilter("direct")}
              >
                <T>直接</T>
              </Button>
              <Button
                size="xs"
                variant={filter === "collaboration" ? "secondary" : "ghost"}
                aria-pressed={filter === "collaboration"}
                onClick={() => setFilter("collaboration")}
              >
                <T>协作</T>
              </Button>
            </div>
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {filteredActive.map(renderConversation)}
            </ul>
            {filteredArchived.length > 0 && (
              <details className="shrink-0 border-t border-border/60 px-2 py-1">
                <summary className="cursor-pointer rounded px-1 py-1 text-xs text-muted-foreground">
                  {gt("已归档 ({count})", { count: filteredArchived.length })}
                </summary>
                <ul className="max-h-52 space-y-1 overflow-y-auto">
                  {filteredArchived.map(renderConversation)}
                </ul>
              </details>
            )}
          </aside>
        ) : null}

        <div
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
          onDragEnter={(event) => {
            if (!canCompose || !Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            dragDepthRef.current += 1;
            setIsDraggingFiles(true);
          }}
          onDragOver={(event) => {
            if (!canCompose || !Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setIsDraggingFiles(false);
          }}
          onDrop={(event) => {
            const droppedFiles = Array.from(event.dataTransfer.files ?? []);
            dragDepthRef.current = 0;
            setIsDraggingFiles(false);
            if (!canCompose || droppedFiles.length === 0) return;
            event.preventDefault();
            void handleAddFiles(droppedFiles);
          }}
        >
          {isDraggingFiles ? (
            <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/50 bg-background/85 backdrop-blur-xs">
              <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground shadow-sm">
                <PaperclipIcon className="size-4 text-primary" />
                <T>松开即可添加图片或文件附件</T>
              </div>
            </div>
          ) : null}

          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={sessionsOpen}
                aria-label={sessionsOpen ? gt("收起对话列表") : gt("展开对话列表")}
                onClick={() => setSessionsOpen((prev) => !prev)}
              >
                <PanelLeftIcon className="size-3.5" />
              </Button>
              <span className="truncate text-xs font-medium text-foreground">
                {activeSession?.title ?? collaborationLabels?.title ?? gt("对话")}
              </span>
              {activeSession?.compactedSummary ? (
                <Badge variant="secondary" size="sm">
                  <T>已压缩早期上下文</T>
                </Badge>
              ) : null}
            </div>
            {source?.kind === "project" ? (
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: primaryEnvironmentId, threadId: source.threadId }}
                className="shrink-0 text-xs underline"
              >
                <T>前往原会话</T>
              </Link>
            ) : source?.kind === "bot" ? (
              <Link
                to="/bots/$botId"
                params={{ botId: source.botId }}
                search={{
                  environmentId: primaryEnvironmentId,
                  ...(source.sessionId ? { sessionId: source.sessionId } : {}),
                }}
                className="shrink-0 text-xs underline"
              >
                <T>前往原会话</T>
              </Link>
            ) : !sessionsOpen ? (
              <Button
                size="xs"
                variant="outline"
                disabled={sessionBusy}
                onClick={() => void handleCreateSession()}
              >
                <MessageSquarePlusIcon className="size-3" />
                <T>新建对话</T>
              </Button>
            ) : null}
          </div>

          <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
              {collaboration ? (
                collaboration.dispatches.map((card) => (
                  <div key={card.id} className="space-y-2">
                    <div className="text-2xs text-muted-foreground">
                      {collaborationLabels?.sourceName} · {formatSessionTime(card.createdAt)}
                    </div>
                    {card.attachments?.length ? (
                      <BotMessageAttachments
                        attachments={card.attachments}
                        environmentId={primaryEnvironmentId}
                        resolvedTheme={resolvedTheme}
                        onExpandImage={setExpandedPreview}
                        onPreviewFile={setPreviewFile}
                        onDownloadFile={(file) => void handleDownloadFile(file)}
                      />
                    ) : null}
                    <p className="rounded-lg border bg-card px-3 py-2 text-sm whitespace-pre-wrap wrap-break-word">
                      {card.request ?? card.summary}
                    </p>
                    <BotDispatchCard
                      card={card}
                      target={bot}
                      environmentId={primaryEnvironmentId}
                      showConversation
                    />
                    {growthNotices(card.id, "dispatch")}
                  </div>
                ))
              ) : !activeSession ? (
                <div className="flex flex-col items-center justify-center gap-3 py-14">
                  <p className="text-sm text-muted-foreground">
                    <T>暂无活跃对话</T>
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={sessionBusy}
                    onClick={() => void handleCreateSession()}
                  >
                    <MessageSquarePlusIcon />
                    <T>新建对话</T>
                  </Button>
                </div>
              ) : visibleMessages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <BotAvatar name={bot.name} avatar={bot.avatar} avatarColor={bot.avatarColor} />
                  <p className="mt-3 text-sm font-medium text-foreground">{bot.name}</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    <T>
                      新对话已就绪，上下文独立于其他对话及外部协作，已自动加载角色职责与知识库。
                    </T>
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => {
                  const isUser = msg.role === "user";
                  const msgAttachments = msg.attachments ?? [];
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
                    >
                      <div className="flex items-center gap-2 px-0.5 text-2xs text-muted-foreground">
                        {msg.role === "bot" && <BotAvatar {...bot} size="compact" />}
                        <span className="font-medium text-foreground/80">{msg.sender}</span>
                        <span>{formatMessageTime(msg.createdAt)}</span>
                      </div>
                      {isUser ? (
                        <>
                          {msgAttachments.length > 0 ? (
                            <BotMessageAttachments
                              attachments={msgAttachments}
                              environmentId={primaryEnvironmentId}
                              resolvedTheme={resolvedTheme}
                              alignEnd
                              onExpandImage={setExpandedPreview}
                              onPreviewFile={setPreviewFile}
                              onDownloadFile={(file) => void handleDownloadFile(file)}
                            />
                          ) : null}
                          {msg.text.trim().length > 0 ? (
                            <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-primary/20 bg-primary/8 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                              {msg.text}
                            </div>
                          ) : null}
                          <BotDispatchCards
                            environmentId={primaryEnvironmentId}
                            sourceKind="bot"
                            messageId={msg.id}
                            sourceId={bot.id}
                            sessionId={activeSession.id}
                          />
                        </>
                      ) : (
                        <>
                          {msgAttachments.length > 0 ? (
                            <BotMessageAttachments
                              attachments={msgAttachments}
                              environmentId={primaryEnvironmentId}
                              resolvedTheme={resolvedTheme}
                              onExpandImage={setExpandedPreview}
                              onPreviewFile={setPreviewFile}
                              onDownloadFile={(file) => void handleDownloadFile(file)}
                            />
                          ) : null}
                          {msg.text.trim().length > 0 ? (
                            <div className="w-full text-sm leading-relaxed text-foreground">
                              <ChatMarkdown
                                text={msg.text}
                                cwd={bot.workspaceDir}
                                environmentId={primaryEnvironmentId}
                              />
                            </div>
                          ) : null}
                          {growthNotices(msg.id, "message")}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {activeSession?.archivedAt && selectedConversation && (
            <div className="flex shrink-0 items-center justify-center gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
              <span>
                <T>已归档</T>
              </span>
              {canArchive && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={sessionBusy}
                  onClick={() => void handleArchiveConversation(selectedConversation)}
                >
                  <T>取消归档</T>
                </Button>
              )}
            </div>
          )}
          {canCompose && (
            <div className="shrink-0 px-4 pt-2 pb-4 sm:px-6">
              <div className="mx-auto w-full max-w-(--chat-content-max-width)">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  aria-label={gt("选择图片或文件附件")}
                  className="hidden"
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    void handleAddFiles(files);
                  }}
                />
                <div className="rounded-2xl border border-border/80 bg-card shadow-composer transition-colors focus-within:border-ring/50 dark:shadow-none">
                  <BotComposerAttachmentStrip
                    images={stagedImages}
                    preparingImages={preparingImages}
                    files={stagedFiles}
                    environmentId={primaryEnvironmentId}
                    resolvedTheme={resolvedTheme}
                    disabled={sending || bot.paused}
                    onExpandImage={setExpandedPreview}
                    onPreviewFile={setPreviewFile}
                    onRemoveImage={handleRemoveStagedImage}
                    onRemoveFile={handleRemoveStagedFile}
                  />
                  <BotPromptEditor
                    embedded
                    botId={bot.id}
                    bots={bots}
                    value={composerText}
                    onChange={setComposerText}
                    onSend={() => void handleSend()}
                    onPaste={handlePaste}
                    disabled={sending || bot.paused}
                  />
                  <div className="flex items-center justify-between gap-2 px-3 pt-1 pb-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <SharedTooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={sending || bot.paused}
                            aria-label={gt("添加文件或图片")}
                            onPointerDown={(event) => event.preventDefault()}
                            onClick={() => fileInputRef.current?.click()}
                          />
                        }
                        label={<T>添加文件或图片</T>}
                      >
                        <PaperclipIcon className="size-3.5" />
                      </SharedTooltipTrigger>
                      <span className="truncate text-2xs text-muted-foreground">
                        {bot.paused ? (
                          <T>已暂停，恢复后可继续对话</T>
                        ) : (
                          <T>支持图片与文件 · 使用 @ 提及 Bot · Enter 发送</T>
                        )}
                      </span>
                    </div>
                    <Button size="xs" onClick={() => void handleSend()} disabled={!canSend}>
                      <SendHorizontalIcon className="size-3.5" />
                      {sending ? <T>执行中…</T> : <T>发送</T>}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
          {sendError && (
            <p role="alert" className="px-4 pb-2 text-xs text-destructive">
              {sendError}
            </p>
          )}
        </div>
      </div>

      <BotDetailsDrawer
        key={bot.id + (requestedGrowthId ?? "")}
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setRequestedGrowthId(undefined);
        }}
        bot={bot}
        bots={bots}
        dispatches={dispatches ?? []}
        onAddKnowledge={handleAddKnowledge}
        onUndoMemory={handleUndoMem}
        requestedGrowthId={requestedGrowthId}
        onSaveMemory={canUpdateGrowth ? handleSaveMemory : undefined}
        onReflect={canUpdateGrowth ? handleReflect : undefined}
        onReadEvolution={handleReadEvolution}
        onRevertEvolution={canUpdateGrowth ? handleRevertEvolution : undefined}
      />

      {editorOpen ? (
        <BotEditorDialog
          environmentId={primaryEnvironmentId}
          initial={bot}
          onClose={() => setEditorOpen(false)}
        />
      ) : null}

      {expandedPreview ? (
        <ExpandedImageDialog
          key={expandedImageKey(expandedPreview)}
          preview={expandedPreview}
          onClose={() => {
            const item = expandedPreview.images[expandedPreview.index];
            if (item?.ownsSrc === true && item.src) {
              URL.revokeObjectURL(item.src);
            }
            setExpandedPreview(null);
          }}
        />
      ) : null}

      {previewFile ? (
        <BotFilePreviewDialog
          target={previewFile}
          environmentId={primaryEnvironmentId}
          onRemove={previewFile.localId ? handleRemoveStagedFile : undefined}
          onClose={() => setPreviewFile(null)}
        />
      ) : null}
    </SidebarInset>
  );
}
