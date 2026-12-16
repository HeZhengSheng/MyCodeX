import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { DEFAULT_DESKTOP_AGENT_SETTINGS, type DesktopAgentAxElement } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppNotesStore from "./appNotes.ts";
import { toActionTiming } from "./clocks.ts";
import {
  asksForSecret,
  buildDrawingPrimitive,
  IncrementalLineParser,
  parseLine,
  stripMarkdownLinks,
} from "./commands.ts";
import * as DesktopAgentBinary from "./DesktopAgentBinary.ts";
import * as DesktopAgentClient from "./DesktopAgentClient.ts";
import * as DesktopAgentService from "./DesktopAgentService.ts";
import { isBrowserProcess, matchInstantCommand } from "./instant.ts";
import { redactSecrets, SafetyGate } from "./safetyGate.ts";

const makeTestLayer = (desktopAgentOverrides?: Partial<typeof DEFAULT_DESKTOP_AGENT_SETTINGS>) => {
  const configLayer = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-desktop-agent-test-",
  });
  const settingsLayer = ServerSettings.layerTest(
    desktopAgentOverrides
      ? {
          desktopAgent: {
            ...DEFAULT_DESKTOP_AGENT_SETTINGS,
            ...desktopAgentOverrides,
          },
        }
      : {},
  );
  const appNotesLayer = AppNotesStore.layer.pipe(Layer.provide(configLayer));
  const binaryLayer = DesktopAgentBinary.layer.pipe(Layer.provide(configLayer));
  const clientLayer = DesktopAgentClient.layerFake.pipe(
    Layer.provide(binaryLayer),
    Layer.provide(configLayer),
  );
  const serviceLayer = DesktopAgentService.layer.pipe(
    Layer.provide(clientLayer),
    Layer.provide(appNotesLayer),
    Layer.provide(settingsLayer),
    Layer.provide(configLayer),
  );
  return Layer.mergeAll(
    serviceLayer,
    clientLayer,
    binaryLayer,
    appNotesLayer,
    settingsLayer,
    configLayer,
  ).pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(NodeCrypto.layer));
};

it("parses action verbs, guide primitives, incremental chunks, and secret prompts", () => {
  const move = parseLine("move 120 240");
  assert.equal(move.kind, "command");
  if (move.kind === "command") {
    assert.equal(move.command.verb, "move");
    assert.equal(move.command.args.x, 120);
    assert.equal(move.command.args.y, 240);
  }

  const press = parseLine("press ctrl+shift+delete");
  assert.equal(press.kind, "command");
  if (press.kind === "command") {
    assert.equal(press.command.verb, "press");
    assert.deepEqual(press.command.args.keys, ["ctrl", "shift", "delete"]);
  }

  const elPress = parseLine("press #12");
  assert.equal(elPress.kind, "command");
  if (elPress.kind === "command") {
    assert.equal(elPress.command.verb, "el_press");
    assert.equal(elPress.command.args.elementId, 12);
  }

  const box = parseLine('box #3 color=red "Settings"');
  assert.equal(box.kind, "command");
  const sampleElements: DesktopAgentAxElement[] = [
    {
      id: 3,
      title: "Settings",
      role: "button",
      x: 100,
      y: 200,
      w: 80,
      h: 32,
    },
  ];
  if (box.kind === "command") {
    assert.equal(box.command.verb, "el_box");
    const primitive = buildDrawingPrimitive(box.command, sampleElements, 1234, "d-1");
    assert.isNotNull(primitive);
    assert.equal(primitive?.kind, "box");
    assert.equal(primitive?.x, 100);
    assert.equal(primitive?.y, 200);
  }

  const parser = new IncrementalLineParser();
  assert.deepEqual(parser.pushChunk("thinking aloud\nmo"), []);
  const lines = parser.pushChunk("ve 10 20\nsay hello\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(parser.prose, ["thinking aloud"]);
  assert.equal(parser.flush().length, 0);

  assert.isTrue(asksForSecret("please enter your password below"));
  assert.isFalse(asksForSecret("click the settings icon"));
  assert.equal(stripMarkdownLinks("[Freefall](https://example.com)"), "Freefall");
});

it("matches 1ms instant commands in English and Chinese while rejecting multi-step tasks", () => {
  const ctx = {
    frameWidth: 1280,
    frameHeight: 800,
    pointerX: 400,
    pointerY: 300,
    isBrowser: true,
    nowMs: 5000,
  };

  assert.equal(isBrowserProcess("msedge.exe"), true);
  assert.equal(isBrowserProcess("notepad.exe"), false);

  const down = matchInstantCommand("scroll down", ctx);
  assert.isNotNull(down);
  assert.isTrue(down?.lines[0]?.startsWith("scroll "));

  const zhDown = matchInstantCommand("向下滚动", ctx);
  assert.isNotNull(zhDown);

  const browserBack = matchInstantCommand("back", ctx);
  assert.deepEqual(browserBack?.lines, ["press alt+left"]);

  const nonBrowserBack = matchInstantCommand("back", { ...ctx, isBrowser: false });
  assert.isNull(nonBrowserBack);

  const repeat = matchInstantCommand("again", {
    ...ctx,
    lastScroll: { dx: 0, dy: -360, atMs: 1000 },
  });
  assert.isNotNull(repeat);

  const complex = matchInstantCommand("open chrome and search for weather", ctx);
  assert.isNull(complex);
});

it("enforces guide read-only, drive opt-in, password blocks, confirmations, and secret redaction", () => {
  const gate = new SafetyGate();

  const guideClick = gate.assess(
    { raw: "click 10 10", verb: "click", args: { x: 10, y: 10, button: "left" } },
    { mode: "guide", allowDriveMode: false, confirmations: true },
  );
  assert.equal(guideClick.action, "deny");

  const guideDraw = gate.assess(
    { raw: "box 10 10 50 50", verb: "box", args: { kind: "box", x: 10, y: 10, w: 50, h: 50 } },
    { mode: "guide", allowDriveMode: false, confirmations: true },
  );
  assert.equal(guideDraw.action, "allow");

  const driveDenied = gate.assess(
    { raw: "click 10 10", verb: "click", args: { x: 10, y: 10, button: "left" } },
    { mode: "drive", allowDriveMode: false, confirmations: true },
  );
  assert.equal(driveDenied.action, "deny");

  const closePrompt = gate.assess(
    { raw: "press ctrl+w", verb: "press", args: { keys: ["ctrl", "w"] } },
    { mode: "background", allowDriveMode: false, confirmations: true },
  );
  assert.equal(closePrompt.action, "confirm");

  const pwDenied = gate.assess(
    { raw: 'el_type #1 "secret"', verb: "el_type", args: { elementId: 1, text: "secret" } },
    {
      mode: "background",
      allowDriveMode: false,
      confirmations: true,
      targetElementSummary: "Password field",
    },
  );
  assert.equal(pwDenied.action, "deny");

  const redacted = redactSecrets("Authorization: Bearer super_secret_token_1234", [
    "super_secret_token_1234",
  ]);
  assert.isFalse(redacted.includes("super_secret_token_1234"));
});

it("derives 6-clock action timing breakdown accurately", () => {
  const timing = toActionTiming({
    turn: 1,
    index: 0,
    command: "el_press #1",
    frameMs: 100,
    requestMs: 112.5,
    headersMs: 162.5,
    lineStartMs: 210,
    lineDoneMs: 225,
    dispatchedMs: 230,
    appResponseMs: 245,
    feedbackMs: 260,
    ok: true,
    via: "background",
  });
  assert.equal(timing.observationMs, 12.5);
  assert.equal(timing.transportMs, 50);
  assert.equal(timing.inferenceMs, 47.5);
  assert.equal(timing.lineMs, 15);
  assert.equal(timing.dispatchMs, 5);
  assert.equal(timing.appResponseMs, 15);
  assert.equal(timing.feedbackMs, 15);
  assert.equal(timing.totalMs, 130);
});

it.effect("persists and enforces per-app caps on AppNotesStore", () =>
  Effect.gen(function* () {
    const store = yield* AppNotesStore.AppNotesStore;
    for (let i = 1; i <= 5; i += 1) {
      yield* store.add("Notepad", `Note ${i}`);
    }
    const sixth = yield* Effect.result(store.add("Notepad", "Note 6"));
    assert.isTrue(Result.isFailure(sixth));
    const notes = yield* store.forApp("notepad.exe");
    assert.equal(notes.length, 5);
    assert.deepEqual(notes, ["Note 1", "Note 2", "Note 3", "Note 4", "Note 5"]);
    yield* store.remove("notepad");
    assert.deepEqual(yield* store.forApp("notepad"), []);
    yield* store.add("Calc", "Use scientific mode");
    yield* store.clear;
    assert.deepEqual(yield* store.list, {});
  }).pipe(
    Effect.provide(
      AppNotesStore.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-appnotes-test-" })),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

it.effect(
  "runs DesktopAgentService observe, dry-run/guide/fake:demo tasks, doctor, and bench cleanly",
  () =>
    Effect.gen(function* () {
      const svc = yield* DesktopAgentService.DesktopAgentService;
      const obs = yield* svc.observe({ includeElements: true });
      assert.equal(obs.elements.length > 0, true);
      assert.isNotNull(obs.frame);

      const modeRes = yield* svc.setMode({ mode: "guide" });
      assert.equal(modeRes.mode, "guide");

      const blockedAct = yield* svc.act({ lines: ["click 20 20"] });
      assert.equal(blockedAct.results[0]?.ok, false);

      const drawAct = yield* svc.act({ lines: ['box #1 color=blue "Click here"'] });
      assert.equal(drawAct.results[0]?.ok, true);

      yield* svc.setMode({ mode: "background" });
      const instant = yield* svc.runTask({ text: "scroll down" });
      assert.equal(instant.state, "completed");

      const demo = yield* svc.runTask({ text: "fake:demo run", provider: "fake:demo" });
      assert.equal(demo.state, "completed");

      const doc = yield* svc.doctor();
      assert.equal(doc.ok, true);
      assert.isAbove(doc.checks.length, 0);

      const bench = yield* svc.bench();
      assert.equal(bench.successRate, 1);
      assert.isAtLeast(bench.medianMs, 0);
    }).pipe(Effect.provide(makeTestLayer({ plannerModel: "fake:demo" }))),
);

it.effect("spawns the compiled t3-desktop-agent.exe in --fake mode on Windows", () =>
  Effect.gen(function* () {
    const client = yield* DesktopAgentClient.DesktopAgentClient;
    assert.equal(yield* client.isAvailable, true);
    const displays = yield* client.getDisplays;
    assert.equal(displays.displays.length > 0, true);
    const frame = yield* client.captureFrame({});
    assert.isTrue(Boolean(frame.jpegBase64));
  }).pipe(Effect.provide(makeTestLayer())),
);
