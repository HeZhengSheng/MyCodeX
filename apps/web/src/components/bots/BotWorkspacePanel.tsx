import {
  DEFAULT_SERVER_SETTINGS,
  type BotChatMessage,
  type BotId,
  type BotMemoryId,
  type BotQueuedMessage,
  type BotRecord,
  type BotSession,
  type BotSessionId,
  type BotUpsertInput,
  type BotUpsertMemoryInput,
  type ChatAttachment,
  type ChatFileAttachment,
  type EnvironmentId,
  type ProviderOptionSelection,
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
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArchiveIcon,
  AtSignIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  InfoIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PaperclipIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  Settings2Icon,
  Trash2Icon,
  XIcon,
  // oxlint-disable-next-line mxcode/no-sparkles-icon -- Decorative four-point marker from the Bot prompt design.
  SparkleIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { cn, isMacPlatform } from "~/lib/utils";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { composerRequiresModifier, type ComposerSubmissionIntent } from "../../composer-logic";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useTheme } from "../../hooks/useTheme";
import { shortcutLabelForCommand } from "../../keybindings";
import { observeResize } from "../../lib/observeResize";
import { registerCommands } from "../../shortcuts/dispatcher";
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
import { resolveComposerDispatchMode } from "@t3tools/client-runtime/state/composer-dispatch";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import { assetEnvironment } from "../../state/assets";
import { useProjects } from "../../state/entities";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import {
  EMPTY_SERVER_PROVIDERS,
  primaryServerKeybindingsAtom,
  serverEnvironment,
} from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { type ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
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
import { ComposerControl } from "../chat/ComposerControl";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ComposerPrimaryActions } from "../chat/ComposerPrimaryActions";
import { ComposerSurface } from "../chat/ComposerSurface";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { expandedImageKey, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapHitStrip,
  TIMELINE_MINIMAP_TARGET_OFFSET,
} from "../chat/MessagesTimeline.logic";
import { TimelineMinimap } from "../chat/TimelineMinimap";
import { type TimelineMinimapItem } from "../chat/timelineMinimapItems";
import { forwardWheelToTimeline } from "../chat/timelineMinimapWheel";
import { readPromptUltrathink, type TraitsSelectionInput } from "../chat/TraitsPicker";
import { decodeModelRef, encodeModelRef, formatBotModelDisplay } from "../settings/BotEditorDialog";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { TooltipProvider, TooltipScrollDismissArea } from "../ui/tooltip";

import { BotAvatar, BotUserAvatar } from "./BotAvatar";
import {
  BotComposerAttachmentStrip,
  BotFilePreviewDialog,
  BotMessageAttachments,
  formatBotAttachmentPreviewText,
  type BotFilePreviewTarget,
  type BotPreparingImage,
} from "./BotChatAttachments";
import { BotDetailsDrawer } from "./BotDetailsDrawer";
import { BotDispatchCard, BotDispatchCards } from "./BotDispatchCards";
import { BotMessageWorkLog, BotWorkLog } from "./BotDispatchWorkLog";
import { BotGrowthNotice } from "./BotGrowthPanel";
import { BotPromptEditor } from "./BotPromptEditor";
import { BotQueuedRunsControl, type BotQueuedRunsControlHandle } from "./BotQueuedRunsControl";
import {
  BOT_TIMELINE_WINDOW_STEP,
  botCollaborationLabels,
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
  deriveBotCollaborationMinimapItems,
  deriveBotDirectMinimapItems,
  getBotConversationArchiveBlockReason,
  isBotSessionEmpty,
  matchesBotConversationQuery,
  selectBotTopSideSessions,
  sliceBotTimelineWindow,
  syncBotHistoryWindowState,
  type BotConversation,
  type BotHistoryWindowState,
} from "./botConversations";
import {
  botMentionsAsText,
  getBotComposerQueueNotices,
  hydrateBotMentionsInText,
  selectedBotMentions,
  useBotDirectory,
} from "./botMentions";
import { PauseBotConfirmDialog, usePauseBotAction } from "./PauseBotConfirmDialog";
import { markBotRead, setBotLastConversation } from "./botSidebarPrefs";
import { resolveBotGreeting, resolveBotStarterPrompts } from "./botTemplates";
import { botUserBubbleStyle, buildBotUpsertInput, resolveBotAccentColor } from "./botTheme";

const TIME_DIVIDER_GAP_MS = 15 * 60 * 1000;
const BUBBLE_GROUP_GAP_MS = 5 * 60 * 1000;
const NOOP = () => {};

interface EditingBotQueuedState {
  readonly sessionKey: string;
  readonly item: BotQueuedMessage;
  readonly existingAttachments: ReadonlyArray<ChatAttachment>;
  readonly draftBeforeEdit: {
    readonly text: string;
    readonly images: ReadonlyArray<ComposerImageAttachment>;
    readonly files: ReadonlyArray<ComposerFileAttachment>;
  } | null;
}

function formatDayTimeDivider(iso: string, todayLabel: string, yesterdayLabel: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / (24 * 60 * 60 * 1000));
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (diffDays === 0) return `${todayLabel} ${time}`;
  if (diffDays === 1) return `${yesterdayLabel} ${time}`;
  return `${date.toLocaleDateString([], { month: "numeric", day: "numeric" })} ${time}`;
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

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function revealCollaborationTab(tab: HTMLDivElement | null) {
  const strip = tab?.parentElement;
  if (!strip) return;
  const reveal = () => {
    strip.scrollLeft = strip.scrollWidth;
  };
  reveal();
  const stopObserving = observeResize(strip, reveal);
  return () => {
    stopObserving();
    strip.scrollLeft = 0;
  };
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

function isRichWideMarkdown(text: string): boolean {
  return text.includes("```") || text.includes("\n|") || text.length > 260;
}

function splitBotFailureText(text: string): {
  readonly bodyText: string;
  readonly errorDetail: string;
} {
  const trimmed = text.trim();
  if (trimmed.startsWith("⚠️")) {
    return {
      bodyText: "",
      errorDetail: trimmed.replace(/^⚠️\s*/, "").trim(),
    };
  }
  const markerIndex = text.lastIndexOf("\n\n⚠️");
  if (markerIndex >= 0) {
    return {
      bodyText: text.slice(0, markerIndex).trimEnd(),
      errorDetail: text
        .slice(markerIndex + "\n\n".length)
        .replace(/^⚠️\s*/, "")
        .trim(),
    };
  }
  return {
    bodyText: text,
    errorDetail: "",
  };
}

function summarizeBotErrorText(detail: string): {
  readonly summary: string;
  readonly hasLongDetail: boolean;
} {
  const hasLongDetail = detail.length > 160 || detail.includes("\n");
  if (!hasLongDetail) {
    return { summary: detail, hasLongDetail: false };
  }
  const firstLine =
    detail
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? detail;
  const summary = firstLine.length > 140 ? `${firstLine.slice(0, 140)}…` : firstLine;
  return { summary, hasLongDetail: true };
}

function renderUserTextWithMentions(
  text: string,
  bots: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly avatarColor?: string;
  }>,
): ReactNode {
  if (!text.includes("@") || bots.length === 0) return text;
  const sorted = bots
    .filter((b) => b.name.trim().length > 0)
    .toSorted((a, b) => b.name.length - a.name.length);
  if (sorted.length === 0) return text;

  const escapedNames = sorted.map((b) => b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(@(?:${escapedNames.join("|")}))`, "g");
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;

  const byHandle = new Map(sorted.map((b) => [`@${b.name}`, b]));
  let offset = 0;
  return parts.map((part) => {
    const start = offset;
    offset += part.length;
    const matched = byHandle.get(part);
    if (!matched) return part;
    const chipColor = resolveBotAccentColor(matched.avatarColor);
    return (
      <span
        key={`${matched.id}:${start}`}
        style={{
          backgroundColor: `color-mix(in srgb, ${chipColor} 18%, transparent)`,
        }}
        className="mx-0.5 inline-flex items-center gap-1 rounded-full py-0.25 pr-2 pl-1.5 align-baseline text-xs font-medium text-foreground"
      >
        <span
          aria-hidden
          style={{ backgroundColor: chipColor }}
          className="size-1.75 shrink-0 rounded-full"
        />
        {part}
      </span>
    );
  });
}

function BotTimelineMessageRow({
  msg,
  idx,
  showDivider,
  samePrev,
  sameNext,
  bot,
  bots,
  activeSessionId,
  primaryEnvironmentId,
  resolvedTheme,
  todayLabel,
  yesterdayLabel,
  copiedMsgId,
  onCopyMessage,
  onExpandImage,
  onPreviewFile,
  onDownloadFile,
  onRetryMessage,
  retryDisabled = false,
  retryDisabledReason = null,
  growthNotices,
  rowRef,
}: {
  readonly msg: BotChatMessage;
  readonly idx: number;
  readonly showDivider: boolean;
  readonly samePrev: boolean;
  readonly sameNext: boolean;
  readonly bot: BotRecord;
  readonly bots: ReadonlyArray<BotRecord>;
  readonly activeSessionId: BotSessionId;
  readonly primaryEnvironmentId: EnvironmentId;
  readonly resolvedTheme: "light" | "dark";
  readonly todayLabel: string;
  readonly yesterdayLabel: string;
  readonly copiedMsgId: string | null;
  readonly onCopyMessage: (msgId: string, text: string) => void;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onPreviewFile: (target: BotFilePreviewTarget) => void;
  readonly onDownloadFile: (file: ChatFileAttachment) => void;
  readonly onRetryMessage?: (() => void) | undefined;
  readonly retryDisabled?: boolean;
  readonly retryDisabledReason?: string | null;
  readonly growthNotices: ReactNode;
  readonly rowRef?: ((node: HTMLDivElement | null) => (() => void) | void) | undefined;
}) {
  const gt = useGT();
  const isUser = msg.role === "user";
  const isSystem = msg.role === "system";
  const isInterrupted = !isUser && !isSystem && msg.status === "interrupted";
  const isFailed = !isUser && !isSystem && msg.status === "failed";
  const failedLabel =
    msg.failureReason === "server_restart"
      ? gt("服务在执行期间重启")
      : msg.failureReason === "idle_timeout"
        ? gt("长时间无响应")
        : msg.failureReason === "max_duration"
          ? gt("已达单轮最长执行时限")
          : gt("执行失败");
  const failureParts = isFailed ? splitBotFailureText(msg.text) : null;
  const displayBotText = failureParts ? failureParts.bodyText : msg.text;
  const fallbackFailureReason = gt(
    "模型服务意外中断了本次回复，未返回具体原因，可重试或前往「设置 → 智能体提供方」检查状态。",
  );
  const rawFailureDetail = failureParts?.errorDetail || fallbackFailureReason;
  const failureSummary = isFailed ? summarizeBotErrorText(rawFailureDetail) : null;
  const msgAttachments = msg.attachments ?? [];
  const richWide = !isUser && !isSystem && isRichWideMarkdown(displayBotText);
  const showWorkLog =
    !isUser &&
    !isSystem &&
    (msg.status === "running" || (msg.turnItems !== undefined && msg.turnItems.length > 0));

  return (
    <div
      ref={rowRef}
      data-bot-timeline-item-id={msg.id}
      className={cn(samePrev ? "mt-0.5" : idx > 0 ? "mt-3" : undefined)}
    >
      {showDivider ? (
        <div className="my-3.5 text-center text-2xs text-muted-foreground/75 tabular-nums select-none">
          {formatDayTimeDivider(msg.createdAt, todayLabel, yesterdayLabel)}
        </div>
      ) : null}

      <div
        className={cn(
          "group/msg flex flex-col gap-1",
          isUser ? "items-end" : isSystem ? "items-center" : "items-start",
        )}
      >
        {isSystem ? (
          <div
            data-bot-system-notice="true"
            className="my-1 inline-flex max-w-[min(90%,560px)] items-center gap-2 rounded-full bg-muted/60 px-3 py-1 text-xs text-muted-foreground"
          >
            <span className="truncate">{msg.text}</span>
            <span className="shrink-0 text-2xs text-muted-foreground/75 tabular-nums">
              {formatMessageTime(msg.createdAt)}
            </span>
          </div>
        ) : isUser ? (
          <>
            <div className="flex w-full max-w-full flex-row-reverse items-start gap-2.5">
              {samePrev ? (
                <span aria-hidden className="size-8 shrink-0" />
              ) : (
                <BotUserAvatar size="chat" className="mt-0.5" />
              )}
              <div className="flex min-w-0 flex-1 flex-col items-end gap-1">
                {msgAttachments.length > 0 ? (
                  <BotMessageAttachments
                    attachments={msgAttachments}
                    environmentId={primaryEnvironmentId}
                    resolvedTheme={resolvedTheme}
                    alignEnd
                    onExpandImage={onExpandImage}
                    onPreviewFile={onPreviewFile}
                    onDownloadFile={onDownloadFile}
                  />
                ) : null}
                {msg.text.trim().length > 0 ? (
                  <div className="flex max-w-full flex-row-reverse items-end gap-2">
                    <div
                      style={botUserBubbleStyle(bot.avatarColor)}
                      className={cn(
                        "bot-bubble-in max-w-[min(82%,560px)] rounded-3xl border px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-break-word text-foreground",
                        samePrev && "rounded-tr-md",
                        sameNext && "rounded-br-md",
                      )}
                    >
                      {renderUserTextWithMentions(msg.text, bots)}
                    </div>
                    <div className="mb-1 flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100">
                      <button
                        type="button"
                        aria-label={gt("复制消息")}
                        onClick={() => onCopyMessage(msg.id, msg.text)}
                        className="grid size-5.5 place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {copiedMsgId === msg.id ? (
                          <CheckIcon className="size-3 text-success" />
                        ) : (
                          <CopyIcon className="size-3" />
                        )}
                      </button>
                      <span className="text-2xs text-muted-foreground/75 tabular-nums">
                        {formatMessageTime(msg.createdAt)}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <BotDispatchCards
              environmentId={primaryEnvironmentId}
              sourceKind="bot"
              messageId={msg.id}
              sourceId={bot.id}
              sessionId={activeSessionId}
            />
          </>
        ) : (
          <div className="flex w-full max-w-full items-start gap-2.5">
            {samePrev ? (
              <span aria-hidden className="size-8 shrink-0" />
            ) : (
              <BotAvatar
                name={bot.name}
                avatar={bot.avatar}
                avatarColor={bot.avatarColor}
                size="chat"
                className="mt-0.5"
              />
            )}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              {showWorkLog ? (
                <BotMessageWorkLog
                  message={msg}
                  environmentId={primaryEnvironmentId}
                  cwd={bot.workspaceDir}
                />
              ) : null}
              {msgAttachments.length > 0 ? (
                <BotMessageAttachments
                  attachments={msgAttachments}
                  environmentId={primaryEnvironmentId}
                  resolvedTheme={resolvedTheme}
                  onExpandImage={onExpandImage}
                  onPreviewFile={onPreviewFile}
                  onDownloadFile={onDownloadFile}
                />
              ) : null}
              {displayBotText.trim().length > 0 ? (
                <div className="flex max-w-full items-end gap-2">
                  <div
                    className={cn(
                      "bot-bubble-in rounded-3xl bg-bot-surface px-4 py-2.5 text-sm leading-relaxed wrap-break-word text-foreground",
                      richWide ? "w-full max-w-[min(96%,690px)]" : "w-fit max-w-[min(84%,580px)]",
                      samePrev && "rounded-tl-md",
                      sameNext && "rounded-bl-md",
                    )}
                  >
                    <ChatMarkdown
                      text={displayBotText}
                      cwd={bot.workspaceDir}
                      environmentId={primaryEnvironmentId}
                      onImageExpand={onExpandImage}
                    />
                  </div>
                  <div className="mb-1 flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100">
                    <span className="text-2xs text-muted-foreground/75 tabular-nums">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                    <button
                      type="button"
                      aria-label={gt("复制消息")}
                      onClick={() => onCopyMessage(msg.id, displayBotText)}
                      className="grid size-5.5 place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {copiedMsgId === msg.id ? (
                        <CheckIcon className="size-3 text-success" />
                      ) : (
                        <CopyIcon className="size-3" />
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
              {isInterrupted ? (
                <span
                  data-bot-message-interrupted="true"
                  className="inline-flex items-center gap-1 rounded-full bg-muted/70 px-2 py-0.5 text-2xs text-muted-foreground select-none"
                >
                  {gt("已中断")}
                </span>
              ) : null}
              {isFailed && failureSummary ? (
                <div className="w-fit max-w-[min(88%,620px)] rounded-2xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-foreground">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-bot-message-failed="true"
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-2xs font-medium text-destructive select-none"
                    >
                      {failedLabel}
                    </span>
                    <span className="min-w-0 flex-1 text-xs leading-relaxed wrap-break-word text-muted-foreground">
                      {failureSummary.summary}
                    </span>
                    {onRetryMessage ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={retryDisabled}
                        title={retryDisabledReason ?? undefined}
                        onClick={onRetryMessage}
                        className="shrink-0"
                      >
                        <RotateCcwIcon className="size-3" />
                        {gt("重试")}
                      </Button>
                    ) : null}
                  </div>
                  {failureSummary.hasLongDetail ? (
                    <details className="mt-1.5 text-xs">
                      <summary className="w-fit cursor-pointer text-2xs font-medium text-muted-foreground hover:text-foreground">
                        {gt("查看详情")}
                      </summary>
                      <pre className="mt-1.5 max-h-56 overflow-auto rounded-lg border border-border/60 bg-background/80 p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap break-all text-foreground/85">
                        {rawFailureDetail}
                      </pre>
                    </details>
                  ) : null}
                </div>
              ) : null}
              <BotDispatchCards
                environmentId={primaryEnvironmentId}
                sourceKind="bot"
                messageId={msg.id}
                sourceId={bot.id}
                sessionId={activeSessionId}
              />
              {growthNotices}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function BotWorkspacePanel({
  botId,
  environmentId,
  sessionId,
  collaborationId,
  initialInspectorOpen = false,
}: {
  readonly botId: BotId;
  readonly environmentId?: EnvironmentId | undefined;
  readonly sessionId?: BotSessionId | undefined;
  readonly collaborationId?: string | undefined;
  readonly initialInspectorOpen?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const { copyToClipboard } = useCopyToClipboard();
  const localEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironmentId = environmentId ?? localEnvironmentId;
  const activeEnvironment = useEnvironment(primaryEnvironmentId);
  const {
    bots,
    dispatches,
    loaded: directoryLoaded = true,
  } = useBotDirectory(primaryEnvironmentId);
  const projects = useProjects();
  const providers =
    useEnvironmentProviders().get(primaryEnvironmentId ?? ("" as EnvironmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(
    serverEnvironment.settingsValueAtom(primaryEnvironmentId ?? ("" as EnvironmentId)),
  );
  const unifiedSettings = useEnvironmentSettings(primaryEnvironmentId ?? ("" as EnvironmentId));

  const keybindings = useAtomValue(primaryServerKeybindingsAtom);

  const canArchive = useAtomValue(
    serverEnvironment.setBotConversationArchived.permissionAtom(primaryEnvironmentId),
  );
  const canUpdateGrowth = useAtomValue(
    serverEnvironment.upsertBotMemory.permissionAtom(primaryEnvironmentId),
  );
  const canSendBotMessage = useAtomValue(
    serverEnvironment.sendBotMessage.permissionAtom(primaryEnvironmentId),
  );
  const canInterruptBotSession = useAtomValue(
    serverEnvironment.interruptBotSession.permissionAtom(primaryEnvironmentId),
  );
  const canOperateBot = canSendBotMessage;

  const sendMessage = useAtomCommand(serverEnvironment.sendBotMessage);
  const interruptSession = useAtomCommand(serverEnvironment.interruptBotSession);
  const updateQueuedMessage = useAtomCommand(serverEnvironment.updateBotQueuedMessage);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);
  const renameSession = useAtomCommand(serverEnvironment.renameBotSession);
  const deleteSession = useAtomCommand(serverEnvironment.deleteBotSession);
  const setConversationArchived = useAtomCommand(serverEnvironment.setBotConversationArchived);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const saveMemory = useAtomCommand(serverEnvironment.upsertBotMemory);
  const readEvolution = useAtomCommand(serverEnvironment.getBotEvolutionEvent);
  const revertEvolution = useAtomCommand(serverEnvironment.revertBotEvolution);
  const reflect = useAtomCommand(serverEnvironment.triggerBotReflection);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const pauseAction = usePauseBotAction({
    environmentId: primaryEnvironmentId,
    dispatches: dispatches ?? [],
    setPaused,
  });
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const clearEvolvedSoul = useAtomCommand(serverEnvironment.clearBotEvolvedSoul);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });

  const [renamingSessionId, setRenamingSessionId] = useState<BotSessionId | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);
  const [allMenuOpen, setAllMenuOpen] = useState(false);
  const [menuSearchQuery, setMenuSearchQuery] = useState("");
  const [archivedMenuExpanded, setArchivedMenuExpanded] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [minimapHasPersistentGutter, setMinimapHasPersistentGutter] = useState(false);
  const [minimapHitStrip, setMinimapHitStrip] = useState({ left: 0, width: 0 });
  const [minimapCurrentIndex, setMinimapCurrentIndex] = useState<number | null>(null);
  const [minimapAtEnd, setMinimapAtEnd] = useState(false);
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>());

  const [drawerOpen, setDrawerOpen] = useState(initialInspectorOpen);
  const [prevInitialInspector, setPrevInitialInspector] = useState(initialInspectorOpen);
  if (initialInspectorOpen !== prevInitialInspector) {
    setPrevInitialInspector(initialInspectorOpen);
    if (initialInspectorOpen) setDrawerOpen(true);
  }

  const [requestedGrowthId, setRequestedGrowthId] = useState<string>();
  const [composerText, setComposerText] = useState("");
  const [stagedImages, setStagedImages] = useState<ReadonlyArray<ComposerImageAttachment>>([]);
  const [preparingImages, setPreparingImages] = useState<ReadonlyArray<BotPreparingImage>>([]);
  const [stagedFiles, setStagedFiles] = useState<ReadonlyArray<ComposerFileAttachment>>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [expandedPreview, setExpandedPreview] = useState<ExpandedImagePreview | null>(null);
  const [previewFile, setPreviewFile] = useState<BotFilePreviewTarget | null>(null);
  const [submittingSessionKey, setSubmittingSessionKey] = useState<string | null>(null);
  const [dispatchingSessionKey, setDispatchingSessionKey] = useState<string | null>(null);
  const [interruptingSessionKey, setInterruptingSessionKey] = useState<string | null>(null);
  const [editingQueuedState, setEditingQueuedState] = useState<EditingBotQueuedState | null>(null);
  const [submittingStartedAt, setSubmittingStartedAt] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingModelLabel, setPendingModelLabel] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptEditorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const queuedRunsControlRef = useRef<BotQueuedRunsControlHandle>(null);
  const timelineWrapperRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const timelineLaneRef = useRef<HTMLDivElement>(null);
  const turnElementMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const minimapRefreshFrameRef = useRef<number | null>(null);
  const pendingPrependAnchorRef = useRef<{
    readonly anchorId: string | null;
    readonly anchorTop: number;
    readonly scrollHeight: number;
    readonly scrollTop: number;
  } | null>(null);
  const lastScrollContextRef = useRef<string>("");
  const dragDepthRef = useRef(0);
  const stagedRef = useRef<{
    images: ReadonlyArray<ComposerImageAttachment>;
    files: ReadonlyArray<ComposerFileAttachment>;
  }>({ images: [], files: [] });
  const cancelledPreparingIdsRef = useRef<Set<string>>(new Set());

  const draftBeforeEditRef = useRef<EditingBotQueuedState["draftBeforeEdit"]>(null);
  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- keep latest draftBeforeEdit snapshot for unmount cleanup
  useEffect(() => {
    draftBeforeEditRef.current = editingQueuedState?.draftBeforeEdit ?? null;
  }, [editingQueuedState]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- mirror staged attachments into a ref for unmount cleanup
  useEffect(() => {
    stagedRef.current = { images: stagedImages, files: stagedFiles };
  }, [stagedImages, stagedFiles]);

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- revoke object URLs, release unsent uploads, and cancel pending minimap frame on unmount
  useEffect(
    () => () => {
      if (minimapRefreshFrameRef.current !== null) {
        cancelAnimationFrame(minimapRefreshFrameRef.current);
        minimapRefreshFrameRef.current = null;
      }
      for (const image of stagedRef.current.images) {
        URL.revokeObjectURL(image.previewUrl);
        releaseAttachmentUpload(image.id);
      }
      for (const file of stagedRef.current.files) {
        releaseAttachmentUpload(file.id);
      }
      if (draftBeforeEditRef.current) {
        for (const image of draftBeforeEditRef.current.images) {
          URL.revokeObjectURL(image.previewUrl);
          releaseAttachmentUpload(image.id);
        }
        for (const file of draftBeforeEditRef.current.files) {
          releaseAttachmentUpload(file.id);
        }
      }
    },
    [],
  );

  const bot = bots.find((b) => b.id === botId);
  const botDispatches = dispatches?.filter((dispatch) => dispatch.botId === botId) ?? [];
  const defaultSessionTitle = gt("主对话");
  const sessions = bot ? botDirectSessions(bot, defaultSessionTitle) : [];
  const conversations = botConversationList(sessions, botDispatches);
  const activeConversations = conversations.filter((entry) => !botConversationArchived(entry));
  const archivedConversations = conversations.filter(botConversationArchived);

  // header-bot-tab toggles the inspector drawer; main chat gets an on-demand fixed tab in the strip
  const activeDirectSessions = sessions
    .filter((session) => !session.archivedAt)
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const mainSessionId = activeDirectSessions[0]?.id;
  const sideSessions = activeDirectSessions.slice(1);

  const activeCollaborations = activeConversations.filter(
    (entry): entry is Extract<BotConversation, { kind: "collaboration" }> =>
      entry.kind === "collaboration",
  );

  const selectedConversation =
    conversations.find((entry) =>
      collaborationId
        ? entry.kind === "collaboration" && entry.id === collaborationId
        : entry.kind === "direct" && entry.id === sessionId,
    ) ??
    (mainSessionId
      ? activeConversations.find((entry) => entry.kind === "direct" && entry.id === mainSessionId)
      : undefined) ??
    activeConversations[0];

  const activeSession =
    selectedConversation?.kind === "direct" ? selectedConversation.session : undefined;
  const collaboration =
    selectedConversation?.kind === "collaboration" ? selectedConversation : undefined;
  const isMainChatSelected = Boolean(activeSession && activeSession.id === mainSessionId);
  const showMainTab =
    Boolean(mainSessionId) &&
    (sideSessions.length > 0 ||
      collaboration !== undefined ||
      activeSession?.archivedAt !== undefined);

  const hasBot = Boolean(bot);
  const hasDispatches = dispatches !== undefined;
  const requestedConversationMatched = collaborationId
    ? conversations.some((entry) => entry.kind === "collaboration" && entry.id === collaborationId)
    : sessionId
      ? conversations.some((entry) => entry.kind === "direct" && entry.id === sessionId)
      : true;
  const activeConversationMemoryId =
    selectedConversation && !botConversationArchived(selectedConversation)
      ? selectedConversation.id
      : undefined;
  const activeConversationMemoryKind = selectedConversation?.kind;
  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- persist active non-archived conversation to localStorage for sidebar click recall
  useEffect(() => {
    if (
      !directoryLoaded ||
      !primaryEnvironmentId ||
      !hasBot ||
      (collaborationId !== undefined && !hasDispatches) ||
      !requestedConversationMatched ||
      !activeConversationMemoryId ||
      !activeConversationMemoryKind
    ) {
      return;
    }
    setBotLastConversation(
      primaryEnvironmentId,
      botId,
      activeConversationMemoryKind === "direct"
        ? { kind: "direct", sessionId: activeConversationMemoryId }
        : { kind: "collaboration", collaborationId: activeConversationMemoryId },
    );
  }, [
    directoryLoaded,
    primaryEnvironmentId,
    hasBot,
    collaborationId,
    hasDispatches,
    requestedConversationMatched,
    botId,
    activeConversationMemoryKind,
    activeConversationMemoryId,
  ]);

  const latestActivityAt = selectedConversation?.updatedAt;
  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- mark active bot conversation read when opened or receiving live messages while focused
  useEffect(() => {
    if (!requestedConversationMatched || !activeConversationMemoryId || !latestActivityAt) return;
    markBotRead(botId, latestActivityAt, activeConversationMemoryId);
  }, [botId, requestedConversationMatched, activeConversationMemoryId, latestActivityAt]);

  const currentSessionKey = activeSession ? `${botId}:${activeSession.id}` : null;
  const visibleMessages =
    activeSession?.messages.filter((msg) => msg.dispatchId === undefined) ?? [];
  const runningReplyMessage = visibleMessages.find((msg) => msg.status === "running");
  const hasRunningReply = runningReplyMessage !== undefined;
  const isSubmittingCurrentSession =
    currentSessionKey !== null && submittingSessionKey === currentSessionKey;
  const isDispatchingCurrentSession =
    currentSessionKey !== null && dispatchingSessionKey === currentSessionKey;
  const isStoppingCurrentSession =
    currentSessionKey !== null && interruptingSessionKey === currentSessionKey;
  const isSessionBusy = hasRunningReply || isSubmittingCurrentSession;
  const sessionQueuedMessages = activeSession?.queuedMessages ?? [];
  const composerQueueNotices = bot
    ? getBotComposerQueueNotices({
        bots,
        dispatches: dispatches ?? [],
        mentionedBotIds: selectedBotMentions(composerText, bots).map((mention) => mention.botId),
        activeBotId: bot.id,
        ...(activeSession?.id ? { activeSessionId: activeSession.id } : {}),
      })
    : [];

  const activeEditingQueued =
    editingQueuedState !== null && editingQueuedState.sessionKey === currentSessionKey
      ? editingQueuedState
      : null;
  const activeEditingExists =
    activeEditingQueued !== null &&
    sessionQueuedMessages.some((candidate) => candidate.id === activeEditingQueued.item.id);
  if (activeEditingQueued !== null && activeSession && !activeEditingExists) {
    const hydratedOriginal = hydrateBotMentionsInText(
      activeEditingQueued.item.text,
      activeEditingQueued.item.mentions,
      bots,
    );
    setEditingQueuedState(null);
    if (
      composerText === hydratedOriginal &&
      stagedImages.length === 0 &&
      stagedFiles.length === 0
    ) {
      setComposerText(activeEditingQueued.draftBeforeEdit?.text ?? "");
      if (activeEditingQueued.draftBeforeEdit) {
        setStagedImages(activeEditingQueued.draftBeforeEdit.images);
        setStagedFiles(activeEditingQueued.draftBeforeEdit.files);
      }
    } else if (activeEditingQueued.draftBeforeEdit) {
      for (const image of activeEditingQueued.draftBeforeEdit.images) {
        URL.revokeObjectURL(image.previewUrl);
        releaseAttachmentUpload(image.id);
      }
      for (const file of activeEditingQueued.draftBeforeEdit.files) {
        releaseAttachmentUpload(file.id);
      }
    }
  }

  const latestTimelineMessage = visibleMessages.at(-1);
  const scrollContextKey = `${botId}:${activeSession?.id ?? collaboration?.id ?? "none"}`;
  const totalTimelineItems = collaboration
    ? collaboration.dispatches.length
    : visibleMessages.length;

  const [historyWindow, setHistoryWindow] = useState<BotHistoryWindowState>(() => ({
    contextKey: scrollContextKey,
    extraCount: 0,
    prevTotal: totalTimelineItems,
  }));
  const syncedHistoryWindow = syncBotHistoryWindowState(
    historyWindow,
    scrollContextKey,
    totalTimelineItems,
  );
  if (syncedHistoryWindow !== historyWindow) {
    setHistoryWindow(syncedHistoryWindow);
  }

  const [scrollStateContext, setScrollStateContext] = useState(scrollContextKey);
  if (scrollStateContext !== scrollContextKey) {
    setScrollStateContext(scrollContextKey);
    setShowScrollToBottom(false);
    setMinimapCurrentIndex(null);
    setMinimapAtEnd(false);
    if (editingQueuedState !== null) {
      for (const image of stagedImages) {
        URL.revokeObjectURL(image.previewUrl);
        releaseAttachmentUpload(image.id);
      }
      for (const file of stagedFiles) {
        releaseAttachmentUpload(file.id);
      }
      const restored = editingQueuedState.draftBeforeEdit;
      setStagedImages(restored ? restored.images : []);
      setStagedFiles(restored ? restored.files : []);
      setComposerText(restored ? restored.text : "");
      setEditingQueuedState(null);
    }
  }

  const { visibleItems: renderedMessages, hiddenCount: hiddenMessagesCount } = collaboration
    ? { visibleItems: [] as typeof visibleMessages, hiddenCount: 0 }
    : sliceBotTimelineWindow(visibleMessages, syncedHistoryWindow.extraCount);
  const { visibleItems: renderedDispatches, hiddenCount: hiddenDispatchesCount } = collaboration
    ? sliceBotTimelineWindow(collaboration.dispatches, syncedHistoryWindow.extraCount)
    : { visibleItems: [], hiddenCount: 0 };
  const hiddenHistoryCount = collaboration ? hiddenDispatchesCount : hiddenMessagesCount;

  const minimapItems = collaboration
    ? deriveBotCollaborationMinimapItems(renderedDispatches)
    : deriveBotDirectMinimapItems(
        renderedMessages,
        (attachments) => formatBotAttachmentPreviewText(attachments, gt) ?? undefined,
      );

  const updateScrollToBottomState = useStableCallback(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const nextShow = el.scrollHeight - el.scrollTop - el.clientHeight >= 140;
    setShowScrollToBottom((current) => (current === nextShow ? current : nextShow));
  });

  const measureBotTimelineGutter = useStableCallback(() => {
    const wrapper = timelineWrapperRef.current;
    const lane = timelineLaneRef.current;
    if (!wrapper || !lane) return;
    const sideGutter = lane.getBoundingClientRect().left - wrapper.getBoundingClientRect().left;
    const nextHasPersistentGutter = resolveTimelineMinimapHasPersistentGutter(sideGutter);
    setMinimapHasPersistentGutter((current) =>
      current === nextHasPersistentGutter ? current : nextHasPersistentGutter,
    );
    const nextHitStrip = resolveTimelineMinimapHitStrip(sideGutter);
    setMinimapHitStrip((current) =>
      current.left === nextHitStrip.left && current.width === nextHitStrip.width
        ? current
        : nextHitStrip,
    );
  });

  const refreshMinimap = useStableCallback(() => {
    const scroller = timelineScrollRef.current;
    if (!scroller || minimapItems.length === 0) {
      setMinimapCurrentIndex((current) => (current === null ? current : null));
      setMinimapAtEnd((current) => (current === false ? current : false));
      return;
    }
    const viewportRect = scroller.getBoundingClientRect();
    const laneBottom =
      timelineLaneRef.current?.getBoundingClientRect().bottom ?? viewportRect.bottom;
    const stripsInView = new Map<HTMLSpanElement, boolean>();
    const turnTops: number[] = [];

    for (let index = 0; index < minimapItems.length; index += 1) {
      const item = minimapItems[index]!;
      const el = turnElementMapRef.current.get(item.id);
      if (!el) {
        turnTops.push(Number.POSITIVE_INFINITY);
        continue;
      }
      const top = el.getBoundingClientRect().top;
      turnTops.push(top);
      const nextItem = minimapItems[index + 1];
      const nextEl = nextItem ? turnElementMapRef.current.get(nextItem.id) : undefined;
      const bottom = nextEl ? nextEl.getBoundingClientRect().top : laneBottom;
      const inView = top < viewportRect.bottom && bottom > viewportRect.top;
      const strip = minimapStripMap.get(item.id);
      if (strip) {
        stripsInView.set(strip, inView || stripsInView.get(strip) === true);
      }
    }

    for (const [strip, inView] of stripsInView) {
      const next = inView ? "true" : "false";
      if (strip.dataset.inView !== next) {
        strip.dataset.inView = next;
      }
    }

    const insetTop = viewportRect.top + TIMELINE_MINIMAP_TARGET_OFFSET + 1;
    let precedingIndex: number | null = null;
    let nextCurrentIndex: number | null = null;
    for (let index = 0; index < turnTops.length; index += 1) {
      const top = turnTops[index]!;
      if (!Number.isFinite(top)) continue;
      if (top >= insetTop) {
        nextCurrentIndex = top < viewportRect.bottom ? index : precedingIndex;
        break;
      }
      precedingIndex = index;
      nextCurrentIndex = precedingIndex;
    }

    setMinimapCurrentIndex((current) =>
      current === nextCurrentIndex ? current : nextCurrentIndex,
    );
    const isAtExactEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 1;
    setMinimapAtEnd((current) => (current === isAtExactEnd ? current : isAtExactEnd));
  });

  const scheduleMinimapRefresh = useStableCallback(() => {
    if (minimapRefreshFrameRef.current !== null) return;
    minimapRefreshFrameRef.current = requestAnimationFrame(() => {
      minimapRefreshFrameRef.current = null;
      refreshMinimap();
    });
  });

  const attachTimelineWrapper = useStableCallback((node: HTMLDivElement | null) => {
    timelineWrapperRef.current = node;
    if (!node) return;
    measureBotTimelineGutter();
    scheduleMinimapRefresh();
    return observeResize(node, () => {
      measureBotTimelineGutter();
      updateScrollToBottomState();
      scheduleMinimapRefresh();
    });
  });

  const attachTimelineLane = useStableCallback((node: HTMLDivElement | null) => {
    timelineLaneRef.current = node;
    if (!node) return;
    measureBotTimelineGutter();
    scheduleMinimapRefresh();
    return observeResize(node, () => {
      measureBotTimelineGutter();
      updateScrollToBottomState();
      scheduleMinimapRefresh();
    });
  });

  const firstRenderedItemId = collaboration ? renderedDispatches[0]?.id : renderedMessages[0]?.id;

  const queuedActivitySignature = sessionQueuedMessages
    .map((item) => `${item.id}:${item.held ? 1 : 0}:${item.updatedAt ?? item.createdAt}`)
    .join(",");
  const scrollActivitySignature = collaboration
    ? `${collaboration.dispatches.length}:${collaboration.dispatches.at(-1)?.streamingText?.length ?? 0}:${collaboration.dispatches.at(-1)?.turnItems?.length ?? 0}`
    : `${visibleMessages.length}:${latestTimelineMessage?.id ?? ""}:${latestTimelineMessage?.text.length ?? 0}:${latestTimelineMessage?.turnItems?.length ?? 0}:${latestTimelineMessage?.status ?? ""}:${isSubmittingCurrentSession ? 1 : 0}:${queuedActivitySignature}`;
  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- restores prepend reading anchor before paint or follows live tail on conversation switch / near-bottom updates
  useLayoutEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const pendingAnchor = pendingPrependAnchorRef.current;
    const switched = lastScrollContextRef.current !== scrollContextKey;
    lastScrollContextRef.current = scrollContextKey;

    if (switched) {
      pendingPrependAnchorRef.current = null;
      el.scrollTop = el.scrollHeight;
      updateScrollToBottomState();
      scheduleMinimapRefresh();
      return;
    }

    if (pendingAnchor) {
      pendingPrependAnchorRef.current = null;
      const targetAnchorId = pendingAnchor.anchorId ?? firstRenderedItemId ?? null;
      let anchorEl: HTMLElement | null = null;
      if (targetAnchorId) {
        for (const item of el.querySelectorAll<HTMLElement>("[data-bot-timeline-item-id]")) {
          if (item.dataset.botTimelineItemId === targetAnchorId) {
            anchorEl = item;
            break;
          }
        }
      }
      if (anchorEl) {
        const delta =
          anchorEl.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          pendingAnchor.anchorTop;
        if (Math.abs(delta) > 0.5) {
          el.scrollTop += delta;
        }
      } else {
        const heightDiff = el.scrollHeight - pendingAnchor.scrollHeight;
        if (heightDiff > 0) {
          el.scrollTop = pendingAnchor.scrollTop + heightDiff;
        }
      }
      updateScrollToBottomState();
      scheduleMinimapRefresh();
      return;
    }

    if (!scrollActivitySignature) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
    updateScrollToBottomState();
    scheduleMinimapRefresh();
  }, [
    scrollContextKey,
    scrollActivitySignature,
    firstRenderedItemId,
    scheduleMinimapRefresh,
    updateScrollToBottomState,
  ]);

  const projectNames = new Map(
    projects
      .filter((project) => project.environmentId === primaryEnvironmentId)
      .map((project) => [project.id, project.title]),
  );
  const collaborationFallback = {
    project: gt("项目"),
    bot: gt("Bot"),
    title: gt("协作会话"),
    taskTitle: gt("协作任务"),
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

  const interruptCurrentSession = useStableCallback(async () => {
    if (
      !primaryEnvironmentId ||
      !bot ||
      !activeSession ||
      !canInterruptBotSession ||
      !currentSessionKey
    ) {
      return;
    }
    const targetSessionKey = currentSessionKey;
    if (interruptingSessionKey === targetSessionKey) return;
    setSendError(null);
    setInterruptingSessionKey(targetSessionKey);
    const result = await interruptSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId: activeSession.id },
    });
    setInterruptingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const description =
        error instanceof Error
          ? (thrownErrorMessage(error, messages) ?? error.message)
          : gt("停止失败，请检查连接后重试。");
      setSendError(description);
    }
  });

  const handleShortcutStop = useStableCallback((event: KeyboardEvent) => {
    if (!canCompose || !bot || bot.paused || !isSessionBusy || !canInterruptBotSession) {
      return false;
    }
    if (!event.repeat) void interruptCurrentSession();
    return true;
  });
  const handleShortcutSteerQueued = useStableCallback((event: KeyboardEvent) => {
    if (!canCompose || !bot || bot.paused || !canOperateBot) return false;
    return queuedRunsControlRef.current?.steerNext(event.repeat) === true;
  });
  const handleShortcutEditQueued = useStableCallback((event: KeyboardEvent) => {
    if (!canCompose || !bot || bot.paused || !canOperateBot) return false;
    const range = promptEditorRef.current?.readSelectionRange();
    if (!range || range.start !== 0 || range.end !== 0) return false;
    return queuedRunsControlRef.current?.editLatest(event.repeat) === true;
  });
  const canRunBotShortcuts = useStableCallback(() => canCompose && Boolean(bot) && !bot?.paused);
  const readBotShortcutContext = useStableCallback(() => ({
    composerFocus: Boolean(document.activeElement?.closest('[data-bot-composer-root="true"]')),
    turnRunning: isSessionBusy,
  }));

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- register active bot chat shortcuts with the global shortcut dispatcher
  useEffect(
    () =>
      registerCommands(
        {
          "thread.stop": handleShortcutStop,
          "thread.steerQueuedMessage": handleShortcutSteerQueued,
          "thread.editQueuedMessage": handleShortcutEditQueued,
        },
        {
          when: canRunBotShortcuts,
          context: readBotShortcutContext,
        },
      ),
    [
      canRunBotShortcuts,
      handleShortcutEditQueued,
      handleShortcutSteerQueued,
      handleShortcutStop,
      readBotShortcutContext,
    ],
  );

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

  const effectiveServerSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const modelEntries = providerInstanceEntriesFor(providers, effectiveServerSettings, null);
  const currentPrimaryRef = decodeModelRef(bot.primaryModel, modelEntries);
  const primaryModelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    currentPrimaryRef.instanceId,
    currentPrimaryRef.model,
  );

  const isRunningDispatch = botDispatches.some((entry) => entry.status === "running");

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
    if (!canCompose || incomingFiles.length === 0 || bot.paused) return;
    setSendError(null);

    let reservedCount =
      (activeEditingQueued?.existingAttachments.length ?? 0) +
      stagedRef.current.images.length +
      stagedRef.current.files.length +
      preparingImages.length;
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
    if (primaryEnvironmentId && bot) {
      if (search.collaborationId) {
        const isArchived = archivedConversations.some(
          (entry) => entry.kind === "collaboration" && entry.id === search.collaborationId,
        );
        if (!isArchived) {
          setBotLastConversation(primaryEnvironmentId, bot.id, {
            kind: "collaboration",
            collaborationId: search.collaborationId,
          });
        }
      } else if (search.sessionId) {
        const isArchived = archivedConversations.some(
          (entry) => entry.kind === "direct" && entry.id === search.sessionId,
        );
        if (!isArchived) {
          setBotLastConversation(primaryEnvironmentId, bot.id, {
            kind: "direct",
            sessionId: search.sessionId,
          });
        }
      }
    }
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
      const fallback =
        (mainSessionId
          ? activeConversations.find(
              (candidate) => candidate.kind === "direct" && candidate.id === mainSessionId,
            )
          : undefined) ?? activeConversations.find((candidate) => candidate !== entry);
      selectConversation(botConversationSearch(fallback));
    } else if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: archived ? gt("归档失败") : gt("恢复归档失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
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

  const handleDeleteSession = async (targetSessionId: BotSessionId) => {
    if (sessionBusy) return;
    setSessionBusy(true);
    setSendError(null);
    const result = await deleteSession({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id, sessionId: targetSessionId },
    });
    if (result._tag === "Success") {
      if (activeSession?.id === targetSessionId) {
        selectConversation(
          botConversationSearch(
            activeConversations.find(
              (entry) => entry.kind !== "direct" || entry.id !== targetSessionId,
            ),
          ),
        );
      }
      if (renamingSessionId === targetSessionId) {
        setRenamingSessionId(null);
      }
    }
    setSessionBusy(false);
  };

  const releaseStagedDraftAttachments = (
    images: ReadonlyArray<ComposerImageAttachment>,
    files: ReadonlyArray<ComposerFileAttachment>,
  ) => {
    for (const image of images) {
      URL.revokeObjectURL(image.previewUrl);
      releaseAttachmentUpload(image.id);
    }
    for (const file of files) {
      releaseAttachmentUpload(file.id);
    }
  };

  const handleBeginEditQueuedMessage = (item: BotQueuedMessage) => {
    if (!activeSession || !currentSessionKey || !canOperateBot || bot.paused) return;
    if (item.role === "system") return;
    if (activeEditingQueued?.item.id === item.id) {
      window.setTimeout(() => promptEditorRef.current?.focus(), 0);
      return;
    }
    const existingDraft =
      activeEditingQueued !== null
        ? activeEditingQueued.draftBeforeEdit
        : composerText.trim().length > 0 ||
            stagedRef.current.images.length > 0 ||
            stagedRef.current.files.length > 0
          ? {
              text: composerText,
              images: stagedRef.current.images,
              files: stagedRef.current.files,
            }
          : null;
    if (activeEditingQueued !== null) {
      releaseStagedDraftAttachments(stagedRef.current.images, stagedRef.current.files);
    }
    const hydrated = hydrateBotMentionsInText(item.text, item.mentions, bots);
    setEditingQueuedState({
      sessionKey: currentSessionKey,
      item,
      existingAttachments: item.attachments ?? [],
      draftBeforeEdit: existingDraft,
    });
    syncStagedImages(() => []);
    syncStagedFiles(() => []);
    setComposerText(hydrated);
    setSendError(null);
    window.setTimeout(() => promptEditorRef.current?.focus(), 0);
  };

  const handleCancelEditQueuedMessage = () => {
    if (!activeEditingQueued) return;
    releaseStagedDraftAttachments(stagedRef.current.images, stagedRef.current.files);
    const restored = activeEditingQueued.draftBeforeEdit;
    syncStagedImages(() => (restored ? restored.images : []));
    syncStagedFiles(() => (restored ? restored.files : []));
    setComposerText(restored ? restored.text : "");
    setEditingQueuedState(null);
    setSendError(null);
    window.setTimeout(() => promptEditorRef.current?.focus(), 0);
  };

  const handleSaveQueuedEdit = async () => {
    if (!activeSession || !currentSessionKey || !activeEditingQueued || !canOperateBot) return;
    if (activeEditingQueued.item.role === "system") return;
    if (bot.paused || preparingImages.length > 0 || isDispatchingCurrentSession) return;
    const rawSource = composerText;
    const text = botMentionsAsText(rawSource).trim();
    const mentions = selectedBotMentions(rawSource, bots);
    if (mentions.length > 8) {
      setSendError(gt("一条消息最多可提及 8 个 Bot。"));
      return;
    }
    const existingAttachments = activeEditingQueued.existingAttachments;
    const imagesSnapshot = stagedRef.current.images;
    const filesSnapshot = stagedRef.current.files;
    const allStaged: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment> = [
      ...imagesSnapshot,
      ...filesSnapshot,
    ];
    if (!text && existingAttachments.length === 0 && allStaged.length === 0) {
      return;
    }
    if (existingAttachments.length + allStaged.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      setSendError(
        gt("每条消息最多可添加 {max} 个附件。", { max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }),
      );
      return;
    }

    const targetBotId = bot.id;
    const targetSessionId = activeSession.id;
    const targetSessionKey = currentSessionKey;
    setSendError(null);
    setDispatchingSessionKey(targetSessionKey);

    let uploadedNew: ReturnType<typeof getUploadedAttachments> = [];
    if (allStaged.length > 0) {
      await awaitAttachmentUploads(allStaged.map((item) => item.id));
      await refreshExpiredAttachmentUploads({
        environmentId: primaryEnvironmentId,
        images: allStaged,
      });
      uploadedNew = getUploadedAttachments({
        environmentId: primaryEnvironmentId,
        images: allStaged,
      });
      if (uploadedNew === null) {
        setSendError(gt("部分附件上传失败，请重试或移除后再发送。"));
        setDispatchingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
        return;
      }
    }

    const combinedAttachments = [...existingAttachments, ...uploadedNew];
    const result = await updateQueuedMessage({
      environmentId: primaryEnvironmentId,
      input: {
        botId: targetBotId,
        sessionId: targetSessionId,
        queuedMessageId: activeEditingQueued.item.id,
        text,
        attachments: combinedAttachments,
        ...(mentions.length > 0 ? { mentions } : {}),
      },
    });
    setDispatchingSessionKey((prev) => (prev === targetSessionKey ? null : prev));

    if (result._tag !== "Success") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        const description =
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("更新排队消息失败，请重试。");
        setSendError(description);
        toastManager.add({
          type: "error",
          title: gt("Queued message not updated"),
          description,
        });
      }
      return;
    }

    releaseStagedDraftAttachments(imagesSnapshot, filesSnapshot);
    const restored = activeEditingQueued.draftBeforeEdit;
    syncStagedImages(() => (restored ? restored.images : []));
    syncStagedFiles(() => (restored ? restored.files : []));
    setComposerText(restored ? restored.text : "");
    setEditingQueuedState(null);
    window.setTimeout(() => promptEditorRef.current?.focus(), 0);
  };

  const sendTextPayload = async (overrideText?: string, intent?: ComposerSubmissionIntent) => {
    if (!activeSession || !canCompose || !canOperateBot) return;
    const usingOverride = overrideText !== undefined;
    if (!usingOverride && activeEditingQueued !== null) {
      await handleSaveQueuedEdit();
      return;
    }
    const rawSource = overrideText ?? composerText;
    const text = botMentionsAsText(rawSource).trim();
    const imagesSnapshot = usingOverride ? [] : stagedRef.current.images;
    const filesSnapshot = usingOverride ? [] : stagedRef.current.files;
    const allStaged: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment> = [
      ...imagesSnapshot,
      ...filesSnapshot,
    ];
    if (
      (!text && allStaged.length === 0) ||
      bot.paused ||
      (!usingOverride && (preparingImages.length > 0 || isDispatchingCurrentSession))
    ) {
      return;
    }
    if (usingOverride && isSessionBusy) {
      return;
    }
    const mentions = usingOverride ? [] : selectedBotMentions(rawSource, bots);
    if (mentions.length > 8) {
      setSendError(gt("一条消息最多可提及 8 个 Bot。"));
      return;
    }
    const targetBotId = bot.id;
    const targetSessionId = activeSession.id;
    const targetSessionKey = `${targetBotId}:${targetSessionId}`;
    const wasRunning = isSessionBusy;
    const resolvedRunningMode =
      wasRunning && mentions.length === 0
        ? resolveComposerDispatchMode({
            running: true,
            activeTurnDefault: unifiedSettings.followUpBehavior,
            canSteer: true,
            alternateModifier: intent === "alternate",
          })
        : null;
    const dispatchMode: "auto" | "queue" | "steer" =
      !wasRunning || mentions.length > 0
        ? "auto"
        : resolvedRunningMode === "steer"
          ? "steer"
          : "queue";

    setSendError(null);
    setDispatchingSessionKey(targetSessionKey);
    if (!wasRunning && mentions.length === 0) {
      setSubmittingSessionKey(targetSessionKey);
      setSubmittingStartedAt(new Date().toISOString());
    }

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
        setDispatchingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
        setSubmittingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
        return;
      }
    }

    if (!usingOverride) {
      setComposerText("");
      if (imagesSnapshot.length > 0 || filesSnapshot.length > 0) {
        const sentImageIds = new Set(imagesSnapshot.map((item) => item.id));
        const sentFileIds = new Set(filesSnapshot.map((item) => item.id));
        releaseStagedDraftAttachments(imagesSnapshot, filesSnapshot);
        syncStagedImages((prev) => prev.filter((item) => !sentImageIds.has(item.id)));
        syncStagedFiles((prev) => prev.filter((item) => !sentFileIds.has(item.id)));
      }
    }

    const result = await sendMessage({
      environmentId: primaryEnvironmentId,
      input: {
        botId: targetBotId,
        sessionId: targetSessionId,
        text,
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        ...(mentions.length ? { mentions } : {}),
        ...(dispatchMode === "auto" ? {} : { dispatchMode }),
        waitForCompletion: false,
      },
    });
    if (result._tag !== "Success") {
      setSendError(gt("发送失败，请检查连接后重试。"));
      if (!usingOverride && allStaged.length === 0) {
        setComposerText((prev) => (prev.trim().length === 0 ? rawSource : prev));
      }
    }
    setDispatchingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
    setSubmittingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
    setPendingModelLabel(null);
  };

  const handleComposerSubmit = (intent?: ComposerSubmissionIntent) =>
    sendTextPayload(undefined, intent);

  const handleRetryFailedMessage = async (targetUserMsg: BotChatMessage) => {
    if (
      !activeSession ||
      !canCompose ||
      !canOperateBot ||
      bot.paused ||
      isSessionBusy ||
      isDispatchingCurrentSession
    ) {
      return;
    }
    const text = targetUserMsg.text.trim();
    const attachments = targetUserMsg.attachments ?? [];
    if (!text && attachments.length === 0) return;

    const targetSessionKey = `${bot.id}:${activeSession.id}`;
    setSendError(null);
    setDispatchingSessionKey(targetSessionKey);
    setSubmittingSessionKey(targetSessionKey);
    setSubmittingStartedAt(new Date().toISOString());
    const result = await sendMessage({
      environmentId: primaryEnvironmentId,
      input: {
        botId: bot.id,
        sessionId: activeSession.id,
        text,
        ...(attachments.length > 0 ? { attachments } : {}),
        waitForCompletion: false,
      },
    });
    if (result._tag !== "Success") {
      setSendError(gt("重试失败，请检查连接后重试。"));
    }
    setDispatchingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
    setSubmittingSessionKey((prev) => (prev === targetSessionKey ? null : prev));
    setPendingModelLabel(null);
  };

  const handleUpdateBot = async (input: BotUpsertInput): Promise<boolean> => {
    const result = await upsertBot({ environmentId: primaryEnvironmentId, input });
    return result._tag === "Success";
  };

  const handleInlinePrimaryModelChange = async (
    instanceId: Parameters<typeof encodeModelRef>[0],
    model: string,
  ) => {
    const nextRef = encodeModelRef(instanceId, model);
    if (!nextRef || nextRef === bot.primaryModel) return;
    if (isSessionBusy || isRunningDispatch) {
      setPendingModelLabel(model);
    }
    await handleUpdateBot(buildBotUpsertInput(bot, { primaryModel: nextRef }));
  };

  const handleInlinePrimaryModelOptionsChange = async (
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    const normalized = nextOptions && nextOptions.length > 0 ? nextOptions : null;
    await handleUpdateBot(buildBotUpsertInput(bot, { primaryModelOptions: normalized }));
  };

  const activeModelEntry =
    modelEntries.find((entry) => entry.instanceId === currentPrimaryRef.instanceId) ?? null;
  const activeProviderModels = activeModelEntry?.models ?? [];
  const activeModelCaps = activeModelEntry
    ? getProviderModelCapabilities(
        activeProviderModels,
        currentPrimaryRef.model,
        activeModelEntry.driverKind,
      )
    : null;
  const effectivePrimaryModelOptions = activeModelCaps
    ? withImplicitFastModeDefault(activeModelCaps, bot.primaryModelOptions)
    : bot.primaryModelOptions;
  const botTraitsInput: TraitsSelectionInput | null = activeModelEntry
    ? {
        provider: activeModelEntry.driverKind,
        instanceId: activeModelEntry.instanceId,
        model: currentPrimaryRef.model,
        models: activeProviderModels,
        modelOptions: effectivePrimaryModelOptions,
        promptUltrathink: readPromptUltrathink(composerText),
        onPromptEdit: (edit) => setComposerText((prev) => edit(prev)),
        onModelOptionsChange: (nextOptions) =>
          void handleInlinePrimaryModelOptionsChange(nextOptions),
      }
    : null;
  const primaryModelEffort = describeComposerEffort(
    botTraitsInput,
    unifiedSettings.effortDisplay,
    "sm",
    messages,
  );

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
  const handleClearEvolvedSoul = async () => {
    const result = await clearEvolvedSoul({
      environmentId: primaryEnvironmentId,
      input: { botId: bot.id },
    });
    return result._tag === "Success";
  };
  const handleDeleteBot = async () => {
    const confirmed = await requestConfirmDialog(
      gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
        name: bot.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    const res = await deleteBot({
      environmentId: primaryEnvironmentId,
      input: { id: bot.id },
    });
    if (res._tag === "Success") {
      setDrawerOpen(false);
      void navigate({ to: "/" });
    }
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

  const hasUserMessages = visibleMessages.some((msg) => msg.role === "user");
  const starterPrompts = resolveBotStarterPrompts(bot);
  const hasAttachments = stagedImages.length > 0 || stagedFiles.length > 0;
  const existingEditAttachments = activeEditingQueued?.existingAttachments ?? [];
  const hasSendableContent =
    composerText.trim().length > 0 ||
    hasAttachments ||
    preparingImages.length > 0 ||
    existingEditAttachments.length > 0;
  const composerMentions = selectedBotMentions(composerText, bots);
  const hasComposerMentions = composerMentions.length > 0;
  const botSendDisabledReason = !canOperateBot
    ? gt("当前连接仅支持只读浏览。")
    : preparingImages.length > 0
      ? gt("正在处理图片附件…")
      : composerMentions.length > 8
        ? gt("一条消息最多可提及 8 个 Bot。")
        : null;
  const queuedEditBlockedReason = preparingImages.length > 0 ? gt("正在处理图片附件…") : null;
  const steerQueuedShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "thread.steerQueuedMessage",
    { context: { terminalFocus: false } },
  );
  const editQueuedShortcutLabel = shortcutLabelForCommand(keybindings, "thread.editQueuedMessage", {
    context: { composerFocus: true },
  });
  const alternateSendShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "composer.sendAlternate",
    {
      context: {
        composerFocus: true,
        draftThreadRoute: false,
        turnRunning: true,
        composerRequiresModifier: composerRequiresModifier(
          unifiedSettings.sendShortcut,
          composerText,
        ),
      },
    },
  );
  const accentColor = resolveBotAccentColor(bot.avatarColor);
  const otherBots = bots.filter((candidate) => candidate.id !== bot.id);
  const todayLabel = gt("今天");
  const yesterdayLabel = gt("昨天");
  const handleCopyMessage = (msgId: string, text: string) => {
    copyToClipboard(text, undefined);
    setCopiedMsgId(msgId);
    window.setTimeout(() => setCopiedMsgId(null), 1500);
  };

  const handleLoadEarlierHistory = () => {
    const scroller = timelineScrollRef.current;
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      let anchorEl: HTMLElement | null = null;
      for (const item of scroller.querySelectorAll<HTMLElement>("[data-bot-timeline-item-id]")) {
        if (item.getBoundingClientRect().bottom > scrollerRect.top) {
          anchorEl = item;
          break;
        }
      }
      pendingPrependAnchorRef.current = {
        anchorId: anchorEl?.dataset.botTimelineItemId ?? null,
        anchorTop: anchorEl ? anchorEl.getBoundingClientRect().top - scrollerRect.top : 0,
        scrollHeight: scroller.scrollHeight,
        scrollTop: scroller.scrollTop,
      };
    }
    setHistoryWindow((current) => ({
      ...current,
      extraCount: current.extraCount + BOT_TIMELINE_WINDOW_STEP,
    }));
  };

  const handleTimelineScroll = () => {
    updateScrollToBottomState();
    scheduleMinimapRefresh();
  };

  const handleScrollToBottom = () => {
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  const handleSelectMinimapItem = (item: TimelineMinimapItem) => {
    const scroller = timelineScrollRef.current;
    const target = turnElementMapRef.current.get(item.id);
    if (!scroller || !target) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetTop = Math.max(
      0,
      scroller.scrollTop + (targetRect.top - scrollerRect.top) - TIMELINE_MINIMAP_TARGET_OFFSET,
    );
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({
      top: targetTop,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  const forwardMinimapWheel = (event: WheelEvent) => {
    const scroller = timelineScrollRef.current;
    if (scroller) forwardWheelToTimeline(event, scroller);
  };

  const visibleSideSessions = selectBotTopSideSessions(sideSessions, [
    activeSession?.id,
    renamingSessionId,
  ]);
  const menuSearchActive = menuSearchQuery.trim().length > 0;
  const mainDisplayLabel = gt("主对话（默认）");
  const filteredDirectSessions = activeDirectSessions.filter((session) => {
    const isMain = session.id === mainSessionId;
    return matchesBotConversationQuery(menuSearchQuery, [
      session.title,
      isMain ? mainDisplayLabel : undefined,
      isMain ? defaultSessionTitle : undefined,
    ]);
  });
  const filteredCollaborations = activeCollaborations
    .map((entry) => ({
      entry,
      labels: botCollaborationLabels(entry, bots, projectNames, collaborationFallback),
    }))
    .filter(({ entry, labels }) =>
      matchesBotConversationQuery(menuSearchQuery, [
        labels.title,
        labels.sourceName,
        entry.latest.summary,
      ]),
    );
  const filteredArchivedConversations = archivedConversations
    .map((entry) => {
      const labels =
        entry.kind === "collaboration"
          ? botCollaborationLabels(entry, bots, projectNames, collaborationFallback)
          : null;
      return {
        entry,
        title: entry.kind === "direct" ? entry.session.title : (labels?.title ?? gt("协作会话")),
        sourceName: labels?.sourceName,
        summary: entry.kind === "collaboration" ? entry.latest.summary : undefined,
      };
    })
    .filter(({ title, sourceName, summary }) =>
      matchesBotConversationQuery(menuSearchQuery, [title, sourceName, summary]),
    );
  const retryUserMessageByReplyId = new Map<string, BotChatMessage>();
  let latestRetryableUserMsg: BotChatMessage | undefined;
  for (const entry of visibleMessages) {
    if (entry.role === "user") {
      latestRetryableUserMsg = entry;
    } else if (entry.role === "system") {
      latestRetryableUserMsg = undefined;
    } else if (entry.role === "bot" && entry.status === "failed" && latestRetryableUserMsg) {
      retryUserMessageByReplyId.set(entry.id, latestRetryableUserMsg);
    }
  }
  const retryDisabledReason = !canOperateBot
    ? gt("当前连接仅支持只读浏览。")
    : bot.paused
      ? gt("Bot 已暂停，恢复后可重试。")
      : isSessionBusy || isDispatchingCurrentSession
        ? gt("当前有回复正在进行，请完成后重试。")
        : null;
  const isRetryDisabled = retryDisabledReason !== null;

  const isArchivedSectionExpanded = menuSearchActive || archivedMenuExpanded;
  const hasAnyMenuMatches =
    filteredDirectSessions.length > 0 ||
    filteredCollaborations.length > 0 ||
    filteredArchivedConversations.length > 0;

  return (
    <SidebarInset
      style={{ "--bot-accent": accentColor } as CSSProperties}
      className="h-dvh min-h-0 flex-row overflow-hidden overscroll-y-none"
    >
      {/* Main Center Stage (Header + Timeline + Composer) */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* Prototype 50px Conversation Header */}
        <WorkspacePageHeader
          electron={isElectron}
          className="h-12.5 justify-between gap-2.5 border-b border-border/70 bg-background px-3.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {/* header-bot-tab: Inspector Toggle */}
            <SharedTooltipTrigger
              render={
                <button
                  type="button"
                  aria-expanded={drawerOpen}
                  onClick={() => setDrawerOpen((prev) => !prev)}
                  className="flex h-8.5 max-w-60 min-w-0 shrink-0 cursor-pointer items-center gap-2 pr-2.5 pl-1.5 text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              label={drawerOpen ? <T>收起右侧 Bot 配置</T> : <T>打开右侧 Bot 配置</T>}
            >
              <BotAvatar
                name={bot.name}
                avatar={bot.avatar}
                avatarColor={bot.avatarColor}
                size="sm"
              />
              <span className="truncate text-sm font-semibold">{bot.name}</span>
              {bot.roleTitle ? (
                <span className="hidden truncate text-2xs font-normal text-muted-foreground sm:inline">
                  {bot.roleTitle}
                </span>
              ) : null}
            </SharedTooltipTrigger>

            <span aria-hidden className="mx-1 h-4.5 w-px shrink-0 bg-border/80" />

            {/* Side Thread Tabs Strip (on-demand fixed main tab + capped recent side threads + active collab/archived) */}
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {showMainTab && mainSessionId ? (
                <button
                  type="button"
                  aria-current={isMainChatSelected ? "page" : undefined}
                  onClick={() => selectConversation({ sessionId: mainSessionId })}
                  className={cn(
                    "flex h-7.5 shrink-0 cursor-pointer items-center rounded-lg px-2.5 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [-webkit-app-region:no-drag]",
                    isMainChatSelected
                      ? "bg-card font-medium text-foreground ring-1 ring-inset ring-border/80"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  {gt("主对话")}
                </button>
              ) : null}

              {visibleSideSessions.map((session) => {
                const isSelected = activeSession?.id === session.id;
                const isRenaming = renamingSessionId === session.id;
                const isEmpty = isBotSessionEmpty(session);

                if (isRenaming) {
                  return (
                    <div
                      key={session.id}
                      className="flex h-7.5 shrink-0 items-center rounded-lg border border-ring bg-card px-2 [-webkit-app-region:no-drag]"
                    >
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
                        className="w-28 bg-transparent text-xs text-foreground outline-none"
                      />
                    </div>
                  );
                }

                return (
                  <div
                    key={session.id}
                    className={cn(
                      "group/tab flex h-7.5 max-w-42 shrink-0 items-center gap-1.5 rounded-lg pr-1.5 pl-2.5 text-xs transition-colors [-webkit-app-region:no-drag]",
                      isSelected
                        ? "bg-card font-medium text-foreground ring-1 ring-inset ring-border/80"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <button
                      type="button"
                      aria-current={isSelected ? "page" : undefined}
                      onClick={() => selectConversation({ sessionId: session.id })}
                      onDoubleClick={() => handleStartRename(session)}
                      className="truncate text-left focus-visible:outline-none"
                    >
                      {session.title}
                    </button>
                    {isEmpty || canArchive
                      ? (() => {
                          const tabArchiveBlocked =
                            !isEmpty &&
                            getBotConversationArchiveBlockReason(
                              {
                                kind: "direct",
                                session,
                                id: session.id,
                                updatedAt: session.updatedAt,
                              },
                              mainSessionId,
                            ) !== null;
                          return (
                            <button
                              type="button"
                              aria-label={
                                isEmpty
                                  ? gt("删除 {title}", { title: session.title })
                                  : gt("归档 {title}", { title: session.title })
                              }
                              disabled={sessionBusy || tabArchiveBlocked}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (isEmpty) {
                                  void handleDeleteSession(session.id);
                                  return;
                                }
                                void handleArchiveConversation({
                                  kind: "direct",
                                  session,
                                  id: session.id,
                                  updatedAt: session.updatedAt,
                                });
                              }}
                              className={cn(
                                "grid size-4 shrink-0 place-items-center rounded-sm text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35",
                                !isSelected &&
                                  "pointer-fine:opacity-0 pointer-fine:group-hover/tab:opacity-100 pointer-fine:group-focus-within/tab:opacity-100",
                              )}
                            >
                              <XIcon className="size-3" />
                            </button>
                          );
                        })()
                      : null}
                  </div>
                );
              })}

              {collaboration ? (
                <div
                  key={collaboration.id}
                  ref={revealCollaborationTab}
                  className="flex h-7.5 max-w-[min(100%,11rem)] shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-input bg-card pr-1.5 pl-2.5 text-xs font-medium text-foreground [-webkit-app-region:no-drag] max-sm:gap-1 max-sm:px-1"
                >
                  <span className="shrink-0 rounded-sm bg-foreground/10 px-1 py-0.5 text-2xs font-medium whitespace-nowrap">
                    {gt("协作")}
                  </span>
                  <span className="min-w-0 truncate">
                    {collaborationLabels?.title ?? gt("协作会话")}
                  </span>
                  {mainSessionId ? (
                    <button
                      type="button"
                      aria-label={gt("关闭协作标签")}
                      onClick={() => selectConversation({ sessionId: mainSessionId })}
                      className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  ) : null}
                </div>
              ) : null}

              {activeSession?.archivedAt ? (
                <div className="flex h-7.5 shrink-0 items-center gap-1 rounded-lg bg-muted px-2.5 text-xs font-medium text-muted-foreground [-webkit-app-region:no-drag]">
                  <ArchiveIcon className="size-3 shrink-0" />
                  <span className="max-w-32 truncate">{activeSession.title}</span>
                </div>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    disabled={sessionBusy}
                    aria-label={gt("新开支线对话")}
                    onClick={() => void handleCreateSession()}
                    className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
                label={<T>新开支线对话</T>}
              >
                <PlusIcon className="size-4" />
              </SharedTooltipTrigger>

              <Menu
                open={allMenuOpen}
                onOpenChange={(open) => {
                  setAllMenuOpen(open);
                  if (!open) {
                    setMenuSearchQuery("");
                    setArchivedMenuExpanded(false);
                  }
                }}
              >
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("全部对话、协作与归档")}
                      className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    />
                  }
                >
                  <ChevronDownIcon className="size-4" />
                </MenuTrigger>
                <MenuPopup align="end" className="w-80">
                  <MenuSearchInput
                    autoFocus
                    value={menuSearchQuery}
                    onChange={(event) => setMenuSearchQuery(event.currentTarget.value)}
                    onClear={() => setMenuSearchQuery("")}
                    clearLabel={gt("清空搜索")}
                    placeholder={gt("搜索对话或协作来源…")}
                    aria-label={gt("搜索对话或协作记录")}
                  />

                  <div className="max-h-[min(22rem,calc(var(--available-height,32rem)-3.75rem))] overflow-y-auto">
                    {menuSearchActive && !hasAnyMenuMatches ? (
                      <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                        {gt("暂无匹配的对话或协作记录")}
                      </div>
                    ) : null}

                    {!menuSearchActive || filteredDirectSessions.length > 0 ? (
                      <MenuGroup>
                        <MenuGroupLabel>{gt("直接对话")}</MenuGroupLabel>
                        {filteredDirectSessions.map((session) => {
                          const isMain = session.id === mainSessionId;
                          const isSelected = activeSession?.id === session.id;
                          const isEmpty = isBotSessionEmpty(session);
                          const directBlockReason = getBotConversationArchiveBlockReason(
                            {
                              kind: "direct",
                              session,
                              id: session.id,
                              updatedAt: session.updatedAt,
                            },
                            mainSessionId,
                          );
                          return (
                            <MenuItem
                              key={session.id}
                              onClick={() => selectConversation({ sessionId: session.id })}
                              className="justify-between"
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-2">
                                <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className={cn("truncate", isSelected && "font-semibold")}>
                                  {isMain &&
                                  (session.title === "默认对话" ||
                                    session.title === "新对话" ||
                                    session.title === "主对话")
                                    ? mainDisplayLabel
                                    : session.title}
                                </span>
                              </span>
                              <span className="ms-2 flex shrink-0 items-center gap-1">
                                {isSelected ? (
                                  <CheckIcon
                                    style={{ color: accentColor }}
                                    className="size-3.5 shrink-0"
                                  />
                                ) : null}
                                <button
                                  type="button"
                                  aria-label={gt("重命名对话")}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setAllMenuOpen(false);
                                    handleStartRename(session);
                                  }}
                                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                                >
                                  <PencilIcon className="size-3" />
                                </button>
                                {!isMain && canArchive && !isEmpty && directBlockReason === null ? (
                                  <button
                                    type="button"
                                    disabled={sessionBusy}
                                    aria-label={gt("归档 {title}", { title: session.title })}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void handleArchiveConversation({
                                        kind: "direct",
                                        session,
                                        id: session.id,
                                        updatedAt: session.updatedAt,
                                      });
                                    }}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                                  >
                                    <ArchiveIcon className="size-3" />
                                  </button>
                                ) : null}
                                {!isMain ? (
                                  <button
                                    type="button"
                                    aria-label={gt("删除对话")}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void handleDeleteSession(session.id);
                                    }}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                                  >
                                    <Trash2Icon className="size-3" />
                                  </button>
                                ) : null}
                              </span>
                            </MenuItem>
                          );
                        })}
                      </MenuGroup>
                    ) : null}

                    {!menuSearchActive || filteredCollaborations.length > 0 ? (
                      <>
                        {!menuSearchActive || filteredDirectSessions.length > 0 ? (
                          <MenuSeparator />
                        ) : null}
                        <MenuGroup>
                          <MenuGroupLabel>{gt("协作记录（只读）")}</MenuGroupLabel>
                          {filteredCollaborations.length > 0 ? (
                            filteredCollaborations.map(({ entry, labels }) => {
                              const needsConfirm = entry.latest.status === "needs_confirmation";
                              const collabBlockReason = getBotConversationArchiveBlockReason(
                                entry,
                                mainSessionId,
                              );
                              return (
                                <MenuItem
                                  key={entry.id}
                                  onClick={() => selectConversation(botConversationSearch(entry))}
                                  className="justify-between"
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-2">
                                    <MessagesSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate">{labels.title}</span>
                                      <span className="block truncate text-2xs text-muted-foreground">
                                        {labels.sourceName} · {formatSessionTime(entry.updatedAt)}
                                      </span>
                                    </span>
                                  </span>
                                  <span className="ms-2 flex shrink-0 items-center gap-1">
                                    <span
                                      className={cn(
                                        "shrink-0 rounded-sm px-1.5 py-0.5 text-3xs font-medium",
                                        needsConfirm
                                          ? "bg-warning/15 text-warning"
                                          : "bg-muted text-muted-foreground",
                                      )}
                                    >
                                      {needsConfirm ? gt("待确认") : gt("协作")}
                                    </span>
                                    {canArchive && collabBlockReason === null ? (
                                      <button
                                        type="button"
                                        disabled={sessionBusy}
                                        aria-label={gt("归档 {title}", { title: labels.title })}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void handleArchiveConversation(entry);
                                        }}
                                        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                                      >
                                        <ArchiveIcon className="size-3" />
                                      </button>
                                    ) : null}
                                  </span>
                                </MenuItem>
                              );
                            })
                          ) : (
                            <div className="px-2.5 py-1.5 text-xs text-muted-foreground/75">
                              {gt("暂无协作记录")}
                            </div>
                          )}
                        </MenuGroup>
                      </>
                    ) : null}

                    {filteredArchivedConversations.length > 0 ? (
                      <>
                        {!menuSearchActive ||
                        filteredDirectSessions.length > 0 ||
                        filteredCollaborations.length > 0 ? (
                          <MenuSeparator />
                        ) : null}
                        <MenuGroup>
                          <button
                            type="button"
                            aria-expanded={isArchivedSectionExpanded}
                            onClick={(event) => {
                              event.stopPropagation();
                              setArchivedMenuExpanded((prev) => !prev);
                            }}
                            className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-left font-medium text-muted-foreground text-xs hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <span>
                              {gt("已归档（{count}）", {
                                count: filteredArchivedConversations.length,
                              })}
                            </span>
                            <ChevronDownIcon
                              aria-hidden="true"
                              className={cn(
                                "size-3.5 shrink-0 transition-transform",
                                !isArchivedSectionExpanded && "-rotate-90",
                              )}
                            />
                          </button>
                          {isArchivedSectionExpanded
                            ? filteredArchivedConversations.map(({ entry, title }) => (
                                <MenuItem
                                  key={entry.id}
                                  onClick={() => selectConversation(botConversationSearch(entry))}
                                  className="justify-between"
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
                                    <ArchiveIcon className="size-3.5 shrink-0" />
                                    <span className="truncate">{title}</span>
                                  </span>
                                  {canArchive ? (
                                    <button
                                      type="button"
                                      aria-label={gt("恢复归档")}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        void handleArchiveConversation(entry);
                                      }}
                                      className="ms-2 shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                                    >
                                      <T>恢复</T>
                                    </button>
                                  ) : null}
                                </MenuItem>
                              ))
                            : null}
                        </MenuGroup>
                      </>
                    ) : null}
                  </div>
                </MenuPopup>
              </Menu>
            </div>
          </div>
        </WorkspacePageHeader>

        {/* Main Full-Width Chat Area */}
        <div
          className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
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

          {collaboration && source ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-card px-4 py-2 text-xs text-muted-foreground">
              <span className="truncate">
                <T>
                  来自{" "}
                  <strong className="font-semibold text-foreground">
                    <Var>{collaborationLabels?.sourceName}</Var>
                  </strong>{" "}
                  的只读协作视图 · <Var>{formatSessionTime(collaboration.updatedAt)}</Var>
                </T>
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {source.kind === "project" ? (
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId: primaryEnvironmentId, threadId: source.threadId }}
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                  >
                    <T>前往原会话</T>
                    <ExternalLinkIcon className="size-3" />
                  </Link>
                ) : (
                  <Link
                    to="/bots/$botId"
                    params={{ botId: source.botId }}
                    search={{
                      environmentId: primaryEnvironmentId,
                      ...(source.sessionId ? { sessionId: source.sessionId } : {}),
                    }}
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                  >
                    <T>前往原会话</T>
                    <ExternalLinkIcon className="size-3" />
                  </Link>
                )}
                {mainSessionId ? (
                  <button
                    type="button"
                    onClick={() => selectConversation({ sessionId: mainSessionId })}
                    className="h-6.5 cursor-pointer rounded-full bg-muted px-2.5 text-xs font-medium text-foreground hover:bg-muted/80"
                  >
                    <T>返回主对话</T>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Scrollable IM Timeline + Left Minimap + Scroll-to-End */}
          <TooltipProvider>
            <TooltipScrollDismissArea
              ref={attachTimelineWrapper}
              className="relative min-h-0 flex-1"
            >
              <div
                ref={timelineScrollRef}
                onScroll={handleTimelineScroll}
                className="scrollbar-gutter-both h-full overflow-y-auto px-5 pt-5 pb-4 [overflow-anchor:none]"
              >
                <div
                  ref={attachTimelineLane}
                  data-bot-timeline-lane="true"
                  className={cn(
                    "mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1",
                    !collaboration && activeSession && visibleMessages.length === 0 && "min-h-full",
                  )}
                >
                  {hiddenHistoryCount > 0 ? (
                    <button
                      type="button"
                      onClick={handleLoadEarlierHistory}
                      className="mb-2 flex w-full cursor-pointer items-center gap-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
                      <span className="shrink-0">
                        {gt("加载更早记录（还有 {count} 条）", { count: hiddenHistoryCount })}
                      </span>
                      <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
                    </button>
                  ) : null}

                  {collaboration ? (
                    renderedDispatches.map((card) => (
                      <div
                        key={card.id}
                        data-bot-timeline-item-id={card.id}
                        ref={(node) => {
                          if (!node) return;
                          const map = turnElementMapRef.current;
                          map.set(card.id, node);
                          return () => {
                            if (map.get(card.id) === node) map.delete(card.id);
                          };
                        }}
                        className="space-y-2 py-2"
                      >
                        <div className="my-2 text-center text-2xs text-muted-foreground/75 tabular-nums">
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
                        <div className="flex flex-row-reverse items-start gap-2.5">
                          <BotUserAvatar size="chat" className="mt-0.5" />
                          <p
                            style={botUserBubbleStyle(bot.avatarColor)}
                            className="max-w-[min(82%,560px)] rounded-3xl border px-4 py-2.5 text-sm whitespace-pre-wrap wrap-break-word text-foreground"
                          >
                            {card.request ?? card.summary}
                          </p>
                        </div>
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
                        <PlusIcon className="size-3.5" />
                        <T>新建对话</T>
                      </Button>
                    </div>
                  ) : visibleMessages.length === 0 && sessionQueuedMessages.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-10 text-center">
                      <BotAvatar
                        name={bot.name}
                        avatar={bot.avatar}
                        avatarColor={bot.avatarColor}
                        size="xl"
                      />
                      <div>
                        <h2 className="text-lg font-semibold tracking-tight text-foreground">
                          <T>
                            <Var>{bot.name}</Var> 已就绪
                          </T>
                        </h2>
                        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                          {messages(resolveBotGreeting(bot))}
                        </p>
                      </div>
                      {canCompose && !bot.paused ? (
                        <div className="mt-1.5 flex max-w-xl flex-wrap justify-center gap-2">
                          {starterPrompts.map((prompt) => {
                            const promptText = messages(prompt);
                            return (
                              <button
                                key={prompt}
                                type="button"
                                disabled={isSessionBusy}
                                onClick={() => void sendTextPayload(promptText)}
                                className="bot-starter-chip inline-flex cursor-pointer items-center gap-2 rounded-2xl border border-border bg-card px-3.5 py-2 text-left text-xs text-foreground/85 transition-colors hover:bg-accent hover:text-foreground active:scale-97 disabled:opacity-50"
                              >
                                <SparkleIcon
                                  aria-hidden
                                  style={{ color: accentColor }}
                                  className="size-3.5 shrink-0"
                                />
                                <span>{promptText}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      {renderedMessages.map((msg, idx) => {
                        const prev = renderedMessages[idx - 1];
                        const next = renderedMessages[idx + 1];
                        const msgTs = Date.parse(msg.createdAt);
                        const prevTs = prev ? Date.parse(prev.createdAt) : NaN;
                        const nextTs = next ? Date.parse(next.createdAt) : NaN;

                        const showDivider =
                          !prev ||
                          Number.isNaN(msgTs) ||
                          Number.isNaN(prevTs) ||
                          msgTs - prevTs > TIME_DIVIDER_GAP_MS ||
                          new Date(msg.createdAt).toDateString() !==
                            new Date(prev.createdAt).toDateString();

                        const samePrev =
                          Boolean(prev) &&
                          !showDivider &&
                          prev!.role === msg.role &&
                          prev!.sender === msg.sender &&
                          !Number.isNaN(msgTs) &&
                          !Number.isNaN(prevTs) &&
                          msgTs - prevTs <= BUBBLE_GROUP_GAP_MS;

                        const sameNext =
                          Boolean(next) &&
                          next!.role === msg.role &&
                          next!.sender === msg.sender &&
                          !Number.isNaN(msgTs) &&
                          !Number.isNaN(nextTs) &&
                          nextTs - msgTs <= BUBBLE_GROUP_GAP_MS &&
                          new Date(msg.createdAt).toDateString() ===
                            new Date(next!.createdAt).toDateString();

                        const retryTarget =
                          canCompose && msg.role === "bot" && msg.status === "failed"
                            ? retryUserMessageByReplyId.get(msg.id)
                            : undefined;

                        return (
                          <BotTimelineMessageRow
                            key={msg.id}
                            msg={msg}
                            idx={idx}
                            showDivider={showDivider}
                            samePrev={samePrev}
                            sameNext={sameNext}
                            bot={bot}
                            bots={bots}
                            activeSessionId={activeSession.id}
                            primaryEnvironmentId={primaryEnvironmentId}
                            resolvedTheme={resolvedTheme}
                            todayLabel={todayLabel}
                            yesterdayLabel={yesterdayLabel}
                            copiedMsgId={copiedMsgId}
                            onCopyMessage={handleCopyMessage}
                            onExpandImage={setExpandedPreview}
                            onPreviewFile={setPreviewFile}
                            onDownloadFile={(file) => void handleDownloadFile(file)}
                            onRetryMessage={
                              retryTarget
                                ? () => void handleRetryFailedMessage(retryTarget)
                                : undefined
                            }
                            retryDisabled={isRetryDisabled}
                            retryDisabledReason={retryDisabledReason}
                            growthNotices={growthNotices(msg.id, "message")}
                            rowRef={
                              msg.role === "user"
                                ? (node) => {
                                    if (!node) return;
                                    const map = turnElementMapRef.current;
                                    map.set(msg.id, node);
                                    return () => {
                                      if (map.get(msg.id) === node) map.delete(msg.id);
                                    };
                                  }
                                : undefined
                            }
                          />
                        );
                      })}

                      {isSubmittingCurrentSession && !hasRunningReply ? (
                        <div className="mt-3 flex w-full max-w-full items-start gap-2.5">
                          <BotAvatar
                            name={bot.name}
                            avatar={bot.avatar}
                            avatarColor={bot.avatarColor}
                            size="chat"
                            className="mt-0.5"
                          />
                          <div className="flex min-w-0 flex-1 flex-col items-start">
                            <BotWorkLog
                              id={`pending:${activeSession.id}`}
                              status="running"
                              startedAt={submittingStartedAt ?? activeSession.updatedAt}
                              hasStreamingText={false}
                              environmentId={primaryEnvironmentId}
                              cwd={bot.workspaceDir}
                              routePrefix="bot-message"
                              className="w-full max-w-[min(96%,690px)]"
                              dataTestAttr="message"
                            />
                          </div>
                        </div>
                      ) : null}

                      {!hasUserMessages &&
                      sessionQueuedMessages.length === 0 &&
                      canCompose &&
                      !bot.paused ? (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {starterPrompts.map((prompt) => {
                            const promptText = messages(prompt);
                            return (
                              <button
                                key={prompt}
                                type="button"
                                disabled={isSessionBusy}
                                onClick={() => void sendTextPayload(promptText)}
                                className="bot-starter-chip inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border border-border bg-card px-3 py-1.5 text-left text-xs text-foreground/85 transition-colors hover:bg-accent hover:text-foreground active:scale-97 disabled:opacity-50"
                              >
                                <SparkleIcon
                                  aria-hidden
                                  style={{ color: accentColor }}
                                  className="size-3 shrink-0"
                                />
                                <span>{promptText}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                      {activeSession && sessionQueuedMessages.length > 0 ? (
                        <BotQueuedRunsControl
                          ref={queuedRunsControlRef}
                          environmentId={primaryEnvironmentId}
                          botId={bot.id}
                          sessionId={activeSession.id}
                          queuedMessages={sessionQueuedMessages}
                          bots={bots}
                          isRunning={isSessionBusy}
                          isStopping={isStoppingCurrentSession}
                          botPaused={bot.paused}
                          canOperateBot={canOperateBot}
                          resolvedTheme={resolvedTheme}
                          editingQueuedMessageId={activeEditingQueued?.item.id ?? null}
                          editBlockedReason={queuedEditBlockedReason}
                          steerShortcutLabel={steerQueuedShortcutLabel}
                          editShortcutLabel={editQueuedShortcutLabel}
                          onEditQueuedMessage={handleBeginEditQueuedMessage}
                          onCancelEdit={handleCancelEditQueuedMessage}
                          onExpandImage={setExpandedPreview}
                          onPreviewFile={setPreviewFile}
                          onDownloadFile={(file) => void handleDownloadFile(file)}
                        />
                      ) : null}
                    </>
                  )}
                </div>
              </div>

              <TimelineMinimap
                items={minimapItems}
                hasPersistentGutter={minimapHasPersistentGutter}
                hitStrip={minimapHitStrip}
                currentIndex={minimapCurrentIndex}
                atEnd={minimapAtEnd}
                stripMap={minimapStripMap}
                onWheel={forwardMinimapWheel}
                onSelect={handleSelectMinimapItem}
              />

              {showScrollToBottom ? (
                <div className="pointer-events-none absolute end-4 bottom-3 z-30 flex justify-end sm:end-6">
                  <Button
                    data-scroll-to-end="true"
                    aria-label={gt("回到底部")}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={handleScrollToBottom}
                    className="pointer-events-auto"
                    size="xs"
                    variant="glass"
                  >
                    <ChevronDownIcon className="size-3.5" />
                    <T>回到底部</T>
                  </Button>
                </div>
              ) : null}
            </TooltipScrollDismissArea>
          </TooltipProvider>

          {activeSession?.archivedAt && selectedConversation ? (
            <div className="flex shrink-0 items-center justify-center gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
              <span>
                <T>已归档</T>
              </span>
              {canArchive ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={sessionBusy}
                  onClick={() => void handleArchiveConversation(selectedConversation)}
                >
                  <T>取消归档</T>
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Unified Project-Style Composer (or Paused Bar) */}
          {canCompose ? (
            bot.paused ? (
              <div className="shrink-0 px-5 pt-1.5 pb-4 sm:pt-2 sm:pb-5">
                <ComposerSurface.Shell>
                  <ComposerSurface.Host>
                    <ComposerSurface.Main>
                      <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground">
                        <span className="truncate">
                          <T>
                            <Var>{bot.name}</Var> 当前已暂停，暂停期间不会响应消息与定时任务。
                          </T>
                        </span>
                        <Button
                          size="xs"
                          onClick={() =>
                            void setPaused({
                              environmentId: primaryEnvironmentId,
                              input: { id: bot.id, paused: false },
                            })
                          }
                        >
                          <PlayIcon />
                          <T>恢复运行</T>
                        </Button>
                      </div>
                    </ComposerSurface.Main>
                  </ComposerSurface.Host>
                </ComposerSurface.Shell>
              </div>
            ) : (
              <div
                data-bot-composer-root="true"
                className="shrink-0 px-5 pt-1.5 pb-4 sm:pt-2 sm:pb-5"
              >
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
                <ComposerSurface.Shell>
                  <ComposerSurface.Host>
                    <ComposerSurface.Main>
                      <div
                        data-chat-composer-surface="true"
                        className="rounded-2xl transition-[background-color] duration-200"
                      >
                        <div
                          data-chat-composer-body="true"
                          className="relative px-4 pt-3.5 pb-2 sm:pt-4"
                        >
                          {hasAttachments ||
                          preparingImages.length > 0 ||
                          existingEditAttachments.length > 0 ? (
                            <BotComposerAttachmentStrip
                              images={stagedImages}
                              preparingImages={preparingImages}
                              files={stagedFiles}
                              existingAttachments={existingEditAttachments}
                              environmentId={primaryEnvironmentId}
                              resolvedTheme={resolvedTheme}
                              disabled={bot.paused}
                              onExpandImage={setExpandedPreview}
                              onPreviewFile={setPreviewFile}
                              onRemoveImage={handleRemoveStagedImage}
                              onRemoveFile={handleRemoveStagedFile}
                              {...(activeEditingQueued !== null
                                ? {
                                    onRemoveExistingAttachment: (attachmentId: string) => {
                                      setEditingQueuedState((prev) =>
                                        prev && prev.sessionKey === currentSessionKey
                                          ? {
                                              ...prev,
                                              existingAttachments: prev.existingAttachments.filter(
                                                (attachment) => attachment.id !== attachmentId,
                                              ),
                                            }
                                          : prev,
                                      );
                                    },
                                  }
                                : {})}
                            />
                          ) : null}

                          {composerQueueNotices.length > 0 ? (
                            <div
                              data-testid="bot-composer-queue-hints"
                              className="mb-2 flex flex-col gap-1"
                            >
                              {composerQueueNotices.map((notice) => (
                                <p
                                  key={`${notice.botId}:${notice.kind}`}
                                  className="flex items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground"
                                >
                                  <InfoIcon className="size-3.5 shrink-0" />
                                  <span>
                                    {notice.kind === "paused"
                                      ? gt("{name} 当前已暂停，本单发送后将暂挂等待恢复", {
                                          name: notice.botName,
                                        })
                                      : notice.kind === "last_failed"
                                        ? gt(
                                            "{name} 上一单执行失败未重跑，发送前建议先核对其最新状态",
                                            { name: notice.botName },
                                          )
                                        : gt("{name} 正在处理另一项任务，本单将自动排队", {
                                            name: notice.botName,
                                          })}
                                  </span>
                                </p>
                              ))}
                            </div>
                          ) : null}

                          <BotPromptEditor
                            embedded
                            botId={bot.id}
                            botName={bot.name}
                            editorRef={promptEditorRef}
                            bots={bots}
                            value={composerText}
                            onChange={setComposerText}
                            onSend={(intent) => void handleComposerSubmit(intent)}
                            onPaste={handlePaste}
                            disabled={bot.paused || !canOperateBot}
                            isRunning={isSessionBusy}
                            sendShortcut={unifiedSettings.sendShortcut}
                            keybindings={keybindings}
                            isEditingQueued={activeEditingQueued !== null}
                            onCancelEdit={handleCancelEditQueuedMessage}
                            onEditLatestQueued={() =>
                              queuedRunsControlRef.current?.editLatest(false) ?? false
                            }
                          />
                        </div>

                        <div
                          data-chat-composer-footer="true"
                          className="flex min-w-0 flex-nowrap items-center overflow-visible px-2 pb-2"
                        >
                          <div className="me-2">
                            {otherBots.length > 0 ? (
                              <Menu>
                                <SharedTooltipTrigger
                                  render={
                                    <MenuTrigger
                                      render={
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-sm"
                                          disabled={bot.paused}
                                          aria-label={gt("添加附件或提及 Bot")}
                                          onPointerDown={(event) => event.preventDefault()}
                                        />
                                      }
                                    />
                                  }
                                  label={<T>添加附件或提及 Bot</T>}
                                >
                                  <PaperclipIcon className="translate-y-px" />
                                </SharedTooltipTrigger>
                                <MenuPopup align="start" side="top" sideOffset={8}>
                                  <MenuItem onClick={() => fileInputRef.current?.click()}>
                                    <PaperclipIcon />
                                    <T>上传图片或文件</T>
                                  </MenuItem>
                                  <MenuItem
                                    onClick={() => {
                                      setComposerText((prev) => {
                                        const needsSpace = prev.length > 0 && !/\s$/.test(prev);
                                        return `${prev}${needsSpace ? " " : ""}@`;
                                      });
                                      window.setTimeout(() => promptEditorRef.current?.focus(), 0);
                                    }}
                                  >
                                    <AtSignIcon />
                                    <T>协同其他 Bot（@）</T>
                                  </MenuItem>
                                </MenuPopup>
                              </Menu>
                            ) : (
                              <SharedTooltipTrigger
                                render={
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    disabled={bot.paused}
                                    aria-label={gt("添加文件或图片")}
                                    onPointerDown={(event) => event.preventDefault()}
                                    onClick={() => fileInputRef.current?.click()}
                                  />
                                }
                                label={<T>添加文件或图片</T>}
                              >
                                <PaperclipIcon className="translate-y-px" />
                              </SharedTooltipTrigger>
                            )}
                          </div>

                          <div
                            data-chat-composer-actions="right"
                            className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-2"
                          >
                            <div
                              data-chat-composer-controls="footer"
                              data-chat-composer-footer-controls="true"
                              className="relative flex min-w-0 flex-1 items-center justify-end gap-1"
                            >
                              {pendingModelLabel ? (
                                <span className="hidden h-6 items-center gap-1 rounded-full bg-info/15 px-2 text-2xs font-medium text-info md:inline-flex">
                                  <ClockIcon className="size-3" />
                                  <span>
                                    <T>
                                      下轮切换：<Var>{pendingModelLabel}</Var>
                                    </T>
                                  </span>
                                </span>
                              ) : null}

                              {modelEntries.length > 0 ? (
                                <ProviderModelPicker
                                  environmentId={primaryEnvironmentId}
                                  activeInstanceId={currentPrimaryRef.instanceId}
                                  model={currentPrimaryRef.model}
                                  lockedProvider={null}
                                  instanceEntries={modelEntries}
                                  modelOptionsByInstance={primaryModelOptions}
                                  size="sm"
                                  isComposerOwned
                                  popupAlign="end"
                                  instanceIndicatorBackground="var(--contrast-input)"
                                  triggerClassName="group/model-trigger data-popup-open:bg-accent data-popup-open:text-foreground min-w-13"
                                  triggerSuffix={primaryModelEffort.suffix}
                                  triggerDetail={primaryModelEffort.detail}
                                  effortColumn={<ComposerEffortColumn traits={botTraitsInput} />}
                                  footer={<ComposerPickerFooter traits={botTraitsInput} />}
                                  onInstanceModelChange={(instanceId, model) =>
                                    void handleInlinePrimaryModelChange(instanceId, model)
                                  }
                                />
                              ) : (
                                <ComposerControl
                                  type="button"
                                  size="sm"
                                  onClick={() => setDrawerOpen(true)}
                                >
                                  <span className="max-w-36 truncate">
                                    {formatBotModelDisplay(bot.primaryModel)}
                                  </span>
                                  <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                                </ComposerControl>
                              )}
                            </div>

                            <ComposerPrimaryActions
                              key={`${primaryEnvironmentId}:${bot.id}:${activeSession?.id ?? "none"}`}
                              compact={false}
                              canOperateThread={canOperateBot}
                              pendingAction={null}
                              isRunning={isSessionBusy && !hasComposerMentions}
                              canInterrupt={isSessionBusy && canInterruptBotSession}
                              isInterrupting={isStoppingCurrentSession}
                              runId={
                                runningReplyMessage?.id ??
                                (isSubmittingCurrentSession
                                  ? `pending:${activeSession?.id ?? ""}`
                                  : null)
                              }
                              followUpBehavior={unifiedSettings.followUpBehavior}
                              canSteer={!hasComposerMentions}
                              alternateShortcutLabel={alternateSendShortcutLabel}
                              isSendBusy={isDispatchingCurrentSession}
                              sendDisabledReason={botSendDisabledReason}
                              isEnvironmentUnavailable={false}
                              isPreparingWorktree={false}
                              hasSendableContent={hasSendableContent}
                              canResume={false}
                              isEditingQueuedMessage={activeEditingQueued !== null}
                              onSubmitMessage={(event) => {
                                const alternate = isMacPlatform(navigator.platform)
                                  ? event.metaKey
                                  : event.ctrlKey;
                                void handleComposerSubmit(alternate ? "alternate" : "foreground");
                              }}
                              onPreviousPendingQuestion={NOOP}
                              onInterrupt={() => void interruptCurrentSession()}
                            />
                          </div>
                        </div>
                      </div>
                    </ComposerSurface.Main>
                  </ComposerSurface.Host>
                </ComposerSurface.Shell>
                {sendError ? (
                  <p
                    role="alert"
                    className="mx-auto mt-1.5 w-full max-w-(--chat-content-max-width) px-3 text-xs font-medium text-destructive"
                  >
                    {sendError}
                  </p>
                ) : null}
              </div>
            )
          ) : sendError ? (
            <p role="alert" className="px-5 pb-2 text-xs text-destructive">
              {sendError}
            </p>
          ) : null}
        </div>
      </div>

      {/* Unified Docked Resizable Drill-Down Inspector */}
      <BotDetailsDrawer
        key={bot.id + (requestedGrowthId ?? "")}
        open={drawerOpen}
        docked
        onClose={() => {
          setDrawerOpen(false);
          setRequestedGrowthId(undefined);
        }}
        bot={bot}
        bots={bots}
        dispatches={dispatches ?? []}
        environmentId={primaryEnvironmentId}
        onAddKnowledge={handleAddKnowledge}
        onUndoMemory={handleUndoMem}
        requestedGrowthId={requestedGrowthId}
        onSaveMemory={canUpdateGrowth ? handleSaveMemory : undefined}
        onReflect={canUpdateGrowth ? handleReflect : undefined}
        onReadEvolution={handleReadEvolution}
        onRevertEvolution={canUpdateGrowth ? handleRevertEvolution : undefined}
        onUpdateBot={handleUpdateBot}
        onTogglePaused={(paused) => pauseAction.requestTogglePaused(bot, paused)}
        onClearEvolvedSoul={handleClearEvolvedSoul}
        onDeleteBot={handleDeleteBot}
      />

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
      <PauseBotConfirmDialog
        target={pauseAction.pendingTarget}
        busy={pauseAction.busy}
        onClose={pauseAction.closeDialog}
        onConfirm={pauseAction.confirmPause}
      />
    </SidebarInset>
  );
}
