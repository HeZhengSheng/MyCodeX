import { ProjectId } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  getAgentInstructions,
  resolveAgentInstructionsForTurn,
  saveAgentInstructions,
} from "./agentInstructions.ts";
import * as ServerConfig from "./config.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as KnownWorkspaces from "./workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";

const UNKNOWN_WORKSPACE_PREFIX = "mxcode-unknown-workspace-";

const layerTest = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-agent-instructions-" }),
  );
  const projectRoot = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-agent-project-" }),
  );
  const layerKnown = Layer.mock(KnownWorkspaces.KnownWorkspaces)({
    assertContains: (cwd) =>
      cwd.includes(UNKNOWN_WORKSPACE_PREFIX)
        ? Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd }))
        : Effect.void,
  });
  const layerProjectStore = Layer.mock(ProjectStore.ProjectStoreV2)({
    listShells: () =>
      Effect.succeed([
        {
          id: ProjectId.make("project-test"),
          title: "Test Project",
          workspaceRoot: projectRoot,
          defaultModelSelection: null,
          defaultThreadEnvMode: null,
          hasCustomTitle: false,
          autoPull: false,
          faviconPath: null,
          projectIcon: null,
          scripts: [],
          trackedFolders: [],
          pinnedAt: null,
          archivedAt: null,
          createdAt: "2026-06-21T00:00:00.000Z" as never,
          updatedAt: "2026-06-21T00:00:00.000Z" as never,
          deletedAt: null,
        },
      ]),
  });
  const layerConfig = ServerConfig.layerTest(root, root);
  const layerWorkspaceFs = WorkspaceFileSystem.layer.pipe(
    Layer.provide(layerKnown),
    Layer.provide(WorkspacePaths.layer),
    Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
    Layer.provideMerge(layerConfig),
  );
  return Layer.mergeAll(layerConfig, layerKnown, layerProjectStore, layerWorkspaceFs);
}).pipe(Layer.unwrap, Layer.provideMerge(NodeServices.layer));

it.layer(layerTest)("AgentInstructions", (it) => {
  it.effect("reads, saves, layers, and clears global and project AGENTS.md / SOUL.md", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const projectRoot = (yield* projects.listShells())[0]!.workspaceRoot;
      const worktreeRoot = yield* fs.makeTempDirectoryScoped({ prefix: "worktree-" });

      const initialGlobal = yield* getAgentInstructions({});
      assert.equal(initialGlobal.agentsExists, false);
      assert.equal(initialGlobal.soulExists, false);
      assert.equal(initialGlobal.agents, "");
      assert.equal(initialGlobal.soul, "");
      assert.equal(initialGlobal.agentsPath, path.join(config.stateDir, "AGENTS.md"));
      assert.equal(initialGlobal.soulPath, path.join(config.stateDir, "SOUL.md"));

      assert.isUndefined(
        yield* resolveAgentInstructionsForTurn({
          fileSystem: fs,
          path,
          stateDir: config.stateDir,
          projectRoot,
          worktreePath: null,
        }),
      );

      const savedGlobal = yield* saveAgentInstructions({
        agents: "Global rule\n",
        soul: "Global soul\n",
      });
      assert.equal(savedGlobal.agentsExists, true);
      assert.equal(savedGlobal.soulExists, true);
      assert.equal(savedGlobal.agents, "Global rule\n");
      assert.equal(savedGlobal.soul, "Global soul\n");

      const savedProject = yield* saveAgentInstructions({
        workspaceRoot: projectRoot,
        agents: "Project rule\n",
        soul: "Project soul\n",
      });
      assert.equal(savedProject.agentsExists, true);
      assert.equal(savedProject.soulExists, true);
      assert.equal(savedProject.agentsPath, path.join(projectRoot, ".t3", "AGENTS.md"));
      assert.equal(savedProject.soulPath, path.join(projectRoot, ".t3", "SOUL.md"));

      const resolved = yield* resolveAgentInstructionsForTurn({
        fileSystem: fs,
        path,
        stateDir: config.stateDir,
        projectRoot,
        worktreePath: worktreeRoot,
      });
      assert.deepEqual(resolved, {
        globalAgents: "Global rule",
        globalSoul: "Global soul",
        projectAgents: "Project rule",
        projectSoul: "Project soul",
      });

      const clearedProject = yield* saveAgentInstructions({
        workspaceRoot: projectRoot,
        agents: "   ",
        soul: "",
      });
      assert.equal(clearedProject.agentsExists, false);
      assert.equal(clearedProject.soulExists, false);

      const globalOnly = yield* resolveAgentInstructionsForTurn({
        fileSystem: fs,
        path,
        stateDir: config.stateDir,
        projectRoot,
        worktreePath: null,
      });
      assert.deepEqual(globalOnly, {
        globalAgents: "Global rule",
        globalSoul: "Global soul",
      });
    }),
  );

  it.effect("rejects unknown workspace roots", () =>
    Effect.gen(function* () {
      const error = yield* getAgentInstructions({
        workspaceRoot: `/tmp/${UNKNOWN_WORKSPACE_PREFIX}dir`,
      }).pipe(Effect.flip);
      assert.equal(error._tag, "AgentInstructionsError");
    }),
  );
});
