import { msg, T, useGT, useMessages } from "gt-react";
import { Option } from "effect";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection, SettingsRow } from "./settingsLayout";
import { SourceControlWritingSettingsSection } from "./SourceControlWritingSettings";

export function SourceControlSettingsPanel() {
  const gt = useGT();
  const messages = useMessages();
  const { environment } = useSettingsScope();
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  const discovery = useEnvironmentQuery(
    environmentId === null
      ? null
      : sourceControlEnvironment.discovery({ environmentId, input: {} }),
    messages,
  );

  useLiveRefresh(
    () => {
      if (!discovery.isPending) discovery.refresh();
    },
    { enabled: environmentId !== null, key: "vcs-discovery", intervalMs: null },
  );

  return (
    <SettingsPageContainer>
      <ProjectDefaultsSettings category="source-control" />
      <SettingsSection
        id="source-control"
        title={gt("Version control")}
        headerAction={
          environmentId === null ? null : (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => discovery.refresh()}
              disabled={discovery.isPending}
              aria-label={gt("Rescan server environment")}
            >
              <RefreshIcon refreshing={discovery.isPending} />
            </Button>
          )
        }
      >
        {environmentId === null ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>Connect an environment to inspect its version control tools.</T>
          </p>
        ) : discovery.error !== null ? (
          <p className="px-4 py-3 text-sm text-destructive">{discovery.error}</p>
        ) : (
          (discovery.data?.versionControlSystems ?? []).map((item) => (
            <SettingsRow
              key={item.kind}
              title={item.label}
              description={
                Option.getOrUndefined(item.detail) ??
                (item.status === "missing" ? item.installHint : undefined)
              }
              control={
                Option.getOrNull(item.version) ??
                (item.status === "available"
                  ? messages(msg("Available"))
                  : messages(msg("Missing")))
              }
            />
          ))
        )}
      </SettingsSection>
      <SourceControlWritingSettingsSection />
    </SettingsPageContainer>
  );
}
