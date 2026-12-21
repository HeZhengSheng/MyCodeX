import { useAtomValue } from "@effect/atom-react";
import { DEFAULT_SERVER_SETTINGS, type BotRecord, type EnvironmentId } from "@t3tools/contracts";
import { useGT, T, Var } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { useState } from "react";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { toastManager } from "../ui/toast";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";
import { decodeModelRef, encodeModelRef, formatBotModelDisplay } from "./BotEditorDialog";

export function BotModelSummary({ bot }: { bot: BotRecord }) {
  const gt = useGT();
  return (
    <span className="break-all text-xs text-muted-foreground">
      {[
        gt("主模型 {model}", { model: formatBotModelDisplay(bot.primaryModel) }),
        bot.fallbackModel &&
          gt("备用 {model}", { model: formatBotModelDisplay(bot.fallbackModel) }),
        bot.reflectionModel &&
          gt("反思 {model}", { model: formatBotModelDisplay(bot.reflectionModel) }),
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

type Change = string | null | undefined;
function ModelField({
  label,
  required = false,
  value,
  onChange,
  environmentId,
}: {
  label: string;
  required?: boolean;
  value: Change;
  onChange: (value: Change) => void;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const unified = useEnvironmentSettings(environmentId);
  const entries = providerInstanceEntriesFor(providers, settings ?? DEFAULT_SERVER_SETTINGS, null);
  const { instanceId, model } = decodeModelRef(value ?? undefined, entries);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-32 text-sm font-medium">{label}</span>
      <select
        aria-label={label}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        value={value === undefined ? "keep" : value === null ? "clear" : "set"}
        onChange={(e) =>
          onChange(
            e.target.value === "keep"
              ? undefined
              : e.target.value === "clear"
                ? null
                : entries.length
                  ? encodeModelRef(instanceId, model)
                  : "",
          )
        }
      >
        <option value="keep">{gt("保持不变")}</option>
        <option value="set">{gt("设置为")}</option>
        {!required && <option value="clear">{gt("清空")}</option>}
      </select>
      {typeof value === "string" && (
        <div className="min-w-40 flex-1">
          {entries.length ? (
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={instanceId}
              model={model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={getCustomModelOptionsByInstance(
                unified,
                providers,
                instanceId,
                model,
              )}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onInstanceModelChange={(id, m) => onChange(encodeModelRef(id, m))}
            />
          ) : (
            <Input
              aria-label={gt("{label}名称", { label })}
              placeholder={gt("输入模型名称")}
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
          )}
        </div>
      )}
    </div>
  );
}

export function BotBulkModelsDialog({
  environmentId,
  bots,
  onClose,
}: {
  environmentId: EnvironmentId;
  bots: readonly BotRecord[];
  onClose: () => void;
}) {
  const gt = useGT();
  const update = useAtomCommand(serverEnvironment.bulkUpdateBotModels);
  const [selected, setSelected] = useState(() => new Set(bots.map((b) => b.id)));
  const [primary, setPrimary] = useState<string>();
  const [fallback, setFallback] = useState<Change>();
  const [reflection, setReflection] = useState<Change>();
  const [saving, setSaving] = useState(false);
  const botIds = bots.filter((b) => selected.has(b.id)).map((b) => b.id);
  const changes = [primary, fallback, reflection];
  const disabled =
    saving ||
    !botIds.length ||
    changes.every((v) => v === undefined) ||
    changes.some((v) => typeof v === "string" && (!v.trim() || v.trim().endsWith("::")));
  async function apply() {
    if (disabled) return;
    setSaving(true);
    try {
      const result = await update({
        environmentId,
        input: {
          botIds,
          ...(primary !== undefined ? { primaryModel: primary.trim() } : {}),
          ...(fallback !== undefined ? { fallbackModel: fallback?.trim() ?? null } : {}),
          ...(reflection !== undefined ? { reflectionModel: reflection?.trim() ?? null } : {}),
        },
      });
      if (result._tag === "Success") {
        toastManager.add({
          type: "success",
          title: gt("已更新 {count} 个 Bot", { count: result.value.updatedCount }),
        });
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-2xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            <T>批量配置模型</T>
          </DialogTitle>
          <DialogDescription>
            <T>下一轮对话或反思时生效。清空反思模型后，反思会使用备用模型或主模型。</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <ModelField
              environmentId={environmentId}
              label={gt("主执行模型")}
              required
              value={primary}
              onChange={(v) => setPrimary(v ?? undefined)}
            />
            <ModelField
              environmentId={environmentId}
              label={gt("撞限额备用模型")}
              value={fallback}
              onChange={setFallback}
            />
            <ModelField
              environmentId={environmentId}
              label={gt("反思模型")}
              value={reflection}
              onChange={setReflection}
            />
            <div className="flex items-center justify-between border-t pt-3 text-sm">
              <span>
                {gt("已选 {count} / {total} 个 Bot", { count: botIds.length, total: bots.length })}
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setSelected(new Set(botIds.length === bots.length ? [] : bots.map((b) => b.id)))
                }
              >
                {botIds.length === bots.length ? gt("取消全选") : gt("全选")}
              </Button>
            </div>
            <div className="max-h-64 divide-y overflow-auto rounded-lg border">
              {bots.map((bot) => (
                <label
                  key={bot.id}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(bot.id)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(bot.id);
                      else next.delete(bot.id);
                      setSelected(next);
                    }}
                  />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="break-all text-sm font-medium">
                      <Var>{bot.name}</Var>
                      {bot.paused && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          <T>已暂停</T>
                        </span>
                      )}
                    </span>
                    <BotModelSummary bot={bot} />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            <T>取消</T>
          </Button>
          <Button disabled={disabled} onClick={() => void apply()}>
            {gt("应用到 {count} 个 Bot", { count: botIds.length })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
