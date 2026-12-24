import type { BotId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { type ComponentProps, type RefObject, useId, useRef, useState } from "react";

import { collapseExpandedComposerCursor, detectComposerTrigger } from "../../composer-logic";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import { ComposerCommandMenu, composerSuggestionOptionId } from "../chat/ComposerCommandMenu";
import { useTheme } from "../../hooks/useTheme";
import {
  BotMentionDirectoryContext,
  type BotMentionCandidate,
  formatBotMention,
  matchBotMentions,
} from "./botMentions";

export function BotPromptEditor(props: {
  readonly botId: BotId;
  readonly botName?: string;
  readonly bots: ReadonlyArray<BotMentionCandidate>;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSend: () => void;
  readonly onPaste?: ComponentProps<typeof ComposerPromptEditorTiptap>["onPaste"];
  readonly editorRef?: RefObject<ComposerPromptEditorHandle | null>;
  readonly disabled: boolean;
  readonly embedded?: boolean;
  readonly capsule?: boolean;
}) {
  const gt = useGT();
  const internalEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const editor = props.editorRef ?? internalEditorRef;
  const [cursor, setCursor] = useState({ collapsed: 0, expanded: 0 });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const listId = useId();
  const { resolvedTheme } = useTheme();
  const trigger = detectComposerTrigger(props.value, cursor.expanded);
  const matches =
    !dismissed && trigger?.kind === "path"
      ? matchBotMentions(props.bots, trigger.query, props.botId)
      : [];
  const selected = matches.find((bot) => bot.id === highlight) ?? matches[0];
  const pick = (bot: { readonly name: string; readonly mentionToken: string }) => {
    if (!trigger || trigger.kind !== "path") return;
    const prefix = props.value.slice(0, trigger.rangeStart);
    const mention = `${formatBotMention(bot)} `;
    const value = prefix + mention + props.value.slice(trigger.rangeEnd);
    const expanded = prefix.length + mention.length;
    const collapsed = collapseExpandedComposerCursor(value, expanded);
    props.onChange(value);
    setCursor({ collapsed, expanded });
    setHighlight(null);
    editor.current?.focus();
  };

  return (
    <div
      className={
        props.embedded
          ? "relative min-w-0 flex-1"
          : "relative min-w-0 flex-1 rounded-lg border bg-background"
      }
    >
      {matches.length !== 0 && (
        <div className="absolute inset-x-0 bottom-full z-10 mb-1">
          <ComposerCommandMenu
            listId={listId}
            triggerKind="path"
            items={matches.map((bot) => ({
              id: bot.id,
              mentionToken: bot.mentionToken,
              type: "bot",
              name: bot.name,
              avatar: bot.avatar,
              avatarColor: bot.avatarColor,
              label: `@${bot.name}`,
              description: bot.paused
                ? bot.roleTitle
                  ? gt("{role} · 已暂停", { role: bot.roleTitle })
                  : gt("已暂停")
                : bot.roleTitle || gt("Bot"),
            }))}
            activeItemId={selected?.id ?? null}
            resolvedTheme={resolvedTheme}
            isLoading={false}
            emptyStateText={gt("没有匹配的 Bot")}
            onHighlightedItemChange={setHighlight}
            onSelect={(item) => {
              if (item.type === "bot") pick(item);
            }}
          />
        </div>
      )}
      <BotMentionDirectoryContext value={props.bots}>
        <ComposerPromptEditorTiptap
          editorRef={editor}
          value={props.value}
          cursor={props.value === "" ? 0 : cursor.collapsed}
          contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
          skills={[]}
          disabled={props.disabled}
          placeholder={
            props.botName
              ? gt("给 {name} 发消息，输入 @ 协同其他 Bot…", { name: props.botName })
              : gt("输入消息、粘贴或拖拽图片与文件，使用 @ 提及 Bot")
          }
          ariaLabel={gt("Bot 消息")}
          suggestionListId={selected ? listId : undefined}
          activeSuggestionId={
            selected ? composerSuggestionOptionId(listId, selected.id) : undefined
          }
          className={
            props.capsule
              ? "min-h-9 px-1.5 py-1.5 text-sm"
              : props.embedded
                ? "min-h-11 px-3.5 pt-3 pb-1.5 text-sm"
                : "min-h-14 px-3 py-2 text-sm"
          }
          onChange={(value, collapsed, expanded) => {
            props.onChange(value);
            setCursor({ collapsed, expanded });
            setDismissed(false);
          }}
          onPaste={props.onPaste ?? (() => {})}
          onCommandKeyDown={(key, event) => {
            if (event.isComposing) return false;
            if (selected && (key === "ArrowDown" || key === "ArrowUp")) {
              const index = matches.indexOf(selected);
              const next =
                matches[(index + (key === "ArrowUp" ? -1 : 1) + matches.length) % matches.length];
              if (next) setHighlight(next.id);
              return true;
            }
            if (selected && key === "Escape") {
              setDismissed(true);
              return true;
            }
            if (key === "Enter" && !event.shiftKey) {
              if (selected) pick(selected);
              else props.onSend();
              return true;
            }
            return false;
          }}
        />
      </BotMentionDirectoryContext>
    </div>
  );
}
