import type { BotId, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { type ComponentProps, type RefObject, useId, useRef, useState } from "react";

import {
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  type ComposerSubmissionIntent,
  detectComposerTrigger,
} from "../../composer-logic";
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
  toBotComposerCommandItem,
} from "./botMentions";

export function BotPromptEditor(props: {
  readonly botId: BotId;
  readonly botName?: string;
  readonly bots: ReadonlyArray<BotMentionCandidate>;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSend: (intent?: ComposerSubmissionIntent) => void;
  readonly onPaste?: ComponentProps<typeof ComposerPromptEditorTiptap>["onPaste"];
  readonly editorRef?: RefObject<ComposerPromptEditorHandle | null>;
  readonly disabled: boolean;
  readonly embedded?: boolean;
  readonly isRunning?: boolean;
  readonly sendShortcut?: ClientSettings["sendShortcut"];
  readonly keybindings?: ResolvedKeybindingsConfig;
  readonly isEditingQueued?: boolean;
  readonly onCancelEdit?: () => void;
  readonly onEditLatestQueued?: () => boolean;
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
  const menuItems = matches.map(toBotComposerCommandItem);
  const selectedItem = menuItems.find((item) => item.id === highlight) ?? menuItems[0];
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
      {menuItems.length !== 0 && (
        <div
          className={
            props.embedded
              ? "absolute inset-x-0 bottom-full z-40 mb-5 sm:mb-6"
              : "absolute inset-x-0 bottom-full z-40 mb-2"
          }
        >
          <ComposerCommandMenu
            listId={listId}
            triggerKind="path"
            items={menuItems}
            activeItemId={selectedItem?.id ?? null}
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
          suggestionListId={selectedItem ? listId : undefined}
          activeSuggestionId={
            selectedItem ? composerSuggestionOptionId(listId, selectedItem.id) : undefined
          }
          {...(props.embedded ? {} : { className: "min-h-14 px-3 py-2 text-sm" })}
          onChange={(value, collapsed, expanded) => {
            props.onChange(value);
            setCursor({ collapsed, expanded });
            setDismissed(false);
          }}
          onPaste={props.onPaste ?? (() => {})}
          onCommandKeyDown={(key, event) => {
            if (event.isComposing) return false;
            if (selectedItem && (key === "ArrowDown" || key === "ArrowUp")) {
              const index = menuItems.indexOf(selectedItem);
              const next =
                menuItems[
                  (index + (key === "ArrowUp" ? -1 : 1) + menuItems.length) % menuItems.length
                ];
              if (next) setHighlight(next.id);
              return true;
            }
            if (selectedItem && key === "Escape") {
              setDismissed(true);
              return true;
            }
            if (key === "Escape" && props.isEditingQueued && props.onCancelEdit) {
              props.onCancelEdit();
              return true;
            }
            if (
              key === "ArrowUp" &&
              props.onEditLatestQueued &&
              editor.current?.readSelectionRange().start === 0 &&
              editor.current?.readSelectionRange().end === 0 &&
              props.onEditLatestQueued()
            ) {
              return true;
            }
            if (props.keybindings) {
              const intent = composerSubmissionIntentForKey({
                event,
                keybindings: props.keybindings,
                context: { modelPickerOpen: false },
                isSoftwareKeyboardOpen: false,
                isDraftThread: false,
                isRunning: props.isRunning === true,
                ...(props.sendShortcut === undefined ? {} : { sendShortcut: props.sendShortcut }),
                prompt: props.value,
              });
              if (intent !== null) {
                if (selectedItem && intent === "foreground") pick(selectedItem);
                else props.onSend(intent);
                return true;
              }
            } else if (key === "Enter" && !event.shiftKey) {
              if (selectedItem) pick(selectedItem);
              else props.onSend(event.metaKey || event.ctrlKey ? "alternate" : "foreground");
              return true;
            }
            return false;
          }}
        />
      </BotMentionDirectoryContext>
    </div>
  );
}
