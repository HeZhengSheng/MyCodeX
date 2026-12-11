import { type UserMessageColorPreset } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useRef, useState } from "react";
import {
  getUserMessageColorLabel,
  normalizeUserMessageCustomColor,
  USER_MESSAGE_COLOR_OPTIONS,
} from "../../userMessageColor";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ThemeColorPicker } from "./ThemeColorPicker";

function UserMessageColorDot({
  preset,
  swatchHex,
  customColor,
}: {
  readonly preset: UserMessageColorPreset;
  readonly swatchHex: string | null;
  readonly customColor: string;
}) {
  if (preset === "default") {
    return (
      <span
        aria-hidden="true"
        className="size-3 shrink-0 rounded-full bg-muted-foreground/35 ring-1 ring-inset ring-border"
      />
    );
  }

  const backgroundColor = preset === "custom" ? customColor : swatchHex;
  return (
    <span
      aria-hidden="true"
      className="size-3 shrink-0 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/20"
      style={backgroundColor ? { backgroundColor } : undefined}
    />
  );
}

export function UserMessageColorControl({
  value,
  customColor,
  onPresetChange,
  onCustomColorChange,
}: {
  readonly value: UserMessageColorPreset;
  readonly customColor: string;
  readonly onPresetChange: (preset: UserMessageColorPreset) => void;
  readonly onCustomColorChange: (color: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const normalizedCustomColor = normalizeUserMessageCustomColor(customColor);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const pendingPickerOpenRef = useRef(false);
  const activeOption =
    USER_MESSAGE_COLOR_OPTIONS.find((option) => option.value === value) ??
    USER_MESSAGE_COLOR_OPTIONS[0]!;

  return (
    <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
      {value === "custom" ? (
        <ThemeColorPicker
          label={gt("Message bubble")}
          onChange={(nextColor) => onCustomColorChange(normalizeUserMessageCustomColor(nextColor))}
          onOpenChange={setIsPickerOpen}
          open={isPickerOpen}
          value={normalizedCustomColor}
        />
      ) : null}
      <Select
        onOpenChangeComplete={(open) => {
          if (!open && pendingPickerOpenRef.current) {
            pendingPickerOpenRef.current = false;
            setIsPickerOpen(true);
          }
        }}
        onValueChange={(nextValue) => {
          const option = USER_MESSAGE_COLOR_OPTIONS.find((item) => item.value === nextValue);
          if (!option) return;
          if (option.value === "custom") {
            pendingPickerOpenRef.current = true;
          } else {
            pendingPickerOpenRef.current = false;
            setIsPickerOpen(false);
          }
          onPresetChange(option.value);
        }}
        value={value}
      >
        <SelectTrigger
          aria-label={gt("Message bubble color")}
          className="w-full min-w-32 sm:w-auto"
          size="sm"
        >
          <SelectValue>
            <span className="flex items-center gap-2">
              <UserMessageColorDot
                customColor={normalizedCustomColor}
                preset={activeOption.value}
                swatchHex={activeOption.swatchHex}
              />
              <span className="truncate">{getUserMessageColorLabel(activeOption.value, m)}</span>
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false} matchTriggerWidth={false}>
          {USER_MESSAGE_COLOR_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <span className="flex min-w-32 items-center justify-between gap-4">
                <span className="flex items-center gap-2.5">
                  {option.value !== "custom" ? (
                    <UserMessageColorDot
                      customColor={normalizedCustomColor}
                      preset={option.value}
                      swatchHex={option.swatchHex}
                    />
                  ) : null}
                  <span>{m(option.label)}</span>
                </span>
                {value === option.value ? (
                  <CheckIcon aria-hidden="true" className="size-4" />
                ) : null}
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
