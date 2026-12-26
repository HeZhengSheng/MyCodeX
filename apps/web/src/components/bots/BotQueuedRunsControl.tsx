import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type BotId,
  type BotQueuedMessage,
  type BotSessionId,
  type ChatFileAttachment,
  type EnvironmentId,
} from "@t3tools/contracts";
import { ArrowUpIcon, ChevronDownIcon, PencilIcon, XIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button, InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { BotMessageAttachments, type BotFilePreviewTarget } from "./BotChatAttachments";
import { resolveBotAccentColor } from "./botTheme";

// A longer queue shows its first messages and a button that shows the rest.
const QUEUE_VISIBLE_ROWS = 3;

export interface BotQueuedRunsControlHandle {
  steerNext: (repeat: boolean) => boolean;
  editLatest: (repeat: boolean) => boolean;
}

export interface BotMentionDisplayTarget {
  readonly id: string;
  readonly name: string;
  readonly avatarColor?: string;
}

function formatBotMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderBotUserTextWithMentions(
  text: string,
  bots: ReadonlyArray<BotMentionDisplayTarget>,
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

export function BotQueuedRunsControl({
  ref,
  ...props
}: {
  readonly ref?: Ref<BotQueuedRunsControlHandle>;
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly sessionId: BotSessionId;
  readonly queuedMessages: ReadonlyArray<BotQueuedMessage>;
  readonly bots: ReadonlyArray<BotMentionDisplayTarget>;
  readonly isRunning: boolean;
  readonly isStopping: boolean;
  readonly botPaused: boolean;
  readonly canOperateBot: boolean;
  readonly resolvedTheme: "light" | "dark";
  readonly editingQueuedMessageId: string | null;
  readonly editBlockedReason: string | null;
  readonly steerShortcutLabel: string | null;
  readonly editShortcutLabel: string | null;
  readonly onEditQueuedMessage: (item: BotQueuedMessage) => void;
  readonly onCancelEdit: () => void;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onPreviewFile: (target: BotFilePreviewTarget) => void;
  readonly onDownloadFile: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const steerInFlightRef = useRef(false);
  const queueListId = useId();

  const promote = useAtomCommand(serverEnvironment.promoteBotQueuedMessage);
  const cancel = useAtomCommand(serverEnvironment.cancelBotQueuedMessage);

  const canSendItem = (item: BotQueuedMessage): boolean => {
    if (!props.canOperateBot || props.botPaused || props.isStopping) return false;
    if (props.isRunning && (item.mentions?.length ?? 0) > 0) return false;
    return true;
  };

  const sendQueuedMessage = async (item: BotQueuedMessage) => {
    if (!canSendItem(item) || steerInFlightRef.current) return;
    steerInFlightRef.current = true;
    setBusyId(item.id);
    const result = await promote({
      environmentId: props.environmentId,
      input: {
        botId: props.botId,
        sessionId: props.sessionId,
        queuedMessageId: item.id,
      },
    });
    steerInFlightRef.current = false;
    setBusyId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not send queued message"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("An error occurred."),
      });
    }
  };

  const removeQueuedMessage = async (queuedMessageId: string) => {
    if (!props.canOperateBot || busyId !== null) return;
    setBusyId(queuedMessageId);
    const result = await cancel({
      environmentId: props.environmentId,
      input: {
        botId: props.botId,
        sessionId: props.sessionId,
        queuedMessageId,
      },
    });
    setBusyId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not remove queued message"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("An error occurred."),
      });
    }
  };

  useImperativeHandle(ref, () => ({
    steerNext(repeat) {
      const next = props.queuedMessages[0];
      if (!next || !canSendItem(next)) return false;
      if (!repeat && busyId === null) {
        void sendQueuedMessage(next);
      }
      return true;
    },
    editLatest(repeat) {
      const latest = props.queuedMessages.findLast((item) => item.role !== "system");
      if (
        !latest ||
        !props.canOperateBot ||
        props.editingQueuedMessageId !== null ||
        props.editBlockedReason !== null ||
        busyId !== null
      ) {
        return false;
      }
      if (!repeat) {
        setShowAll(true);
        props.onEditQueuedMessage(latest);
      }
      return true;
    },
  }));

  const items = props.queuedMessages;
  if (items.length === 0) return null;

  const next = items.find((item) => !item.held);
  const ahead = next?.queueAheadCount;
  const collapsible = items.length > QUEUE_VISIBLE_ROWS;
  const visibleItems = collapsible && !showAll ? items.slice(0, QUEUE_VISIBLE_ROWS - 1) : items;
  const lastEditableIndex = items.findLastIndex((candidate) => candidate.role !== "system");

  const systemPromoteDisabledReason = !props.canOperateBot
    ? gt("当前连接仅支持只读浏览。")
    : props.botPaused
      ? gt("Bot 已暂停，恢复后可处理")
      : props.isStopping
        ? gt("正在停止当前回复，请稍候")
        : null;

  return (
    <section
      aria-label={gt(
        "{count, plural, one {{count} queued message} other {{count} queued messages}}",
        { count: items.length },
      )}
      data-bot-queue="true"
      className="mt-3 flex flex-col gap-2"
    >
      {!props.botPaused && ahead !== undefined && ahead > 0 ? (
        <p className="text-end text-xs text-muted-foreground">
          {gt("Bot 正在处理其他任务，前方还有 {count} 项", { count: ahead })}
        </p>
      ) : null}
      <ol id={queueListId} className="flex flex-col gap-2">
        {visibleItems.map((item, position) => {
          const isSystem = item.role === "system";
          const isEditing = !isSystem && props.editingQueuedMessageId === item.id;
          const itemAttachments = item.attachments ?? [];
          const hasText = item.text.trim().length > 0;
          const itemDisabled = busyId !== null || !props.canOperateBot;
          const canSend = canSendItem(item);
          const showSendNow = canSend && !isEditing;

          if (isSystem) {
            return (
              <li
                key={item.id}
                data-bot-queued-role="system"
                aria-label={gt("待处理的协作回传（第 {position} / {total} 项）", {
                  position: position + 1,
                  total: items.length,
                })}
                aria-posinset={position + 1}
                aria-setsize={items.length}
                className="group/queued flex w-full flex-col items-center gap-1"
              >
                <div className="my-0.5 inline-flex max-w-[min(94%,620px)] flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full bg-muted/60 px-3 py-1 text-xs text-muted-foreground">
                  <span className="shrink-0 rounded-full bg-background/80 px-1.5 py-0.5 text-2xs font-medium text-foreground/80">
                    <T>待处理</T>
                  </span>
                  <span className="min-w-0 wrap-break-word text-foreground/90">{item.text}</span>
                  {item.held && !props.isRunning ? (
                    <span className="shrink-0 rounded-sm bg-background/70 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                      <T>已暂停</T>
                    </span>
                  ) : null}
                  <span className="shrink-0 text-2xs text-muted-foreground/75 tabular-nums">
                    {formatBotMessageTime(item.createdAt)}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5">
                    <SharedTooltipTrigger
                      render={<span className="flex shrink-0" />}
                      label={
                        systemPromoteDisabledReason ??
                        (props.isRunning ? gt("插队立即处理此协作回传") : gt("立即处理此协作回传"))
                      }
                    >
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={itemDisabled || !canSend}
                        onClick={() => {
                          void sendQueuedMessage(item);
                        }}
                      >
                        <ArrowUpIcon />
                        <T>立即处理</T>
                      </Button>
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt("忽略本次自动提醒（原协作卡片结果仍保留）")}
                          disabled={itemDisabled}
                          onClick={() => {
                            void removeQueuedMessage(item.id);
                          }}
                        />
                      }
                      label={<T>忽略本次自动提醒（原协作卡片结果仍保留）</T>}
                    >
                      <XIcon />
                    </SharedTooltipTrigger>
                  </span>
                </div>
              </li>
            );
          }

          return (
            <li
              key={item.id}
              data-bot-queued-role="user"
              aria-label={gt("Queued message {position} of {total}, not sent", {
                position: position + 1,
                total: items.length,
              })}
              aria-posinset={position + 1}
              aria-setsize={items.length}
              aria-current={isEditing ? "true" : undefined}
              className="group/queued flex w-full flex-col items-end gap-1"
            >
              {/* Dashed and unfilled: a message waiting in the queue, not sent yet. */}
              <div
                className={cn(
                  "flex min-w-0 max-w-[min(82%,560px)] flex-col gap-2 rounded-2xl border border-dashed px-3.5 py-2 text-sm",
                  isEditing
                    ? "border-primary/60 text-foreground"
                    : "border-muted-foreground/40 text-muted-foreground",
                )}
              >
                {itemAttachments.length > 0 ? (
                  <BotMessageAttachments
                    attachments={itemAttachments}
                    environmentId={props.environmentId}
                    resolvedTheme={props.resolvedTheme}
                    alignEnd
                    onExpandImage={props.onExpandImage}
                    onPreviewFile={props.onPreviewFile}
                    onDownloadFile={props.onDownloadFile}
                  />
                ) : null}
                {hasText ? (
                  <div className="leading-relaxed whitespace-pre-wrap wrap-break-word">
                    {renderBotUserTextWithMentions(item.text, props.bots)}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-0.5 pe-1 text-xs text-muted-foreground">
                <span className="me-1 flex items-center gap-2 px-1 opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/queued:opacity-100">
                  <span className="text-2xs tabular-nums">
                    {formatBotMessageTime(item.createdAt)}
                  </span>
                </span>
                {item.held && !props.isRunning ? (
                  <span className="rounded-sm bg-muted/70 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                    <T>Paused</T>
                  </span>
                ) : null}
                {showSendNow ? (
                  <SharedTooltipTrigger
                    render={<span className="flex shrink-0" />}
                    label={
                      position === 0 && props.steerShortcutLabel
                        ? props.isRunning
                          ? gt("Send into the current turn ({shortcut})", {
                              shortcut: props.steerShortcutLabel,
                            })
                          : gt("Start a turn with this message ({shortcut})", {
                              shortcut: props.steerShortcutLabel,
                            })
                        : props.isRunning
                          ? gt("Send into the current turn")
                          : gt("Start a turn with this message")
                    }
                  >
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={itemDisabled}
                      onClick={() => {
                        void sendQueuedMessage(item);
                      }}
                    >
                      <ArrowUpIcon />
                      <T>Send now</T>
                    </Button>
                  </SharedTooltipTrigger>
                ) : null}
                {isEditing ? (
                  <>
                    <span className="px-1 text-foreground">
                      <T>Editing in the composer</T>
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={gt("Cancel editing queued message")}
                      onClick={props.onCancelEdit}
                    >
                      <T>Cancel</T>
                    </Button>
                  </>
                ) : (
                  <>
                    <SharedTooltipTrigger
                      render={<span className="flex shrink-0" />}
                      label={
                        props.editBlockedReason ??
                        (position === lastEditableIndex && props.editShortcutLabel
                          ? gt("Edit in the composer ({shortcut})", {
                              shortcut: props.editShortcutLabel,
                            })
                          : gt("Edit in the composer"))
                      }
                    >
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt("Edit queued message")}
                        disabled={itemDisabled || props.editBlockedReason !== null}
                        onClick={() => props.onEditQueuedMessage(item)}
                      >
                        <PencilIcon />
                      </Button>
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt("Remove queued message")}
                          disabled={itemDisabled}
                          onClick={() => {
                            void removeQueuedMessage(item.id);
                          }}
                        />
                      }
                      label={
                        <>
                          <T>Remove from queue</T>
                        </>
                      }
                    >
                      <XIcon />
                    </SharedTooltipTrigger>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {collapsible ? (
        <div className="self-end pe-1 text-xs pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5">
          <InlineButton
            tone="muted"
            aria-expanded={showAll}
            aria-controls={queueListId}
            // Keep the composer focused; keyboard activation still works.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll
              ? gt("Show fewer")
              : gt(
                  "{count, plural, one {Show all {count} queued} other {Show all {count} queued}}",
                  { count: items.length },
                )}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                showAll && "rotate-180",
              )}
            />
          </InlineButton>
        </div>
      ) : null}
    </section>
  );
}
