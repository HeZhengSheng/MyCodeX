import { useAtomValue } from "@effect/atom-react";
import type { BotRecord, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { BotIcon, ExternalLinkIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar } from "../bots/BotAvatar";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Switch } from "../ui/switch";
import { BotEditorDialog, formatBotModelDisplay } from "./BotEditorDialog";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

const botsListAtom = environmentAtomList("web-bots-list", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

function BotsSettingsContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const queries = useAtomValue(botsListAtom(environmentIdsKey([environmentId])));
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);

  const [botDialog, setBotDialog] = useState<{ editing?: BotRecord } | null>(null);

  const firstQuery = queries[0];
  const bots: ReadonlyArray<BotRecord> = firstQuery
    ? AsyncResult.getOrElse(firstQuery, () => ({ bots: [] as ReadonlyArray<BotRecord> })).bots
    : [];

  const handleDeleteBot = async (bot: BotRecord) => {
    const confirmed = await requestConfirmDialog(
      gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
        name: bot.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    await deleteBot({
      environmentId,
      input: { id: bot.id },
    });
  };

  return (
    <>
      <SettingsSection
        id={searchableSetting("bots-list").id}
        title={gt("数字员工 Bot 管理（纯本地工作区）")}
        icon={<BotIcon className="size-4 text-muted-foreground" />}
        headerAction={
          <Button size="xs" onClick={() => setBotDialog({})}>
            <PlusIcon className="size-3.5" />
            <T>新建 Bot</T>
          </Button>
        }
      >
        {bots.length === 0 ? (
          <div className="p-6">
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>还没有数字员工 Bot</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>为数据开发、BI 运维或 AI 培训老师创建独立工作区。</T>
                </EmptyDescription>
              </EmptyHeader>
              <Button size="sm" onClick={() => setBotDialog({})}>
                <PlusIcon className="size-3.5" />
                <T>新建第一个 Bot</T>
              </Button>
            </Empty>
          </div>
        ) : (
          bots.map((bot) => {
            const modelText = bot.fallbackModel
              ? `${formatBotModelDisplay(bot.primaryModel)} → ${formatBotModelDisplay(bot.fallbackModel)}`
              : formatBotModelDisplay(bot.primaryModel);
            return (
              <SettingsRow
                key={bot.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <BotAvatar {...bot} />
                    <span>{bot.name}</span>
                    <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                      {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
                    </Badge>
                  </span>
                }
                description={gt("模型：{model} · 工作区：{dir}", {
                  model: modelText,
                  dir: bot.workspaceDir,
                })}
                control={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Switch
                      checked={!bot.paused}
                      onCheckedChange={(checked) =>
                        void setPaused({
                          environmentId,
                          input: { id: bot.id, paused: !checked },
                        })
                      }
                      aria-label={gt("切换 {name} 运行状态", { name: bot.name })}
                    />
                    <Link to="/bots/$botId" params={{ botId: bot.id }}>
                      <Button size="xs" variant="secondary">
                        <ExternalLinkIcon className="size-3" />
                        <T>工作台</T>
                      </Button>
                    </Link>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setBotDialog({ editing: bot })}
                    >
                      <PencilIcon className="size-3" />
                      <T>编辑</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={gt("删除 {name}", { name: bot.name })}
                      onClick={() => void handleDeleteBot(bot)}
                    >
                      <Trash2Icon className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                }
              />
            );
          })
        )}
      </SettingsSection>

      {botDialog ? (
        <BotEditorDialog
          environmentId={environmentId}
          {...(botDialog.editing ? { initial: botDialog.editing } : {})}
          onClose={() => setBotDialog(null)}
        />
      ) : null}
    </>
  );
}

export function BotsSettingsPanel() {
  const { environments } = useSettingsScope();
  const connected = environments.find(
    (env) => env.connection.phase === "connected" && env.serverConfig !== null,
  );

  if (!connected) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>请先连接一个本地或远程运行环境，再管理 Bot。</T>
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      <BotsSettingsContent environmentId={connected.environmentId} />
    </SettingsPageContainer>
  );
}
