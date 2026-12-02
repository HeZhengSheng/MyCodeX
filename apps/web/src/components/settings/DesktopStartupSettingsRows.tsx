import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { useEnvironmentQuery } from "~/state/query";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

class DesktopAutoStartLoadError extends Schema.TaggedError<DesktopAutoStartLoadError>()(
  "DesktopAutoStartLoadError",
  { cause: Schema.Defect() },
) {}

const desktopAutoStartState = Atom.make(
  Effect.tryPromise({
    try: () => window.desktopBridge!.autoStart.getState(),
    catch: (cause) => new DesktopAutoStartLoadError({ cause }),
  }),
).pipe(Atom.withLabel("desktop:auto-start:load"));

const trayPreferences = [
  {
    id: "close-to-tray",
    key: "closeToTray",
    description: msg("Keep MX Code running in the background when you close the main window."),
  },
  {
    id: "start-minimized-to-tray",
    key: "startMinimizedToTray",
    description: msg("Keep the main window hidden until you open MX Code from the tray."),
  },
] as const;

export function DesktopStartupSettingsRows() {
  const gt = useGT();
  const resolve = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const autoStart = window.desktopBridge?.autoStart;
  const query = useEnvironmentQuery(autoStart ? desktopAutoStartState : null);
  const [writing, setWriting] = useState(false);

  const setAutoStart = (enabled: boolean) => {
    if (!autoStart || writing) return;
    setWriting(true);
    void autoStart
      .setEnabled(enabled)
      .catch(() => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not change launch at login.")),
          }),
        );
      })
      .finally(() => {
        query.refresh();
        setWriting(false);
      });
  };

  const autoStartDescription = query.error
    ? gt("Could not read the system startup setting.")
    : query.data?.reason === "unpackaged"
      ? gt("Available in installed builds of MX Code.")
      : gt("Open MX Code automatically when you sign in to this computer.");

  return (
    <>
      {trayPreferences.map(({ id, key, description }) => {
        const entry = setting(id);
        const defaultValue = DEFAULT_CLIENT_SETTINGS[key];
        const checked = settings[key];
        return (
          <SettingsRow
            key={id}
            {...entry}
            description={resolve(description)}
            resetAction={
              checked !== defaultValue ? (
                <SettingResetButton
                  ariaLabel={gt("Reset {setting} to default", { setting: entry.title })}
                  onClick={() => updateSettings({ [key]: defaultValue })}
                />
              ) : null
            }
            control={
              <Switch
                aria-label={entry.title}
                checked={checked}
                onCheckedChange={(value) => updateSettings({ [key]: value })}
              />
            }
          />
        );
      })}
      <SettingsRow
        {...setting("launch-at-login")}
        description={autoStartDescription}
        control={
          <Switch
            aria-label={gt("Launch at login")}
            checked={query.data?.enabled ?? false}
            disabled={!query.data?.supported || writing || query.isPending}
            onCheckedChange={setAutoStart}
          />
        }
      />
    </>
  );
}
