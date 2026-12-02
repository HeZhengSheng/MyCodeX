import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopAutoStart from "./DesktopAutoStart.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

it.effect("reads and changes the Linux login entry and honors a system-side disable", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* fs.makeTempDirectoryScoped();
    const executable = path.join(config, "MX Code 100%.AppImage");
    const layerEnvironment = DesktopEnvironment.layer({
      dirname: "/repo/apps/desktop/src",
      homeDirectory: config,
      platform: "linux",
      processArch: "x64",
      appVersion: "1.2.3",
      appPath: "/repo",
      isPackaged: true,
      resourcesPath: "/missing/resources",
      runningUnderArm64Translation: false,
    }).pipe(Layer.provide(DesktopConfig.layerTest({ APPIMAGE: executable })));
    const layer = DesktopAutoStart.layer.pipe(
      Layer.provideMerge(layerEnvironment),
      Layer.provide(
        Layer.mock(DesktopAssets.DesktopAssets, {
          iconPaths: Effect.succeed({
            ico: Option.none(),
            icns: Option.none(),
            png: Option.none(),
          }),
        }),
      ),
    );

    yield* Effect.gen(function* () {
      const autoStart = yield* DesktopAutoStart.DesktopAutoStart;
      const environment = yield* DesktopEnvironment.DesktopEnvironment;
      const entryPath = path.join(config, "autostart", environment.linuxDesktopEntryName);
      assert.deepEqual(yield* autoStart.getState, { supported: true, enabled: false });
      assert.isTrue((yield* autoStart.setEnabled(true)).enabled);
      const entry = yield* fs.readFileString(entryPath);
      assert.include(entry, "MX Code 100%%.AppImage");
      yield* fs.writeFileString(entryPath, `${entry}Hidden=true\n`);
      assert.isFalse((yield* autoStart.getState).enabled);
      assert.isFalse((yield* autoStart.setEnabled(false)).enabled);
      assert.isFalse(yield* fs.exists(entryPath));
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(HostProcess.Environment, { XDG_CONFIG_HOME: config }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
