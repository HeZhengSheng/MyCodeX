import { describe, expect, it } from "vite-plus/test";
import {
  applyUserMessageColor,
  normalizeUserMessageCustomColor,
  resolveCustomUserMessageStyle,
} from "./userMessageColor";

describe("userMessageColor", () => {
  it("normalizes custom hex colors and falls back when malformed", () => {
    expect(normalizeUserMessageCustomColor(" #AABBCC ")).toBe("#aabbcc");
    expect(normalizeUserMessageCustomColor("not-a-color")).toBe("#3b82f6");
  });

  it("computes high-contrast foreground and polarity for light, dark, and mid-tone custom colors", () => {
    const light = resolveCustomUserMessageStyle("#fef08a");
    expect(light.tone).toBe("light");
    expect(light.foreground).toBe("#18181b");
    expect(light.edge).toBeNull();

    const dark = resolveCustomUserMessageStyle("#1e3a8a");
    expect(dark.tone).toBe("dark");
    expect(dark.foreground).toBe("#fafafa");
    expect(dark.edge).toBeNull();

    const nearBlack = resolveCustomUserMessageStyle("#050505");
    expect(nearBlack.tone).toBe("dark");
    expect(nearBlack.edge).toBe("dark");

    const nearWhite = resolveCustomUserMessageStyle("#fcfcfc");
    expect(nearWhite.tone).toBe("light");
    expect(nearWhite.edge).toBe("light");
  });

  it("applies preset, custom, and default attributes onto a root element", () => {
    const styleMap = new Map<string, string>();
    const root = {
      dataset: {} as DOMStringMap,
      style: {
        setProperty: (key: string, value: string) => {
          styleMap.set(key, value);
        },
        removeProperty: (key: string) => {
          styleMap.delete(key);
        },
      },
    } as unknown as HTMLElement;

    applyUserMessageColor(root, "blue", "#123456");
    expect(root.dataset.userMessageColor).toBe("blue");
    expect(root.dataset.userMessageTone).toBeUndefined();
    expect(styleMap.size).toBe(0);

    applyUserMessageColor(root, "custom", "#101010");
    expect(root.dataset.userMessageColor).toBe("custom");
    expect(root.dataset.userMessageTone).toBe("dark");
    expect(root.dataset.userMessageEdge).toBe("dark");
    expect(styleMap.get("--user-message-surface")).toBe("#101010");
    expect(styleMap.get("--user-message-foreground")).toBe("#fafafa");

    applyUserMessageColor(root, "default", "#101010");
    expect(root.dataset.userMessageColor).toBeUndefined();
    expect(root.dataset.userMessageTone).toBeUndefined();
    expect(root.dataset.userMessageEdge).toBeUndefined();
    expect(styleMap.size).toBe(0);
  });
});
