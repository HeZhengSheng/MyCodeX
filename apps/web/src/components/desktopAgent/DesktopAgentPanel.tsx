import {
  DEFAULT_DESKTOP_AGENT_SETTINGS,
  type DesktopAgentBenchResult,
  type DesktopAgentDoctorResult,
  type DesktopAgentMode,
  type DesktopAgentWindowSummary,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  CheckCircle2,
  Clock,
  Eraser,
  Mic,
  MicOff,
  Monitor,
  Play,
  Radio,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from "lucide-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { desktopAgentEnvironment, useDesktopAgentState } from "~/state/desktopAgent";
import { useAtomCommand } from "~/state/use-atom-command";

interface DesktopAgentPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible?: boolean;
  readonly onClose?: () => void;
  readonly headerPrefix?: ReactNode;
}

type PanelSubTab = "tasks" | "timings" | "diagnostics";

const MODES: readonly DesktopAgentMode[] = ["dry-run", "background", "guide", "drive"];

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

export function DesktopAgentPanel({ threadRef, onClose, headerPrefix }: DesktopAgentPanelProps) {
  const gt = useGT();
  const environmentId = threadRef.environmentId;
  const { snapshot, liveTranscripts, error } = useDesktopAgentState(environmentId);
  const envSettings = useEnvironmentSettings(environmentId, (s) => s.desktopAgent);
  const settings = envSettings ?? DEFAULT_DESKTOP_AGENT_SETTINGS;
  const updateEnvSettings = useUpdateEnvironmentSettings(environmentId);

  const runTask = useAtomCommand(desktopAgentEnvironment.runTask);
  const stopAgent = useAtomCommand(desktopAgentEnvironment.stop);
  const confirmAction = useAtomCommand(desktopAgentEnvironment.confirm);
  const setMode = useAtomCommand(desktopAgentEnvironment.setMode);
  const clearDrawings = useAtomCommand(desktopAgentEnvironment.clearDrawings);
  const listWindows = useAtomCommand(desktopAgentEnvironment.listWindows);
  const runDoctor = useAtomCommand(desktopAgentEnvironment.doctor);
  const runBench = useAtomCommand(desktopAgentEnvironment.bench);
  const transcribe = useAtomCommand(desktopAgentEnvironment.transcribe);
  const startLive = useAtomCommand(desktopAgentEnvironment.startLive);
  const stopLive = useAtomCommand(desktopAgentEnvironment.stopLive);

  const [prompt, setPrompt] = useState("");
  const [subTab, setSubTab] = useState<PanelSubTab>("tasks");
  const [windows, setWindows] = useState<ReadonlyArray<DesktopAgentWindowSummary>>([]);
  const [doctorResult, setDoctorResult] = useState<DesktopAgentDoctorResult | null>(null);
  const [benchResult, setBenchResult] = useState<DesktopAgentBenchResult | null>(null);
  const [recording, setRecording] = useState(false);
  const [busyDoctor, setBusyDoctor] = useState(false);
  const [busyBench, setBusyBench] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const handleRunTask = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = prompt.trim();
    if (!text) return;
    setPrompt("");
    const res = await runTask({ environmentId, input: { text } });
    if (res._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt("Desktop task failed"),
        description: String(res.cause),
      });
    }
  };

  const handleModeSwitch = async (nextMode: DesktopAgentMode) => {
    if (nextMode === "drive" && !settings.allowDriveMode) {
      toastManager.add({
        type: "warning",
        title: gt("Drive mode disabled"),
        description: gt("Enable Drive Mode in Desktop Agent Settings before switching to Drive."),
      });
      return;
    }
    await setMode({
      environmentId,
      input: {
        mode: nextMode,
        targetApp: snapshot.targetApp,
        captureScope: snapshot.captureScope,
      },
    });
  };

  const handleRefreshWindows = async () => {
    const res = await listWindows({ environmentId, input: {} });
    if (res._tag === "Success") {
      setWindows(res.value.windows);
    }
  };

  const handleTogglePrivateScope = async () => {
    if (snapshot.captureScope === "app") {
      await setMode({
        environmentId,
        input: { mode: snapshot.mode, captureScope: "screen", targetApp: null },
      });
      await updateEnvSettings({
        desktopAgent: { captureScope: "screen", privateTargetApp: null },
      });
      return;
    }
    await handleRefreshWindows();
    const firstWindow = windows[0];
    const target = snapshot.targetApp || firstWindow?.processName || null;
    await setMode({
      environmentId,
      input: { mode: snapshot.mode, captureScope: "app", targetApp: target },
    });
    await updateEnvSettings({
      desktopAgent: { captureScope: "app", privateTargetApp: target },
    });
  };

  const handleSelectTargetApp = async (processName: string) => {
    const nextTarget = processName || null;
    await setMode({
      environmentId,
      input: {
        mode: snapshot.mode,
        captureScope: nextTarget ? "app" : "screen",
        targetApp: nextTarget,
      },
    });
    await updateEnvSettings({
      desktopAgent: {
        captureScope: nextTarget ? "app" : "screen",
        privateTargetApp: nextTarget,
      },
    });
  };

  const handleToggleMic = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        for (const track of stream.getTracks()) track.stop();
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const buf = new Uint8Array(await blob.arrayBuffer());
        const res = await transcribe({
          environmentId,
          input: {
            audioBase64: uint8ToBase64(buf),
            mimeType,
            runTask: true,
          },
        });
        if (res._tag === "Success" && res.value.text) {
          toastManager.add({
            type: "success",
            title: gt("Voice transcribed"),
            description: res.value.text,
          });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Microphone unavailable"),
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRunDoctor = async (ping: boolean) => {
    setBusyDoctor(true);
    try {
      const res = await runDoctor({
        environmentId,
        input: { ping, pingSpec: settings.plannerModel },
      });
      if (res._tag === "Success") {
        setDoctorResult(res.value);
      }
    } finally {
      setBusyDoctor(false);
    }
  };

  const handleRunBench = async () => {
    setBusyBench(true);
    try {
      const res = await runBench({ environmentId, input: { runs: 3 } });
      if (res._tag === "Success") {
        setBenchResult(res.value);
      }
    } finally {
      setBusyBench(false);
    }
  };

  const statusTone =
    snapshot.status === "error"
      ? "destructive"
      : snapshot.status === "confirming" || snapshot.status === "paused"
        ? "warning"
        : snapshot.status === "acting" || snapshot.status === "thinking"
          ? "info"
          : "secondary";

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          {headerPrefix}
          <Monitor className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">
            <T>Windows Desktop Agent</T>
          </span>
          <Badge variant={statusTone}>{snapshot.status}</Badge>
          {!snapshot.available ? <Badge variant="outline">{gt("Sidecar Missing")}</Badge> : null}
        </div>
        <div className="flex items-center gap-1.5">
          {isElectron ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => void window.desktopBridge?.desktopAgent.toggleCommandBar()}
            >
              <AppWindow className="size-3.5" />
              <T>Overlay Bar</T>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="destructive"
            onClick={() => void stopAgent({ environmentId, input: {} })}
          >
            <Square className="size-3.5" />
            <T>Stop (Esc×2)</T>
          </Button>
          <Link to="/settings/desktop-agent">
            <Button size="icon-xs" variant="ghost" aria-label={gt("Desktop Agent settings")}>
              <Settings2 className="size-3.5" />
            </Button>
          </Link>
          {onClose ? (
            <Button size="icon-xs" variant="ghost" onClick={onClose} aria-label={gt("Close panel")}>
              <X className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>

      {error || !snapshot.available ? (
        <div className="mx-3 mt-3 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            {error ??
              snapshot.unavailableReason ??
              gt("Desktop Agent binary unavailable. Run build:desktop-agent.")}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1">
          {MODES.map((mode) => (
            <Button
              key={mode}
              size="xs"
              variant={snapshot.mode === mode ? "default" : "outline"}
              onClick={() => void handleModeSwitch(mode)}
            >
              {mode}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant={snapshot.captureScope === "app" ? "default" : "outline"}
            onClick={() => void handleTogglePrivateScope()}
          >
            {snapshot.captureScope === "app" ? gt("Private App") : gt("Full Screen")}
          </Button>
          {snapshot.captureScope === "app" ? (
            <>
              <select
                className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                value={snapshot.targetApp ?? ""}
                onChange={(e) => void handleSelectTargetApp(e.target.value)}
                onFocus={() => void handleRefreshWindows()}
              >
                <option value="">{gt("Pick target app...")}</option>
                {windows.map((w) => (
                  <option key={`${w.hwnd}-${w.processName}`} value={w.processName}>
                    {w.processName}: {w.title.slice(0, 36)}
                  </option>
                ))}
              </select>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => void handleRefreshWindows()}
                aria-label={gt("Refresh open windows")}
              >
                <RefreshCw className="size-3" />
              </Button>
            </>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void clearDrawings({ environmentId, input: {} })}
            disabled={snapshot.drawings.length === 0 && snapshot.lastReplyCard === null}
          >
            <Eraser className="size-3.5" />
            <T>Clear Overlay</T>
          </Button>
        </div>
      </div>

      {snapshot.pendingConfirmation ? (
        <div className="mx-3 mt-3 flex flex-col gap-2 rounded-md border border-warning/50 bg-warning/10 p-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-warning-foreground">
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="size-4" />
              <T>Confirmation Required</T>
            </span>
            <Badge variant="outline">{snapshot.pendingConfirmation.risk}</Badge>
          </div>
          <code className="rounded bg-background/80 px-2 py-1 text-xs">
            {snapshot.pendingConfirmation.commandLine}
          </code>
          <p className="text-xs text-muted-foreground">{snapshot.pendingConfirmation.reason}</p>
          <div className="flex justify-end gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void confirmAction({
                  environmentId,
                  input: {
                    confirmationId: snapshot.pendingConfirmation!.confirmationId,
                    approved: false,
                  },
                })
              }
            >
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              variant="default"
              onClick={() =>
                void confirmAction({
                  environmentId,
                  input: {
                    confirmationId: snapshot.pendingConfirmation!.confirmationId,
                    approved: true,
                  },
                })
              }
            >
              <T>Allow Once</T>
            </Button>
          </div>
        </div>
      ) : null}

      <form
        onSubmit={(e) => void handleRunTask(e)}
        className="flex flex-col gap-2 border-b border-border p-3"
      >
        <div className="flex items-center gap-2">
          <Input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={gt("Type a Windows desktop instruction (text-first, muted by default)...")}
            className="flex-1"
          />
          <Button type="submit" size="sm" disabled={!prompt.trim()}>
            <Play className="size-3.5" />
            <T>Run</T>
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={recording ? "destructive" : "outline"}
              onClick={() => void handleToggleMic()}
            >
              {recording ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
              {recording ? gt("Stop Mic") : gt("Push-to-Talk")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={snapshot.live.active ? "default" : "outline"}
              onClick={() =>
                void (snapshot.live.active
                  ? stopLive({ environmentId, input: {} })
                  : startLive({ environmentId, input: {} }))
              }
            >
              <Radio className="size-3.5" />
              {snapshot.live.active ? gt("Live On") : gt("Live Mode")}
            </Button>
          </div>
          <span>
            <T>
              Planner: <Var>{settings.plannerModel}</Var>
            </T>
          </span>
        </div>
      </form>

      {snapshot.lastReplyCard || snapshot.lastSay ? (
        <div className="mx-3 mt-2 rounded-md border border-border bg-card p-2.5 text-xs">
          {snapshot.lastReplyCard ? (
            <>
              <div className="mb-1 font-medium text-foreground">
                {snapshot.lastReplyCard.title ?? gt("Answer")}
              </div>
              <div className="whitespace-pre-wrap text-muted-foreground">
                {snapshot.lastReplyCard.markdown}
              </div>
            </>
          ) : (
            <div className="text-muted-foreground">{snapshot.lastSay}</div>
          )}
        </div>
      ) : null}

      <div className="flex items-center gap-1 border-b border-border px-3 pt-2">
        {(
          [
            ["tasks", gt("Tasks & Steps")],
            ["timings", gt("6-Clock Timings")],
            ["diagnostics", gt("Doctor & Bench")],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="xs"
            variant={subTab === key ? "secondary" : "ghost"}
            onClick={() => setSubTab(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-3">
          {subTab === "tasks" ? (
            <>
              {liveTranscripts.length > 0 ? (
                <div className="rounded-md border border-border bg-card p-2.5 text-xs">
                  <div className="mb-1 font-medium">
                    <T>Live Transcript</T>
                  </div>
                  {liveTranscripts.map((line) => (
                    <div
                      key={`${line.role}:${line.text}:${line.final ? "1" : "0"}`}
                      className="py-0.5 text-muted-foreground"
                    >
                      <span className="font-semibold text-foreground">{line.role}: </span>
                      {line.text}
                    </div>
                  ))}
                </div>
              ) : null}

              {snapshot.tasks.length === 0 && !snapshot.activeTask ? (
                <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  <T>
                    No desktop tasks run yet. Enter an instruction above or press Alt+Space
                    anywhere.
                  </T>
                </div>
              ) : (
                snapshot.tasks.map((task) => (
                  <div
                    key={task.id}
                    className="rounded-md border border-border bg-card p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{task.text}</span>
                      <div className="flex items-center gap-1">
                        <Badge variant="outline">{task.mode}</Badge>
                        <Badge
                          variant={
                            task.state === "failed"
                              ? "destructive"
                              : task.state === "completed"
                                ? "secondary"
                                : "info"
                          }
                        >
                          {task.state}
                        </Badge>
                      </div>
                    </div>
                    {task.steps.length > 0 ? (
                      <div className="mt-2 flex flex-col gap-1 border-t border-border/60 pt-1.5">
                        {task.steps.map((step) => (
                          <div
                            key={`${task.id}-${step.index}`}
                            className="flex items-center justify-between gap-2 font-mono text-2xs"
                          >
                            <span className="truncate text-foreground">{step.line}</span>
                            <span className="shrink-0 text-muted-foreground">
                              {step.status}
                              {step.via ? ` (${step.via})` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {task.error ? (
                      <div className="mt-1.5 text-destructive">{task.error}</div>
                    ) : null}
                  </div>
                ))
              )}
            </>
          ) : null}

          {subTab === "timings" ? (
            snapshot.timings.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                <T>No 6-clock action timings recorded yet.</T>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-2xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5">{gt("Command")}</th>
                      <th className="px-2 py-1.5">{gt("Obs")}</th>
                      <th className="px-2 py-1.5">{gt("Net")}</th>
                      <th className="px-2 py-1.5">{gt("Inf")}</th>
                      <th className="px-2 py-1.5">{gt("Disp")}</th>
                      <th className="px-2 py-1.5">{gt("Total")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.timings.map((t) => (
                      <tr
                        key={`${t.turn}-${t.index}-${t.command}`}
                        className="border-b border-border/60"
                      >
                        <td className="max-w-36 truncate px-2 py-1 font-mono">{t.command}</td>
                        <td className="px-2 py-1">{t.observationMs ?? "-"}</td>
                        <td className="px-2 py-1">{t.transportMs ?? "-"}</td>
                        <td className="px-2 py-1">{t.inferenceMs ?? "-"}</td>
                        <td className="px-2 py-1">{t.dispatchMs ?? "-"}</td>
                        <td className="px-2 py-1 font-medium">{t.totalMs ?? "-"} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}

          {subTab === "diagnostics" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyDoctor}
                  onClick={() => void handleRunDoctor(false)}
                >
                  <Activity className="size-3.5" />
                  <T>Run Doctor</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyDoctor}
                  onClick={() => void handleRunDoctor(true)}
                >
                  <Activity className="size-3.5" />
                  <T>Doctor + Ping Model</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyBench}
                  onClick={() => void handleRunBench()}
                >
                  <Clock className="size-3.5" />
                  <T>Run Bench (3x)</T>
                </Button>
              </div>

              {doctorResult ? (
                <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-2.5 text-xs">
                  {doctorResult.checks.map((c) => (
                    <div key={c.id} className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-foreground">{c.label}</div>
                        <div className="text-muted-foreground">{c.detail}</div>
                      </div>
                      {c.status === "pass" ? (
                        <CheckCircle2 className="size-4 shrink-0 text-success" />
                      ) : c.status === "warn" ? (
                        <AlertTriangle className="size-4 shrink-0 text-warning" />
                      ) : (
                        <XCircle className="size-4 shrink-0 text-destructive" />
                      )}
                    </div>
                  ))}
                </div>
              ) : null}

              {benchResult ? (
                <div className="rounded-md border border-border bg-card p-2.5 text-xs">
                  <div className="mb-1.5 flex items-center justify-between font-medium">
                    <T>Latency Benchmark</T>
                    <span>
                      <T>
                        median <Var>{benchResult.medianMs}</Var> ms, p95{" "}
                        <Var>{benchResult.p95Ms}</Var> ms,{" "}
                        <Var>{Math.round(benchResult.successRate * 100)}</Var>% ok
                      </T>
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 text-muted-foreground">
                    {benchResult.details.map((d) => (
                      <div key={d.runIndex} className="flex justify-between font-mono text-2xs">
                        <span>
                          #{d.runIndex} ({d.mode})
                        </span>
                        <span>
                          <T>
                            cap <Var>{d.captureToModelMs}</Var> ms, post{" "}
                            <Var>{d.modelToPostMs}</Var> ms, total <Var>{d.firstActionMs}</Var> ms
                          </T>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
