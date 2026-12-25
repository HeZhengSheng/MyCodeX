import { type LegendListRef } from "@legendapp/list/react";
import { presentProviderStarting } from "@t3tools/client-runtime/state/thread-execution";
import {
  ProviderInstanceId,
  RunId,
  type BotChatMessage,
  type BotDispatchRequest,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type ProviderDriverKind,
} from "@t3tools/contracts";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import { useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { use, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { m } from "../../i18n/messages";
import {
  deriveTimelineEntriesFromVisibleTurnItems,
  type PendingApproval,
} from "../../session-logic";
import {
  deriveMessagesTimelineRows,
  type MessagesTimelineRow,
  type TimelineLatestRun,
} from "../chat/MessagesTimeline.logic";
import { TimelineRowTimestamp } from "../chat/TimelineRowParts";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRowActivityState,
  type TimelineRowSharedState,
  type WorkGroupViewState,
} from "../chat/timelineRowContext";
import { ViewedImagesTimelineRow } from "../chat/TimelineWorkEntryRow";
import {
  LiveWorkEntryTimelineRow,
  ThinkingTimelineRow,
  WorkGroupSection,
  WorkGroupToggleTimelineRow,
  WorkingTimelineRow,
} from "../chat/TimelineWorkGroupRows";
import { WorkLogBlock } from "../chat/WorkLog";
import { TooltipProvider } from "../ui/tooltip";

const EMPTY_APPROVALS = new Map<never, PendingApproval>();
const EMPTY_RETRYABLE_RUNS = new Set<RunId>();
const NOOP = () => {};

function BotTurnFoldRow({
  row,
  timestampFormat,
  onToggle,
}: {
  readonly row: Extract<MessagesTimelineRow, { kind: "turn-fold" }>;
  readonly timestampFormat: TimestampFormat;
  readonly onToggle: () => void;
}) {
  return (
    <div className="group/timeline-row border-b border-border/60 pt-1 pb-2 pe-0.5">
      <div className="relative flex items-center gap-1">
        <button
          type="button"
          aria-expanded={row.expanded}
          onClick={onToggle}
          className="flex cursor-pointer select-none items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          <span>{row.label}</span>
          {row.expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
        <TimelineRowTimestamp
          createdAt={row.createdAt}
          timestampFormat={timestampFormat}
          className="ms-auto"
        />
      </div>
    </div>
  );
}

export interface BotWorkLogProps {
  readonly id: string;
  readonly status:
    | "queued"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted"
    | "paused"
    | "needs_confirmation";
  readonly providerDriver?: ProviderDriverKind | undefined;
  readonly startupPhase?: string | undefined;
  readonly startedAt: string;
  readonly completedAt?: string | undefined;
  readonly turnItems?: ReadonlyArray<OrchestrationV2TurnItem> | undefined;
  readonly hasStreamingText: boolean;
  readonly environmentId: EnvironmentId;
  readonly cwd?: string | undefined;
  readonly routePrefix?: string | undefined;
  readonly className?: string | undefined;
  readonly dataTestAttr?: string | undefined;
}

export function BotWorkLog({
  id,
  status,
  providerDriver,
  startupPhase,
  startedAt,
  completedAt,
  turnItems: rawTurnItems,
  hasStreamingText,
  environmentId,
  cwd,
  routePrefix = "bot-work",
  className,
  dataTestAttr,
}: BotWorkLogProps) {
  const parentCtx = use(TimelineRowCtx);
  const messages = useMessages();
  const settingsTimestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const appearanceTheme = useRenderedAppearance();
  const listRef = useRef<LegendListRef | null>(null);
  const [expandedRunIds, setExpandedRunIds] = useState<ReadonlySet<RunId>>(() => new Set());
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [workGroupViewState] = useState<WorkGroupViewState>(() => ({
    scrollPositions: new Map(),
    expandedEntries: new Set(),
  }));

  const turnItems = rawTurnItems ?? [];
  const isRunning = status === "running";
  if (!isRunning && turnItems.length === 0) {
    return null;
  }

  const runId = turnItems[0]?.runId ?? RunId.make(`${routePrefix}:${id}`);
  const visibleTurnItems: OrchestrationV2ProjectedTurnItem[] = turnItems.map((item, index) => ({
    position: index,
    visibility: "local",
    sourceThreadId: item.threadId,
    sourceItemId: item.id,
    item: item.runId === null ? { ...item, runId } : item,
  }));

  const starting =
    isRunning && turnItems.length === 0 && !hasStreamingText
      ? presentProviderStarting({
          instanceId: ProviderInstanceId.make(providerDriver ?? "pending"),
          driver: providerDriver,
          phase: startupPhase,
        })
      : null;

  const latestRun: TimelineLatestRun = {
    runId,
    status: isRunning
      ? "running"
      : status === "failed"
        ? "failed"
        : status === "interrupted"
          ? "interrupted"
          : "completed",
    startedAt,
    completedAt: isRunning ? null : (completedAt ?? startedAt),
    turnEnded: !isRunning,
    ...starting,
  };

  const timelineEntries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems,
    optimisticMessages: [],
    attempts: [],
    nodes: [],
    plans: [],
    resolve: m,
  });

  const rows = deriveMessagesTimelineRows(
    {
      timelineEntries,
      latestRun,
      runningRunId: isRunning ? runId : null,
      expandedRunIds,
      expandedWorkGroupIds,
      isWorking: isRunning,
      activeTurnStartedAt: startedAt,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    },
    m,
  ).filter((row) => !(isRunning && hasStreamingText && row.kind === "thinking"));

  if (rows.length === 0) {
    return null;
  }

  const onToggleTurnFold = (targetRunId: RunId) => {
    setExpandedRunIds((current) => {
      const next = new Set(current);
      if (next.has(targetRunId)) next.delete(targetRunId);
      else next.add(targetRunId);
      return next;
    });
  };

  const onToggleWorkGroup = (groupId: string) => {
    setExpandedWorkGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const sharedState: TimelineRowSharedState = {
    pendingApprovals: EMPTY_APPROVALS,
    respondingRequestIds: [],
    canOperateThread: false,
    onRespondToApproval: undefined,
    citationRequest: null,
    onReplyToResponse: undefined,
    listRef,
    timestampFormat: parentCtx?.timestampFormat ?? settingsTimestampFormat,
    routeThreadKey: `${routePrefix}:${id}`,
    threadRef: null,
    markdownCwd: cwd,
    resolvedTheme: parentCtx?.resolvedTheme ?? appearanceTheme,
    workspaceRoot: cwd,
    skills: [],
    runs: [],
    activeThreadEnvironmentId: environmentId,
    onRevertToTurnCount: NOOP,
    onUseArtifactTemplate: NOOP,
    onSendAppMessage: undefined,
    onAppFullscreenChange: NOOP,
    onRunShellCommand: undefined,
    findActive: false,
    onImageExpand: parentCtx?.onImageExpand ?? NOOP,
    onOpenToolDiff: parentCtx?.onOpenToolDiff,
    renderHtmlRender: undefined,
    turnItemSource: undefined,
    onOpenThread: parentCtx?.onOpenThread ?? NOOP,
    workflowOpening: null,
    onForkFromRun: undefined,
    onToggleTurnFold,
    onToggleAttemptFold: NOOP,
    onFileOpen: parentCtx?.onFileOpen ?? NOOP,
    onFileDownload: parentCtx?.onFileDownload ?? NOOP,
    openPullRequest: parentCtx?.openPullRequest ?? NOOP,
    onToggleWorkGroup,
    onToggleWorkEntry: NOOP,
    onCancelWorktreeSetup: null,
    retryableWorkspacePreparationRunIds: EMPTY_RETRYABLE_RUNS,
    onRetryWorkspacePreparation: null,
    onWorktreeSetupWorkLocally: null,
    onOpenWorktreeSetupTerminal: null,
    workGroupViewState,
  };

  const activityState: TimelineRowActivityState = {
    isWorking: isRunning,
    isCompacting: false,
    isRevertingCheckpoint: false,
    awaitingUser: false,
    isPreparingWorktree: false,
    providerStartingLabel: starting?.providerStartingLabelMsg
      ? messages(starting.providerStartingLabelMsg)
      : null,
    providerStarting: starting?.providerStarting ?? null,
    latestRunId: runId,
    backgroundWorktreeSetup: null,
    liveAnswerPreview: null,
  };

  return (
    <TooltipProvider>
      <TimelineRowActivityCtx value={activityState}>
        <TimelineRowCtx value={sharedState}>
          <div
            className={className ?? "mt-2"}
            data-bot-dispatch-worklog={dataTestAttr === "dispatch" ? id : undefined}
            data-bot-message-worklog={dataTestAttr === "message" ? id : undefined}
          >
            {rows.map((row) => {
              const isExpandedToolGroup = row.kind === "work" && row.isExpandedToolGroup;
              const isWorkLogRow =
                row.kind === "work" ||
                row.kind === "work-live" ||
                row.kind === "work-toggle" ||
                row.kind === "thinking";
              const isExpandedToolGroupHeader =
                (row.kind === "work-toggle" ||
                  row.kind === "work-live" ||
                  row.kind === "thinking") &&
                row.expanded === true;

              if (isWorkLogRow) {
                return (
                  <WorkLogBlock
                    key={row.id}
                    continues={row.continuesWorkLog}
                    layout={
                      isExpandedToolGroup
                        ? "group-content"
                        : isExpandedToolGroupHeader
                          ? "group-header"
                          : "standalone"
                    }
                  >
                    {row.kind === "work" ? (
                      <WorkGroupSection
                        anchorKey={row.id}
                        groupedEntries={row.groupedEntries}
                        isExpandedToolGroup={row.isExpandedToolGroup}
                        displayLabel={row.displayLabel}
                      />
                    ) : null}
                    {row.kind === "work-live" ? <LiveWorkEntryTimelineRow row={row} /> : null}
                    {row.kind === "work-toggle" ? <WorkGroupToggleTimelineRow row={row} /> : null}
                    {row.kind === "thinking" ? <ThinkingTimelineRow row={row} /> : null}
                  </WorkLogBlock>
                );
              }
              if (row.kind === "working") {
                return (
                  <div key={row.id} className="pb-1.5">
                    <WorkingTimelineRow row={row} />
                  </div>
                );
              }
              if (row.kind === "turn-fold") {
                return (
                  <div key={row.id} className="pb-1.5">
                    <BotTurnFoldRow
                      row={row}
                      timestampFormat={sharedState.timestampFormat}
                      onToggle={() => onToggleTurnFold(row.runId)}
                    />
                  </div>
                );
              }
              if (row.kind === "viewed-images") {
                return (
                  <div key={row.id} className="pb-2">
                    <ViewedImagesTimelineRow row={row} />
                  </div>
                );
              }
              return null;
            })}
          </div>
        </TimelineRowCtx>
      </TimelineRowActivityCtx>
    </TooltipProvider>
  );
}

export function BotMessageWorkLog({
  message,
  environmentId,
  cwd,
}: {
  readonly message: BotChatMessage;
  readonly environmentId: EnvironmentId;
  readonly cwd?: string | undefined;
}) {
  return (
    <BotWorkLog
      id={message.id}
      status={message.status ?? "completed"}
      providerDriver={message.providerDriver}
      startupPhase={message.startupPhase}
      startedAt={message.startedAt ?? message.createdAt}
      completedAt={message.completedAt ?? message.createdAt}
      turnItems={message.turnItems}
      hasStreamingText={Boolean(message.text.trim())}
      environmentId={environmentId}
      cwd={cwd}
      routePrefix="bot-message"
      className="w-full max-w-[min(96%,690px)]"
      dataTestAttr="message"
    />
  );
}

export function BotDispatchWorkLog({
  card,
  environmentId,
  cwd,
}: {
  readonly card: BotDispatchRequest;
  readonly environmentId: EnvironmentId;
  readonly cwd?: string | undefined;
}) {
  return (
    <BotWorkLog
      id={card.id}
      status={card.status}
      providerDriver={card.providerDriver}
      startupPhase={card.startupPhase}
      startedAt={card.startedAt ?? card.createdAt}
      completedAt={card.updatedAt ?? card.createdAt}
      turnItems={card.turnItems}
      hasStreamingText={Boolean(card.streamingText?.trim())}
      environmentId={environmentId}
      cwd={cwd}
      routePrefix="bot-dispatch"
      className="mt-2"
      dataTestAttr="dispatch"
    />
  );
}
