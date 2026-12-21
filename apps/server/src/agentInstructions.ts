import {
  AgentInstructionsError,
  type ServerAgentInstructions,
  T3_AGENTS_FILE_NAME,
  T3_PROJECT_AGENTS_RELATIVE_PATH,
  T3_PROJECT_SOUL_RELATIVE_PATH,
  T3_SOUL_FILE_NAME,
} from "@t3tools/contracts";
import type { ProviderAdapterV2AgentInstructions } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as KnownWorkspaces from "./workspace/KnownWorkspaces.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";

const AGENT_INSTRUCTIONS_MAX_BYTES = 256 * 1024;
const UTF8_BOM = "\uFEFF";

function stripBom(value: string): string {
  return value.startsWith(UTF8_BOM) ? value.slice(1) : value;
}

function isNotFoundError(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  if ("reason" in cause && typeof cause.reason === "object" && cause.reason !== null) {
    const reason = cause.reason as { readonly _tag?: unknown };
    if (reason._tag === "NotFound") return true;
  }
  if ("cause" in cause) {
    return isNotFoundError((cause as { readonly cause?: unknown }).cause);
  }
  if ("code" in cause && (cause as { readonly code?: unknown }).code === "ENOENT") {
    return true;
  }
  return false;
}

const readFileIfPresent = Effect.fn("AgentInstructions.readFileIfPresent")(function* (
  fileSystem: FileSystem.FileSystem,
  filePath: string,
) {
  const stat = yield* fileSystem
    .stat(filePath)
    .pipe(
      Effect.catch((cause) =>
        isNotFoundError(cause)
          ? Effect.succeed(null)
          : Effect.logWarning("Failed to stat agent instruction file.", { filePath, cause }).pipe(
              Effect.as(null),
            ),
      ),
    );
  if (stat === null || stat.type !== "File") {
    return "";
  }
  const raw = yield* fileSystem
    .readFileString(filePath)
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Failed to read agent instruction file.", { filePath, cause }).pipe(
          Effect.as(""),
        ),
      ),
    );
  const text = stripBom(raw);
  if (Buffer.byteLength(text, "utf8") <= AGENT_INSTRUCTIONS_MAX_BYTES) {
    return text.trim();
  }
  return Buffer.from(text, "utf8")
    .subarray(0, AGENT_INSTRUCTIONS_MAX_BYTES)
    .toString("utf8")
    .trim();
});

function globalAgentInstructionPaths(
  path: Path.Path,
  stateDir: string,
): { readonly agentsPath: string; readonly soulPath: string } {
  return {
    agentsPath: path.join(stateDir, T3_AGENTS_FILE_NAME),
    soulPath: path.join(stateDir, T3_SOUL_FILE_NAME),
  };
}

function projectAgentInstructionPaths(
  path: Path.Path,
  workspaceRoot: string,
): { readonly agentsPath: string; readonly soulPath: string } {
  return {
    agentsPath: path.join(workspaceRoot, ".t3", T3_AGENTS_FILE_NAME),
    soulPath: path.join(workspaceRoot, ".t3", T3_SOUL_FILE_NAME),
  };
}

export const resolveAgentInstructionsForTurn = Effect.fn("AgentInstructions.resolveForTurn")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly stateDir: string;
    readonly projectRoot: string | null;
    readonly worktreePath: string | null;
  }): Effect.fn.Return<ProviderAdapterV2AgentInstructions | undefined> {
    const globalPaths = globalAgentInstructionPaths(input.path, input.stateDir);
    const projectPaths =
      input.projectRoot === null
        ? null
        : projectAgentInstructionPaths(input.path, input.projectRoot);
    const worktreePaths =
      input.worktreePath !== null && input.worktreePath !== input.projectRoot
        ? projectAgentInstructionPaths(input.path, input.worktreePath)
        : null;

    const [globalAgents, globalSoul, rootProjectAgents, rootProjectSoul, wtAgents, wtSoul] =
      yield* Effect.all(
        [
          readFileIfPresent(input.fileSystem, globalPaths.agentsPath),
          readFileIfPresent(input.fileSystem, globalPaths.soulPath),
          projectPaths
            ? readFileIfPresent(input.fileSystem, projectPaths.agentsPath)
            : Effect.succeed(""),
          projectPaths
            ? readFileIfPresent(input.fileSystem, projectPaths.soulPath)
            : Effect.succeed(""),
          worktreePaths
            ? readFileIfPresent(input.fileSystem, worktreePaths.agentsPath)
            : Effect.succeed(""),
          worktreePaths
            ? readFileIfPresent(input.fileSystem, worktreePaths.soulPath)
            : Effect.succeed(""),
        ],
        { concurrency: "unbounded" },
      );

    const projectAgents = rootProjectAgents || wtAgents;
    const projectSoul = rootProjectSoul || wtSoul;

    if (
      globalAgents.length === 0 &&
      globalSoul.length === 0 &&
      projectAgents.length === 0 &&
      projectSoul.length === 0
    ) {
      return undefined;
    }

    return {
      ...(globalAgents.length > 0 ? { globalAgents } : {}),
      ...(globalSoul.length > 0 ? { globalSoul } : {}),
      ...(projectAgents.length > 0 ? { projectAgents } : {}),
      ...(projectSoul.length > 0 ? { projectSoul } : {}),
    };
  },
);

const readExactFileForRpc = Effect.fn("AgentInstructions.readExactFileForRpc")(function* (
  fileSystem: FileSystem.FileSystem,
  filePath: string,
) {
  const exists = yield* fileSystem.exists(filePath).pipe(
    Effect.mapError(
      (cause) =>
        new AgentInstructionsError({
          detail: `Failed to inspect ${filePath}.`,
          cause,
        }),
    ),
  );
  if (!exists) {
    return { exists: false, contents: "" };
  }
  const contents = yield* fileSystem.readFileString(filePath).pipe(
    Effect.map(stripBom),
    Effect.mapError(
      (cause) =>
        new AgentInstructionsError({
          detail: `Failed to read ${filePath}.`,
          cause,
        }),
    ),
  );
  return { exists: true, contents };
});

const writeExactFileForRpc = Effect.fn("AgentInstructions.writeExactFileForRpc")(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  filePath: string,
  contents: string,
) {
  if (contents.trim().length === 0) {
    yield* fileSystem.remove(filePath, { force: true }).pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to clear ${filePath}.`,
            cause,
          }),
      ),
    );
    return;
  }
  yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new AgentInstructionsError({
          detail: `Failed to create directory for ${filePath}.`,
          cause,
        }),
    ),
  );
  yield* fileSystem.writeFileString(filePath, contents).pipe(
    Effect.mapError(
      (cause) =>
        new AgentInstructionsError({
          detail: `Failed to write ${filePath}.`,
          cause,
        }),
    ),
  );
});

const readProjectFileForRpc = Effect.fn("AgentInstructions.readProjectFileForRpc")(function* (
  workspaceFileSystem: WorkspaceFileSystem.WorkspaceFileSystem["Service"],
  workspaceRoot: string,
  relativePath: string,
) {
  const result = yield* workspaceFileSystem
    .readFile({
      cwd: workspaceRoot,
      relativePath,
      allowMissing: true,
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to read ${relativePath} in ${workspaceRoot}.`,
            cause,
          }),
      ),
    );
  if (result.exists === false) {
    return { exists: false, contents: "" };
  }
  return { exists: true, contents: result.contents };
});

const writeProjectFileForRpc = Effect.fn("AgentInstructions.writeProjectFileForRpc")(function* (
  workspaceFileSystem: WorkspaceFileSystem.WorkspaceFileSystem["Service"],
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  workspaceRoot: string,
  relativePath: string,
  contents: string,
) {
  if (contents.trim().length === 0) {
    // Only delete if the file currently resolves cleanly as a workspace file.
    const current = yield* readProjectFileForRpc(workspaceFileSystem, workspaceRoot, relativePath);
    if (!current.exists) return;
    const realRoot = yield* fileSystem.realPath(path.resolve(workspaceRoot)).pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to resolve ${workspaceRoot}.`,
            cause,
          }),
      ),
    );
    const fullPath = path.join(realRoot, relativePath);
    const realTarget = yield* fileSystem.realPath(fullPath).pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to resolve ${relativePath} in ${workspaceRoot}.`,
            cause,
          }),
      ),
    );
    if (!KnownWorkspaces.isWithinRoot(path, realTarget, realRoot)) {
      return yield* new AgentInstructionsError({
        detail: `Refusing to remove ${relativePath} outside ${workspaceRoot}.`,
      });
    }
    yield* fileSystem.remove(realTarget, { force: true }).pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to remove ${relativePath} in ${workspaceRoot}.`,
            cause,
          }),
      ),
    );
    return;
  }
  yield* workspaceFileSystem
    .writeFile({
      cwd: workspaceRoot,
      relativePath,
      contents,
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to write ${relativePath} in ${workspaceRoot}.`,
            cause,
          }),
      ),
    );
});

const assertRegisteredWorkspaceRoot = Effect.fn("AgentInstructions.assertRegisteredWorkspaceRoot")(
  function* (
    projectStore: ProjectStore.ProjectStoreV2["Service"],
    fileSystem: FileSystem.FileSystem,
    path: Path.Path,
    workspaceRoot: string,
  ) {
    const resolveCanonical = (target: string) => {
      const resolved = path.resolve(target);
      return fileSystem.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
    };
    const canonicalTarget = yield* resolveCanonical(workspaceRoot);
    const projects = yield* projectStore.listShells().pipe(
      Effect.mapError(
        (cause) =>
          new AgentInstructionsError({
            detail: `Failed to verify workspace '${workspaceRoot}'.`,
            cause,
          }),
      ),
    );
    for (const project of projects) {
      if ((yield* resolveCanonical(project.workspaceRoot)) === canonicalTarget) {
        return;
      }
      for (const folder of project.trackedFolders ?? []) {
        if ((yield* resolveCanonical(folder.path)) === canonicalTarget) {
          return;
        }
      }
    }
    return yield* new AgentInstructionsError({
      detail: `'${workspaceRoot}' is not a registered project or tracked folder.`,
    });
  },
);

export const getAgentInstructions = Effect.fn("AgentInstructions.get")(function* (input: {
  readonly workspaceRoot?: string;
}): Effect.fn.Return<
  ServerAgentInstructions,
  AgentInstructionsError,
  | ServerConfig.ServerConfig
  | FileSystem.FileSystem
  | Path.Path
  | ProjectStore.ProjectStoreV2
  | WorkspaceFileSystem.WorkspaceFileSystem
> {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const workspaceFileSystem = yield* WorkspaceFileSystem.WorkspaceFileSystem;

  if (input.workspaceRoot !== undefined) {
    yield* assertRegisteredWorkspaceRoot(projectStore, fileSystem, path, input.workspaceRoot);
    const paths = projectAgentInstructionPaths(path, input.workspaceRoot);
    const [agents, soul] = yield* Effect.all(
      [
        readProjectFileForRpc(
          workspaceFileSystem,
          input.workspaceRoot,
          T3_PROJECT_AGENTS_RELATIVE_PATH,
        ),
        readProjectFileForRpc(
          workspaceFileSystem,
          input.workspaceRoot,
          T3_PROJECT_SOUL_RELATIVE_PATH,
        ),
      ],
      { concurrency: "unbounded" },
    );
    return {
      agentsPath: paths.agentsPath,
      soulPath: paths.soulPath,
      agents: agents.contents,
      soul: soul.contents,
      agentsExists: agents.exists,
      soulExists: soul.exists,
    };
  }

  const paths = globalAgentInstructionPaths(path, config.stateDir);
  const [agents, soul] = yield* Effect.all(
    [
      readExactFileForRpc(fileSystem, paths.agentsPath),
      readExactFileForRpc(fileSystem, paths.soulPath),
    ],
    { concurrency: "unbounded" },
  );
  return {
    agentsPath: paths.agentsPath,
    soulPath: paths.soulPath,
    agents: agents.contents,
    soul: soul.contents,
    agentsExists: agents.exists,
    soulExists: soul.exists,
  };
});

export const saveAgentInstructions = Effect.fn("AgentInstructions.save")(function* (input: {
  readonly workspaceRoot?: string;
  readonly agents?: string;
  readonly soul?: string;
}): Effect.fn.Return<
  ServerAgentInstructions,
  AgentInstructionsError,
  | ServerConfig.ServerConfig
  | FileSystem.FileSystem
  | Path.Path
  | ProjectStore.ProjectStoreV2
  | WorkspaceFileSystem.WorkspaceFileSystem
> {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const workspaceFileSystem = yield* WorkspaceFileSystem.WorkspaceFileSystem;

  if (input.workspaceRoot !== undefined) {
    yield* assertRegisteredWorkspaceRoot(projectStore, fileSystem, path, input.workspaceRoot);
    if (input.agents !== undefined) {
      yield* writeProjectFileForRpc(
        workspaceFileSystem,
        fileSystem,
        path,
        input.workspaceRoot,
        T3_PROJECT_AGENTS_RELATIVE_PATH,
        input.agents,
      );
    }
    if (input.soul !== undefined) {
      yield* writeProjectFileForRpc(
        workspaceFileSystem,
        fileSystem,
        path,
        input.workspaceRoot,
        T3_PROJECT_SOUL_RELATIVE_PATH,
        input.soul,
      );
    }
    return yield* getAgentInstructions({ workspaceRoot: input.workspaceRoot });
  }

  const paths = globalAgentInstructionPaths(path, config.stateDir);
  if (input.agents !== undefined) {
    yield* writeExactFileForRpc(fileSystem, path, paths.agentsPath, input.agents);
  }
  if (input.soul !== undefined) {
    yield* writeExactFileForRpc(fileSystem, path, paths.soulPath, input.soul);
  }
  return yield* getAgentInstructions({});
});
