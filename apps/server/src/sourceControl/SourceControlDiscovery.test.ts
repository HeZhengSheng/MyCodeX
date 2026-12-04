import {
  VcsProcessExitError,
  VcsProcessSpawnError,
  VcsProcessTimeoutError,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import { ChildProcessSpawner } from "effect/process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as TestClock from "effect/testing/TestClock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as SourceControlDiscovery from "./SourceControlDiscovery.ts";

const processOutput = (stdout: string) => ({
  exitCode: ChildProcessSpawner.ExitCode(0),
  stdout,
  stderr: "",
  stdoutTruncated: false,
  stderrTruncated: false,
});

const run: VcsProcess.VcsProcess["Service"]["run"] = (input) => {
  const context = { operation: input.operation, command: input.command, cwd: input.cwd };
  if (input.command === "slow-cli") {
    return Effect.fail(new VcsProcessTimeoutError({ ...context, timeoutMs: 5_000 }));
  }
  if (input.command === "broken-cli") {
    return Effect.fail(
      new VcsProcessExitError({ ...context, exitCode: 1, detail: "broken-cli: bad install" }),
    );
  }
  if (input.command === "absent-cli") {
    return Effect.fail(
      new VcsProcessSpawnError({
        ...context,
        cause: PlatformError.systemError({
          _tag: "NotFound",
          module: "ChildProcess",
          method: "spawn",
          pathOrDescriptor: input.command,
        }),
      }),
    );
  }
  return Effect.succeed(processOutput(`${input.command} version test\n`));
};

const onPath = (command: string) => `/usr/local/bin/${command}`;

const layerDiscovery = (runProcess = run) =>
  Layer.merge(
    Layer.mock(VcsProcess.VcsProcess)({ run: runProcess }),
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-source-control-discovery-" }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

it.effect("reports local version control systems", () =>
  Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;

    assert.deepStrictEqual(
      result.versionControlSystems.map((item) => [item.kind, item.status]),
      [
        ["git", "available"],
        ["jj", "available"],
      ],
    );
  }).pipe(
    Effect.provide(SourceControlDiscovery.layer.pipe(Layer.provide(layerDiscovery()))),
    Effect.provideService(SpawnExecutableResolution, onPath),
  ),
);

it.effect("explains a VCS binary whose version probe failed instead of advising an install", () =>
  Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;

    const git = result.versionControlSystems.find((entry) => entry.kind === "git");
    assert.isDefined(git);
    assert.notInclude(git.installHint, "Install Git from");
    assert.include(git.installHint, "`git --version` exited with status 1");
  }).pipe(
    Effect.provideService(SpawnExecutableResolution, onPath),
    Effect.provide(
      SourceControlDiscovery.layer.pipe(
        Layer.provide(
          layerDiscovery((input) =>
            run(input.command === "git" ? { ...input, command: "broken-cli" } : input),
          ),
        ),
      ),
    ),
  ),
);

it.effect("probes version control systems in parallel", () => {
  const timedRun: typeof run = (input) => run(input).pipe(Effect.delay("1 second"));
  return Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const fiber = yield* Effect.forkChild(discovery.discover);
    yield* TestClock.adjust("1 second");
    assert.isDefined(fiber.pollUnsafe(), "discovery waited on probes in series");
    const result = yield* Fiber.join(fiber);
    assert.strictEqual(result.versionControlSystems[0]?.status, "available");
    assert.strictEqual(result.versionControlSystems[1]?.status, "available");
  }).pipe(
    Effect.provide(SourceControlDiscovery.layer.pipe(Layer.provide(layerDiscovery(timedRun)))),
    Effect.provideService(SpawnExecutableResolution, onPath),
    // Skips the login-shell PATH refresh, which spawns a real shell on wall-clock time.
    Effect.provideService(HostProcess.Platform, "win32"),
  );
});

it.effect.each(["darwin", "linux"] as const)(
  "names incompatible executables only on macOS (%s)",
  (platform) => {
    const runProcess: typeof run = (input) =>
      Effect.fail(
        new VcsProcessSpawnError({
          operation: input.operation,
          command: input.command,
          cwd: input.cwd,
          cause: Object.assign(new Error("spawn Unknown system error -86"), { errno: -86 }),
        }),
      );
    return Effect.gen(function* () {
      const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
      const result = yield* discovery.discover;
      for (const item of result.versionControlSystems) {
        assert.strictEqual(item.status, "missing");
        if (platform === "darwin") {
          assert.include(
            item.installHint,
            `\`/usr/local/bin/${item.executable}\` is built for another CPU architecture, so this arm64 machine cannot run it. Remove or replace it.`,
          );
        } else {
          assert.notInclude(item.installHint, "CPU architecture");
        }
      }
    }).pipe(
      Effect.provide(SourceControlDiscovery.layer.pipe(Layer.provide(layerDiscovery(runProcess)))),
      Effect.provideService(SpawnExecutableResolution, onPath),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Architecture, "arm64"),
    );
  },
);

// Spawns a real login shell and `jj`, so it runs on wall-clock time; the fixture shell is POSIX sh.
it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "rescans with tools the login shell gained after the server started",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-discovery-login-shell-" });
      const home = path.join(root, "home");
      const fakebin = path.join(home, "fakebin");
      const loginShell = path.join(root, "loginsh");
      yield* fs.makeDirectory(fakebin, { recursive: true });
      // Stands in for `$SHELL -ilc <capture>` and sources only the fixture
      // profile, so the host's own shell init cannot change the result.
      yield* fs.writeFileString(
        loginShell,
        `#!/bin/sh\nexport HOME=${home}\n. "$HOME/.profile"\nshift\nexec /bin/sh -c "$1"\n`,
        { mode: 0o755 },
      );
      const env = yield* HostProcess.Environment;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const saved = { PATH: env.PATH, SHELL: env.SHELL };
          env.SHELL = loginShell;
          return saved;
        }),
        (saved) =>
          Effect.sync(() => {
            env.PATH = saved.PATH;
            if (saved.SHELL === undefined) delete env.SHELL;
            else env.SHELL = saved.SHELL;
          }),
      );

      // The user installs a tool after launch; their login shell now finds it.
      yield* fs.writeFileString(path.join(fakebin, "jj"), "#!/bin/sh\necho 'jj 0.99.0-test'\n", {
        mode: 0o755,
      });
      yield* fs.writeFileString(path.join(home, ".profile"), 'export PATH="$HOME/fakebin:$PATH"\n');

      const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
      const jj = (yield* discovery.discover).versionControlSystems.find(
        (item) => item.kind === "jj",
      );

      assert.deepStrictEqual(
        { status: jj?.status, version: jj?.version },
        { status: "available", version: Option.some("jj 0.99.0-test") },
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        SourceControlDiscovery.layer.pipe(
          Layer.provide(VcsProcess.layer),
          Layer.provideMerge(layerDiscovery()),
        ),
      ),
    ),
);
