import type { UserMessageColorPreset } from "@t3tools/contracts/settings";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UserMessageColorControl } from "./UserMessageColorControl";

function ControlledBubbleColor({
  initialPreset = "default",
  initialCustomColor = "#3b82f6",
  onPresetChange,
  onCustomColorChange,
}: {
  readonly initialPreset?: UserMessageColorPreset;
  readonly initialCustomColor?: string;
  readonly onPresetChange?: (preset: UserMessageColorPreset) => void;
  readonly onCustomColorChange?: (color: string) => void;
}) {
  const [preset, setPreset] = useState<UserMessageColorPreset>(initialPreset);
  const [customColor, setCustomColor] = useState(initialCustomColor);

  return (
    <UserMessageColorControl
      customColor={customColor}
      onCustomColorChange={(nextColor) => {
        setCustomColor(nextColor);
        onCustomColorChange?.(nextColor);
      }}
      onPresetChange={(nextPreset) => {
        setPreset(nextPreset);
        onPresetChange?.(nextPreset);
      }}
      value={preset}
    />
  );
}

describe("UserMessageColorControl", () => {
  it("lists presets and updates selection when choosing a preset", async () => {
    const onPresetChange = vi.fn<(preset: UserMessageColorPreset) => void>();
    await using screen = await render(<ControlledBubbleColor onPresetChange={onPresetChange} />);

    const trigger = screen.getByRole("combobox", { name: "Message bubble color" });
    await expect.element(trigger).toHaveTextContent("Default");
    await userEvent.click(trigger);

    for (const label of [
      "Default",
      "Blue",
      "Green",
      "Yellow",
      "Pink",
      "Orange",
      "Purple",
      "Black",
      "Custom",
    ]) {
      await expect.element(page.getByRole("option", { name: label })).toBeVisible();
    }

    await userEvent.click(page.getByRole("option", { name: "Black" }));
    expect(onPresetChange).toHaveBeenCalledWith("black");
    await expect.element(trigger).toHaveTextContent("Black");
  });

  it("opens the custom color picker on selecting Custom and updates the hex color", async () => {
    const onPresetChange = vi.fn<(preset: UserMessageColorPreset) => void>();
    const onCustomColorChange = vi.fn<(color: string) => void>();
    await using screen = await render(
      <ControlledBubbleColor
        onCustomColorChange={onCustomColorChange}
        onPresetChange={onPresetChange}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Message bubble color" });
    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("option", { name: "Custom" }));

    expect(onPresetChange).toHaveBeenCalledWith("custom");
    await expect
      .element(screen.getByRole("button", { name: "Choose Message bubble color" }))
      .toBeVisible();

    const hexInput = page.getByRole("textbox", { name: "Message bubble picker hex value" });
    await expect.element(hexInput).toBeVisible();
    await userEvent.clear(hexInput);
    await userEvent.type(hexInput, "#12ab34");

    expect(onCustomColorChange).toHaveBeenLastCalledWith("#12ab34");
  });
});
