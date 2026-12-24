# MX Code Design Guidelines

This document defines MX Code's product layout, density, theme contract, motion budget, and agent-interaction rules.
Component implementation craft (`shadcn/no-restyle`, slot composition, `useStableCallback`, React Compiler) stays in [docs/internals/10_web-ui.md](docs/internals/10_web-ui.md). Do not duplicate details already obvious from code.

## 1. Visual Direction

- **Structure**: Quiet desktop workbench — Apple HIG clarity without heavy glass or drop-shadow decoration, Primer semantic tokens, JetBrains IDE density, and Pajamas / Cloudscape agent state discipline.
- **Hierarchy**: Establish grouping with spacing, alignment, subtle surface tint, and `1px` hairline borders. Avoid decorative gradients, oversized radii, nested cards inside cards, or marketing-style badges.
- **Iconography & Copy**: Follow existing lint gates (`mxcode/no-sparkles-icon`, `mxcode/no-native-title-tooltip`, `mxcode/no-em-dash-copy`, `mxcode/max-settings-description-length`, `mxcode/no-untranslated-copy`).

## 2. Shell, Breakpoints & Layering

- **Desktop shell**: Left navigation/project tree, central workspace/chat stream, right utility panel (diff, terminal, preview, files), optional bottom terminal drawer, and WCO titlebar.
- **Responsive & remote Web**: Every multi-column workspace or settings surface must degrade cleanly on narrow viewports and remote browsers (for example, docking-to-popover transitions and explicit list/detail navigation instead of dead stacked scrolling where selection changes stay off-screen).
- **Touch targets**: Preserve coarse-pointer hit areas (`pointer-coarse:min-h-11` / 44px effective target) on interactive controls without bloating desktop density.
- **Z-index contract**: Follow the four-tier stacking order defined in [apps/web/src/index.css](apps/web/src/index.css) — bottom terminal drawer (`45`), docked sheets (`--z-sheet: 46`), floating preview player (`47-49`), and dialogs/popovers (`50+`). Never invent arbitrary `z-[999]`.
- **Scroll gutters**: Centered scroll containers must preserve stable gutters (`scrollbar-gutter-both`, enforced by `mxcode/require-centered-scroll-gutter`).

## 3. Density, Primitives & Settings Grammar

- **Primitives first**: Always use [apps/web/src/components/ui](apps/web/src/components/ui) controls (`Button`, `Switch`, `Checkbox`, `ToggleGroup`, `Input`, `Textarea`, `Select`, `Alert`, `Dialog`, `AlertDialog`, `Empty`, `SharedTooltipTrigger`). Never hand-roll native `<input type="checkbox">`, ad-hoc segmented tab bars, or native `title` tooltips.
- **Typography & control scale**: Use the existing compact font scale (`text-compact`, `text-xs`, `text-2xs`, `text-3xs`) from [apps/web/src/index.css](apps/web/src/index.css) for metadata, counters, and dense toolbars. Keep button sizes uniform within the same action strip (settings secondary actions: `size="xs"`; primary form/dialog buttons: `size="sm"` or default).
- **Settings grammar**:
  - Group rows inside [SettingsGroup](apps/web/src/components/settings/SettingsGroup.tsx) (`rounded-xl border border-border/60 bg-card/40 shadow-xs/5`) and [SettingsRow](apps/web/src/components/settings/settingsLayout.tsx) (label + description on the left, control/switch on the right; description <= 200 static chars).
  - Put section-level toolbar actions in `SettingsSection` `headerAction` (aligned with `BotsSettingsPanel` / `SecretsSettings`).
- **Clip-safe focus & selection**: Focus and selection indicators must remain inset (`ring-inset` or inward `-outline-offset-*`, enforced by `mxcode/no-outset-state-indicators`) so overflow containers never clip them.

## 4. Themes & `data-slot` Stability

- **Semantic tokens only**: Use CSS custom properties and `@variant dark` / `@variant light` exclusively. Never hardcode hex/rgb colors that break built-in themes, imported VS Code themes, or user Custom CSS (see [docs/user/appearance.md](docs/user/appearance.md)).
- **Contrast floor**: Maintain at least WCAG 3:1 non-text contrast for scrollbars, dividers, and control boundaries in both light and dark modes.
- **Stable hooks**: Preserve existing `data-slot` attributes on core shell, chat, and settings primitives so user Custom CSS does not silently break across releases.

## 5. Motion, Empty States & Performance

- **Zero-cost default motion**: Respect the `Panel animations` user preference and `prefers-reduced-motion`. Panels open instantaneously by default.
- **No continuous repaint loops**: Never add continuous GPU-heavy animations; running-state indicators must use the duty-cycled stepped animations in [apps/web/src/index.css](apps/web/src/index.css).
- **Actionable empty states**: Never leave blank white/dark voids when a list or search result is empty. Render [Empty](apps/web/src/components/ui/empty.tsx) (`size="compact"` inside panels) with a direct next action (create, import, or clear filter).

## 6. Agent States, Reverse Paths & Environment Boundaries

- **Every entry has an exit**: Editing, toggling, overriding, pausing, or isolating must ship with a clear reverse action (discard changes, restore inheritance, cancel, reset). Unsaved edits must never be silently discarded on item/tab switches.
- **Scoped errors**: Dialog validation/RPC errors stay inside their dialog and clear on close; they must never leak as stale banners onto the parent page.
- **Agent execution visibility**: Multi-agent and `@Bot` flows must surface live phase transitions (starting, thinking, tool call, streaming, awaiting approval) and cleanly return to idle on completion, cancellation, pause, or failure across both Desktop and Web.
- **Local vs. remote capability boundaries**: Host-machine desktop actions (such as opening a local file manager) must be gated on actual local desktop availability and host capability; hide or degrade cleanly on remote Web or headless servers.
