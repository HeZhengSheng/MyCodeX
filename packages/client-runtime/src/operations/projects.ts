import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import type {
  CommandId,
  EnvironmentId,
  ProjectMutation,
  ProjectTrackedFolder,
  ProjectId,
  ServerConfig,
} from "@t3tools/contracts";
import {
  cloneUrlProtocol,
  cloneUrlRepositoryPath,
  isScpLikeCloneUrl,
  withoutScpQuery,
} from "@t3tools/shared/cloneUrl";
import {
  isAbsolutePath,
  isExplicitRelativePath,
  isHostPath,
  newProjectFolderName,
} from "@t3tools/shared/path";

import {
  appendBrowsePathSegment,
  ensureBrowseDirectoryPath,
  findProjectByPath,
  getBrowseParentPath,
  inferProjectTitleFromPath,
  isExplicitRelativeProjectPath,
  isUnsupportedWindowsProjectPath,
  resolveProjectPathForDispatch,
} from "../state/projects.ts";
import type { EnvironmentProject } from "../state/models.ts";

export function canCreateProjectInEnvironment(
  connectionPhase: EnvironmentConnectionPhase | null | undefined,
): boolean {
  return connectionPhase === "connected";
}

export function availableScratchWorkspaceRoot(
  connectionPhase: EnvironmentConnectionPhase | null | undefined,
  serverConfig: Pick<ServerConfig, "scratchWorkspaceRoot"> | null | undefined,
): string | null {
  return canCreateProjectInEnvironment(connectionPhase)
    ? (serverConfig?.scratchWorkspaceRoot ?? null)
    : null;
}

export function defaultHostCloneUrl(repository: string): string {
  const path = repository.endsWith(".git") ? repository : `${repository}.git`;
  return `https://github.com/${path}`;
}

export function normalizePastedCloneUrl(input: string): string {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]+$/.test(trimmed)) {
    return defaultHostCloneUrl(trimmed);
  }
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;

  const page = URL.parse(trimmed);
  if (page === null) return trimmed;
  const { hostname, pathname } = page;
  const route = pathname.indexOf("/-/");
  if (
    route > 0 &&
    pathname.slice(0, route).split("/").filter(Boolean).length >= 2 &&
    !pathname.slice(0, route).includes("/src/branch/")
  ) {
    page.pathname = pathname.slice(0, route);
  } else {
    const routes =
      hostname === "bitbucket.org"
        ? "src|commits|branch"
        : hostname === "github.com" || hostname === "git.cafe" || hostname === "source.tanstack.com"
          ? "tree|blob|commit|commits"
          : null;
    const repoPath =
      routes === null
        ? null
        : new RegExp(`^(/[^/]+/[^/]+)/(?:${routes})(?:/|$)`).exec(pathname)?.[1];
    if (!repoPath) return trimmed;
    page.pathname =
      hostname === "source.tanstack.com" ? repoPath.replace(/^\/%40/i, "/@") : repoPath;
  }
  page.search = "";
  page.hash = "";
  return page.toString();
}

export function getAddProjectInitialQuery(baseDirectory: string | null | undefined): string {
  const trimmed = baseDirectory?.trim() ?? "";
  if (trimmed.length === 0) return "~/";
  // A bare relative setting such as `Desktop/dev` means a folder under home. The browser
  // navigates `~/` but not `~\` home paths.
  const isAnchored =
    trimmed === "~" ||
    isAbsolutePath(trimmed) ||
    trimmed.startsWith("~/") ||
    isExplicitRelativePath(trimmed);
  return ensureBrowseDirectoryPath(isAnchored ? trimmed : `~/${trimmed}`);
}

export function getCloneDirectoryName(repositoryOrRemoteUrl: string | null | undefined): string {
  const trimmed = (repositoryOrRemoteUrl ?? "").trim();
  // Local paths keep both delimiters. SSH remotes keep a literal # in the repository path.
  const isLocalPath =
    !trimmed.includes("://") && (isHostPath(trimmed) || isExplicitRelativePath(trimmed));
  const withoutQuery = isLocalPath
    ? trimmed
    : isScpLikeCloneUrl(trimmed)
      ? withoutScpQuery(trimmed)
      : trimmed.split(cloneUrlProtocol(trimmed) === "ssh" ? "?" : /[?#]/, 1)[0]!;
  const schemeIndex = withoutQuery.indexOf("://");
  const hasHost = schemeIndex >= 0 || /^[^/\\:]+@[^/\\:]+:/.test(withoutQuery);
  const pathPart = schemeIndex >= 0 ? withoutQuery.slice(schemeIndex + "://".length) : withoutQuery;
  const segments = pathPart.split(/[/\\:]+/).filter((segment) => segment.trim().length > 0);
  if (hasHost && segments.length < 2) {
    return "";
  }

  const lastSegment = segments.at(-1)?.trim() ?? "";
  if (hasHost && segments.length === 2 && /^\d+$/.test(lastSegment)) {
    return "";
  }
  const name = lastSegment.endsWith(".git") ? lastSegment.slice(0, -".git".length) : lastSegment;
  return name === "." || name === ".." ? "" : name;
}

/** The folder a clone gets below its base: `<repo>`, or `<host>/<owner>/<repo>` like ghq. */
export function getCloneDirectoryPath(
  remoteUrl: string,
  ghqCloneLayout: boolean,
  repository = remoteUrl,
): string {
  return (
    (ghqCloneLayout ? cloneUrlRepositoryPath(remoteUrl) : null) ?? getCloneDirectoryName(repository)
  );
}

/** The clone's own folder, which folder browsing keeps at the end of the destination. */
export function getCloneDirectoryLeafName(
  remoteUrl: string,
  ghqCloneLayout: boolean,
  repository = remoteUrl,
): string {
  return getCloneDirectoryPath(remoteUrl, ghqCloneLayout, repository).split("/").at(-1) ?? "";
}

export function getCloneDestinationPath(
  directoryPath: string,
  directoryName: string | null | undefined,
): string {
  const name = directoryName?.trim() ?? "";
  if (name.length === 0) {
    return directoryPath;
  }
  const base = ensureBrowseDirectoryPath(directoryPath);
  return `${base}${base.endsWith("\\") ? name.replaceAll("/", "\\") : name}`;
}

export function getNewProjectPathPreview(newProjectsRoot: string, name: string): string {
  return getCloneDestinationPath(newProjectsRoot, newProjectFolderName(name));
}

export function getCloneDestinationBrowsePath(input: {
  readonly browseDirectoryPath: string;
  readonly selectedDirectoryName: string;
  readonly cloneDirectoryName: string;
  readonly caseSensitive: boolean;
}): string {
  const selectedDirectoryPath = appendBrowsePathSegment(
    input.browseDirectoryPath,
    input.selectedDirectoryName,
  );
  const selectedDirectoryMatches = input.caseSensitive
    ? input.selectedDirectoryName === input.cloneDirectoryName
    : input.selectedDirectoryName.toLowerCase() === input.cloneDirectoryName.toLowerCase();
  return selectedDirectoryMatches
    ? selectedDirectoryPath
    : getCloneDestinationPath(selectedDirectoryPath, input.cloneDirectoryName);
}

// The native picker returns a full path, not a name under the browsed directory.
// Split it and reuse the in-app rules so a folder already named after the
// repository stays that folder instead of becoming repo/repo.
export function getCloneDestinationForPickedFolder(input: {
  readonly pickedPath: string;
  readonly cloneDirectoryName: string;
  readonly caseSensitive: boolean;
}): string {
  const parentPath = getBrowseParentPath(input.pickedPath);
  if (parentPath === null) {
    return getCloneDestinationPath(input.pickedPath, input.cloneDirectoryName);
  }
  return getCloneDestinationBrowsePath({
    browseDirectoryPath: parentPath,
    selectedDirectoryName: inferProjectTitleFromPath(input.pickedPath),
    cloneDirectoryName: input.cloneDirectoryName,
    caseSensitive: input.caseSensitive,
  });
}

export function resolveAddProjectPath(
  input: {
    readonly rawPath: string;
    readonly currentProjectCwd?: string | null;
    readonly platform: string;
  },
  resolve: MFunctionType = mFallback,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string } {
  const rawPath = input.rawPath.trim();
  if (rawPath.length === 0) {
    return { ok: false, error: resolve(msg("Enter a project path.")) };
  }
  if (isUnsupportedWindowsProjectPath(rawPath, input.platform)) {
    return {
      ok: false,
      error: resolve(msg("Windows-style paths are only supported on Windows environments.")),
    };
  }
  if (isExplicitRelativeProjectPath(rawPath) && !input.currentProjectCwd) {
    return {
      ok: false,
      error: resolve(msg("Relative paths require an active project in this environment.")),
    };
  }
  const path = resolveProjectPathForDispatch(rawPath, input.currentProjectCwd);
  return path.length === 0
    ? { ok: false, error: resolve(msg("Enter a project path.")) }
    : { ok: true, path };
}

export function findExistingAddProject(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly environmentId: EnvironmentId;
  readonly path: string;
}): EnvironmentProject | null {
  return (
    findProjectByPath(
      input.projects.filter((project) => project.environmentId === input.environmentId),
      input.path,
    ) ?? null
  );
}

export function buildProjectCreateCommand(input: {
  readonly commandId: CommandId;
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly trackedFolders?: ReadonlyArray<ProjectTrackedFolder>;
}): Extract<ProjectMutation, { type: "project.create" }> {
  return {
    type: "project.create",
    commandId: input.commandId,
    projectId: input.projectId,
    title: inferProjectTitleFromPath(input.workspaceRoot),
    workspaceRoot: input.workspaceRoot,
    createWorkspaceRootIfMissing: true,
    defaultModelSelection: null,
    ...(input.trackedFolders === undefined || input.trackedFolders.length === 0
      ? {}
      : { trackedFolders: input.trackedFolders }),
  };
}
