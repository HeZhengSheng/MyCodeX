import {
  DEFAULT_DESKTOP_AGENT_SETTINGS,
  type DesktopAgentCatalogModel,
  type DesktopAgentMode,
  type DesktopAgentPointerTolerance,
  type DesktopAgentSpeechModelId,
  type DesktopAgentSpeechModelInfo,
  type DesktopAgentSttProvider,
  type DesktopAgentTtsMode,
  type EnvironmentId,
  settingsSecretLiteral,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  Bot,
  Download,
  Keyboard,
  Mic,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Shield,
  StickyNote,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { desktopAgentEnvironment } from "~/state/desktopAgent";
import { useAtomCommand } from "~/state/use-atom-command";
import { SecretInput } from "./SecretInput";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

type SecretKeyField =
  | "openaiApiKey"
  | "anthropicApiKey"
  | "geminiApiKey"
  | "openrouterApiKey"
  | "deepseekApiKey"
  | "vercelApiKey"
  | "dexterApiKey";

function isSecretConfigured(value: unknown): boolean {
  const lit = settingsSecretLiteral(value as never);
  return lit.trim().length > 0;
}

export function DesktopAgentSettingsPanel() {
  const gt = useGT();
  const { scope } = useSettingsScope();
  const fallbackPrimaryId = usePrimaryEnvironmentId();
  const environmentId: EnvironmentId | null =
    scope.kind === "environment" ? scope.environmentId : fallbackPrimaryId;

  const settings = useScopedSettings((s) => s.desktopAgent ?? DEFAULT_DESKTOP_AGENT_SETTINGS);
  const updateScopedSettings = useUpdateScopedSettings();

  const listModels = useAtomCommand(desktopAgentEnvironment.listModels);
  const listSpeechModels = useAtomCommand(desktopAgentEnvironment.listSpeechModels);
  const installSpeechModel = useAtomCommand(desktopAgentEnvironment.installSpeechModel);
  const removeSpeechModel = useAtomCommand(desktopAgentEnvironment.removeSpeechModel);
  const listAppNotes = useAtomCommand(desktopAgentEnvironment.listAppNotes);
  const addAppNote = useAtomCommand(desktopAgentEnvironment.addAppNote);
  const removeAppNote = useAtomCommand(desktopAgentEnvironment.removeAppNote);
  const clearAppNotes = useAtomCommand(desktopAgentEnvironment.clearAppNotes);
  const runTask = useAtomCommand(desktopAgentEnvironment.runTask);

  const [catalog, setCatalog] = useState<ReadonlyArray<DesktopAgentCatalogModel>>([]);
  const [speechModels, setSpeechModels] = useState<ReadonlyArray<DesktopAgentSpeechModelInfo>>([]);
  const [appNotes, setAppNotes] = useState<Record<string, ReadonlyArray<string>>>({});
  const [newExcludedApp, setNewExcludedApp] = useState("");
  const [newNoteApp, setNewNoteApp] = useState("");
  const [newNoteText, setNewNoteText] = useState("");
  const [secretDrafts, setSecretDrafts] = useState<Partial<Record<SecretKeyField, string>>>({});
  const [cmdShortcut, setCmdShortcut] = useState(settings.commandBarShortcut);
  const [talkShortcut, setTalkShortcut] = useState(settings.talkShortcut);

  const patchDesktopAgent = (patch: Record<string, unknown>) => {
    void updateScopedSettings({ desktopAgent: patch as never });
  };

  const commitSecret = (field: SecretKeyField, value: string) => {
    setSecretDrafts((prev) => ({ ...prev, [field]: "" }));
    patchDesktopAgent({ [field]: value.trim() });
  };

  const clearSecret = (field: SecretKeyField) => {
    setSecretDrafts((prev) => ({ ...prev, [field]: "" }));
    patchDesktopAgent({ [field]: "" });
  };

  const handleLoadModels = async (refresh: boolean) => {
    if (!environmentId) return;
    const res = await listModels({ environmentId, input: { refresh } });
    if (res._tag === "Success") {
      setCatalog(res.value.models);
    }
  };

  const handleLoadSpeechModels = async () => {
    if (!environmentId) return;
    const res = await listSpeechModels({ environmentId, input: {} });
    if (res._tag === "Success") {
      setSpeechModels(res.value.models);
    }
  };

  const handleInstallSpeech = async (modelId: DesktopAgentSpeechModelId) => {
    if (!environmentId) return;
    toastManager.add({ type: "info", title: gt("Downloading speech model"), description: modelId });
    const res = await installSpeechModel({ environmentId, input: { modelId } });
    if (res._tag === "Success") {
      await handleLoadSpeechModels();
      toastManager.add({ type: "success", title: gt("Speech model ready"), description: modelId });
    }
  };

  const handleRemoveSpeech = async (modelId: DesktopAgentSpeechModelId) => {
    if (!environmentId) return;
    await removeSpeechModel({ environmentId, input: { modelId } });
    await handleLoadSpeechModels();
  };

  const handleLoadNotes = async () => {
    if (!environmentId) return;
    const res = await listAppNotes({ environmentId, input: {} });
    if (res._tag === "Success") {
      setAppNotes(res.value.notes);
    }
  };

  const handleAddNote = async () => {
    if (!environmentId || !newNoteApp.trim() || !newNoteText.trim()) return;
    const res = await addAppNote({
      environmentId,
      input: { app: newNoteApp.trim(), note: newNoteText.trim() },
    });
    if (res._tag === "Success") {
      setAppNotes(res.value.notes);
      setNewNoteText("");
    }
  };

  const handleRemoveAppNotes = async (app: string) => {
    if (!environmentId) return;
    const res = await removeAppNote({ environmentId, input: { app } });
    if (res._tag === "Success") {
      setAppNotes(res.value.notes);
    }
  };

  const handleClearAllNotes = async () => {
    if (!environmentId) return;
    const res = await clearAppNotes({ environmentId, input: {} });
    if (res._tag === "Success") {
      setAppNotes(res.value.notes);
    }
  };

  const handleApplyShortcuts = async () => {
    patchDesktopAgent({
      commandBarShortcut: cmdShortcut.trim() || "Alt+Space",
      talkShortcut: talkShortcut.trim() || "Control+Space",
    });
    if (isElectron) {
      const res = await window.desktopBridge?.desktopAgent.setShortcuts({
        toggleCommandBar: cmdShortcut.trim() || "Alt+Space",
        toggleTalk: talkShortcut.trim() || "Control+Space",
      });
      if (res && !res.ok) {
        toastManager.add({
          type: "warning",
          title: gt("Shortcut registration warning"),
          description: res.error ?? "",
        });
        return;
      }
    }
    toastManager.add({ type: "success", title: gt("Desktop shortcuts updated") });
  };

  const handleRunDemoOnboarding = async () => {
    if (!environmentId) return;
    const res = await runTask({
      environmentId,
      input: { text: gt("Offline dry-run demo"), mode: "dry-run", provider: "fake:demo" },
    });
    if (res._tag === "Success") {
      patchDesktopAgent({ onboardingDryRunCompleted: true });
      toastManager.add({
        type: "success",
        title: gt("Dry-run demo completed"),
        description: gt(
          "Verified Windows capture, UIA tree, command parser, and overlay pipeline.",
        ),
      });
    }
  };

  const handleAddExcluded = () => {
    const trimmed = newExcludedApp.trim();
    if (!trimmed || settings.excludedApps.includes(trimmed)) return;
    setNewExcludedApp("");
    patchDesktopAgent({ excludedApps: [...settings.excludedApps, trimmed] });
  };

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="desktop-agent-general"
        title={gt("Windows Desktop Agent (Freefall)")}
        icon={<Monitor className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => void handleRunDemoOnboarding()}>
            <Play className="size-3.5" />
            <T>Run Dry-Run Demo</T>
          </Button>
        }
      >
        <SettingsRow
          title={gt("Enable Windows Desktop Agent")}
          description={gt(
            "Native Win32 screen capture, UIA element tree, overlay annotations, and global command bar.",
          )}
        >
          <Switch
            checked={settings.enabled}
            onCheckedChange={(checked) => patchDesktopAgent({ enabled: checked })}
          />
        </SettingsRow>

        <SettingsRow
          title={gt("Default Control Mode")}
          description={gt(
            "Background operates targets without stealing your cursor; Guide only draws hints; Drive opt-in uses SendInput.",
          )}
        >
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            value={settings.defaultMode}
            onChange={(e) => patchDesktopAgent({ defaultMode: e.target.value as DesktopAgentMode })}
          >
            <option value="background">background</option>
            <option value="dry-run">dry-run</option>
            <option value="guide">guide</option>
            <option value="drive">drive</option>
          </select>
        </SettingsRow>

        <SettingsRow
          title={gt("Allow Drive Mode (SendInput)")}
          description={gt(
            "Opt-in consent required before synthesizing physical mouse and keyboard events.",
          )}
        >
          <Switch
            checked={settings.allowDriveMode}
            onCheckedChange={(checked) => patchDesktopAgent({ allowDriveMode: checked })}
          />
        </SettingsRow>

        <SettingsRow
          title={gt("Irreversible Action Confirmation")}
          description={gt(
            "Pause and require 30s approval before destructive shortcuts or high-risk clicks.",
          )}
        >
          <Switch
            checked={settings.confirmations}
            onCheckedChange={(checked) => patchDesktopAgent({ confirmations: checked })}
          />
        </SettingsRow>

        <SettingsRow
          title={gt("Pointer Takeover Tolerance")}
          description={gt(
            "Assistive tolerance widens small tremor thresholds before pausing background automation.",
          )}
        >
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            value={settings.pointerTolerance}
            onChange={(e) =>
              patchDesktopAgent({
                pointerTolerance: e.target.value as DesktopAgentPointerTolerance,
              })
            }
          >
            <option value="normal">normal</option>
            <option value="assistive">assistive</option>
          </select>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="desktop-agent-models"
        title={gt("Models, Decider, Live & Credentials")}
        icon={<Bot className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => void handleLoadModels(true)}>
            <RefreshCw className="size-3.5" />
            <T>Load Model Catalog</T>
          </Button>
        }
      >
        <SettingsRow
          title={gt("Planner Model Spec")}
          description={gt(
            "Examples: fake:demo, openai:gpt-5.4-mini, anthropic:claude-sonnet-4-5, gemini:gemini-2.5-flash, openrouter:..., deepseek:deepseek-chat, chatgpt:gpt-5.4-mini",
          )}
        >
          <Input
            className="w-72"
            value={settings.plannerModel}
            onChange={(e) => patchDesktopAgent({ plannerModel: e.target.value })}
          />
        </SettingsRow>

        {catalog.length > 0 ? (
          <div className="border-t border-border px-4 py-2">
            <div className="mb-1.5 text-xs text-muted-foreground">
              <T>Select from discovered catalog:</T>
            </div>
            <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto">
              {catalog.slice(0, 40).map((m) => (
                <Button
                  key={m.spec}
                  size="xs"
                  variant={settings.plannerModel === m.spec ? "default" : "outline"}
                  onClick={() => patchDesktopAgent({ plannerModel: m.spec })}
                >
                  {m.spec}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        <SettingsRow
          title={gt("Decider Model")}
          description={gt("local, structured:spec, jev:spec, or nemotron:model")}
        >
          <Input
            className="w-64"
            value={settings.deciderModel}
            onChange={(e) => patchDesktopAgent({ deciderModel: e.target.value })}
          />
        </SettingsRow>

        <SettingsRow
          title={gt("Live Realtime Provider")}
          description={gt("gemini-live:gemini-2.5-flash or openai-realtime:gpt-realtime")}
        >
          <Input
            className="w-64"
            value={settings.liveProvider}
            onChange={(e) => patchDesktopAgent({ liveProvider: e.target.value })}
          />
        </SettingsRow>

        <SettingsRow
          title={gt("Dexter Pointer Lane")}
          description={gt(
            "Delegate pure visual grounding to a local loopback or TLS Dexter-1 WebSocket worker.",
          )}
        >
          <div className="flex items-center gap-2">
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              value={settings.pointerLane}
              onChange={(e) =>
                patchDesktopAgent({ pointerLane: e.target.value as "off" | "dexter" })
              }
            >
              <option value="off">off</option>
              <option value="dexter">dexter</option>
            </select>
            {settings.pointerLane === "dexter" ? (
              <Input
                className="w-56"
                value={settings.dexterUrl}
                onChange={(e) => patchDesktopAgent({ dexterUrl: e.target.value })}
              />
            ) : null}
          </div>
        </SettingsRow>

        <SettingsRow title={gt("OpenAI-Compatible Base URL")}>
          <Input
            className="w-64"
            value={settings.openaiCompatibleBaseUrl}
            onChange={(e) => patchDesktopAgent({ openaiCompatibleBaseUrl: e.target.value })}
          />
        </SettingsRow>

        <SettingsRow title={gt("Nemotron Base URL")}>
          <Input
            className="w-64"
            value={settings.nemotronBaseUrl}
            onChange={(e) => patchDesktopAgent({ nemotronBaseUrl: e.target.value })}
          />
        </SettingsRow>

        {(
          [
            ["openaiApiKey", "OpenAI API Key"],
            ["anthropicApiKey", "Anthropic API Key"],
            ["geminiApiKey", "Gemini API Key"],
            ["openrouterApiKey", "OpenRouter API Key"],
            ["deepseekApiKey", "DeepSeek API Key"],
            ["vercelApiKey", "Vercel AI Gateway Key"],
            ["dexterApiKey", "Dexter Pointer API Key"],
          ] as const
        ).map(([field, label]) => {
          const configured = isSecretConfigured(settings[field]);
          return (
            <SettingsRow key={field} title={label}>
              <div className="flex items-center gap-1.5">
                <SecretInput
                  className="w-64"
                  configured={configured}
                  value={secretDrafts[field] ?? ""}
                  onChange={(e) =>
                    setSecretDrafts((prev) => ({ ...prev, [field]: e.target.value }))
                  }
                  onCommit={(val) => commitSecret(field, val)}
                />
                {configured ? (
                  <Button size="xs" variant="ghost" onClick={() => clearSecret(field)}>
                    <T>Clear</T>
                  </Button>
                ) : null}
              </div>
            </SettingsRow>
          );
        })}
      </SettingsSection>

      <SettingsSection
        id="desktop-agent-speech"
        title={gt("Speech & Voice (Optional, Default Quiet)")}
        icon={<Mic className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => void handleLoadSpeechModels()}>
            <RefreshCw className="size-3.5" />
            <T>Check Local Models</T>
          </Button>
        }
      >
        <SettingsRow
          title={gt("Speech-to-Text (STT) Provider")}
          description={gt(
            "Defaults to off (text-first). Supports cloud STT, strict loopback whisper-local, or local ONNX.",
          )}
        >
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            value={settings.sttProvider}
            onChange={(e) =>
              patchDesktopAgent({ sttProvider: e.target.value as DesktopAgentSttProvider })
            }
          >
            <option value="off">{gt("off (Text-first)")}</option>
            <option value="openai">openai</option>
            <option value="deepseek">deepseek</option>
            <option value="gemini">gemini</option>
            <option value="whisper-local">{gt("whisper-local (loopback)")}</option>
            <option value="parakeet:v3">parakeet:v3</option>
            <option value="canary:180m-flash">canary:180m-flash</option>
            <option value="whisper:small">whisper:small</option>
            <option value="whisper:turbo">whisper:turbo</option>
          </select>
        </SettingsRow>

        <SettingsRow title={gt("Text-to-Speech (TTS) Mode")}>
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            value={settings.ttsMode}
            onChange={(e) => patchDesktopAgent({ ttsMode: e.target.value as DesktopAgentTtsMode })}
          >
            <option value="off">{gt("off (Muted on-screen cards)")}</option>
            <option value="system">{gt("system (Windows System.Speech)")}</option>
            <option value="openai">openai</option>
          </select>
        </SettingsRow>

        <SettingsRow title={gt("STT Language Hint")}>
          <Input
            className="w-40"
            placeholder={gt("zh / en / auto")}
            value={settings.sttLanguage}
            onChange={(e) => patchDesktopAgent({ sttLanguage: e.target.value })}
          />
        </SettingsRow>

        <SettingsRow title={gt("Whisper Local Endpoint")}>
          <Input
            className="w-64"
            value={settings.whisperLocalBaseUrl}
            onChange={(e) => patchDesktopAgent({ whisperLocalBaseUrl: e.target.value })}
          />
        </SettingsRow>

        {speechModels.length > 0 ? (
          <div className="border-t border-border px-4 py-2">
            <div className="mb-2 text-xs font-medium text-foreground">
              <T>On-Demand Speech Models</T>
            </div>
            <div className="flex flex-col gap-2">
              {speechModels.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium">
                      <T>
                        <Var>{m.label}</Var> (<Var>{m.sizeMb}</Var> MB)
                      </T>
                    </div>
                    <div className="text-muted-foreground">{m.notes}</div>
                  </div>
                  {m.installed ? (
                    <Button size="xs" variant="ghost" onClick={() => void handleRemoveSpeech(m.id)}>
                      <Trash2 className="size-3.5" />
                      <T>Remove</T>
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={m.downloading}
                      onClick={() => void handleInstallSpeech(m.id)}
                    >
                      <Download className="size-3.5" />
                      {m.downloading ? `${m.progressPct}%` : gt("Download")}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        id="desktop-agent-hotkeys"
        title={gt("Global Hotkeys")}
        icon={<Keyboard className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => void handleApplyShortcuts()}>
            <T>Apply Hotkeys</T>
          </Button>
        }
      >
        <SettingsRow title={gt("Toggle Command Bar Shortcut")}>
          <Input
            className="w-48"
            value={cmdShortcut}
            onChange={(e) => setCmdShortcut(e.target.value)}
          />
        </SettingsRow>
        <SettingsRow title={gt("Push-to-Talk Shortcut")}>
          <Input
            className="w-48"
            value={talkShortcut}
            onChange={(e) => setTalkShortcut(e.target.value)}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="desktop-agent-privacy"
        title={gt("Privacy & Excluded Apps")}
        icon={<Shield className="size-4 text-muted-foreground" />}
      >
        <SettingsRow
          title={gt("Exclude Sensitive Processes")}
          description={gt("Listed Windows process names are black-masked before JPEG encoding.")}
        >
          <div className="flex items-center gap-1.5">
            <Input
              className="w-48"
              placeholder="1Password.exe"
              value={newExcludedApp}
              onChange={(e) => setNewExcludedApp(e.target.value)}
            />
            <Button size="xs" variant="outline" onClick={handleAddExcluded}>
              <Plus className="size-3.5" />
              <T>Add</T>
            </Button>
          </div>
        </SettingsRow>
        {settings.excludedApps.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 border-t border-border px-4 py-2">
            {settings.excludedApps.map((app) => (
              <Badge key={app} variant="secondary">
                {app}
                <button
                  type="button"
                  className="ml-1"
                  onClick={() =>
                    patchDesktopAgent({
                      excludedApps: settings.excludedApps.filter((entry) => entry !== app),
                    })
                  }
                >
                  ×
                </button>
              </Badge>
            ))}
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        id="desktop-agent-app-notes"
        title={gt("Per-App Notes")}
        icon={<StickyNote className="size-4 text-muted-foreground" />}
        headerAction={
          <div className="flex gap-1.5">
            <Button size="xs" variant="outline" onClick={() => void handleLoadNotes()}>
              <RefreshCw className="size-3.5" />
              <T>Load</T>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void handleClearAllNotes()}>
              <Trash2 className="size-3.5" />
              <T>Clear All</T>
            </Button>
          </div>
        }
      >
        <SettingsRow title={gt("Enable Per-App Notes")}>
          <Switch
            checked={settings.appNotesEnabled}
            onCheckedChange={(checked) => patchDesktopAgent({ appNotesEnabled: checked })}
          />
        </SettingsRow>
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2">
          <Input
            className="w-40"
            placeholder={gt("App (e.g. notepad)")}
            value={newNoteApp}
            onChange={(e) => setNewNoteApp(e.target.value)}
          />
          <Input
            className="min-w-52 flex-1"
            placeholder={gt("Short hint remembered across turns (max 5 per app)")}
            value={newNoteText}
            onChange={(e) => setNewNoteText(e.target.value)}
          />
          <Button size="xs" variant="outline" onClick={() => void handleAddNote()}>
            <T>Add Note</T>
          </Button>
        </div>
        {Object.entries(appNotes).map(([app, notes]) => (
          <div key={app} className="border-t border-border px-4 py-2 text-xs">
            <div className="mb-1 flex items-center justify-between font-medium">
              <span>{app}</span>
              <Button size="xs" variant="ghost" onClick={() => void handleRemoveAppNotes(app)}>
                <Trash2 className="size-3" />
              </Button>
            </div>
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {notes.map((n) => (
                <li key={`${app}:${n}`}>{n}</li>
              ))}
            </ul>
          </div>
        ))}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
