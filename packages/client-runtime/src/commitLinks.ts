import type { RepositoryIdentity } from "@t3tools/contracts";
import { parseGitRemoteRepository } from "@t3tools/shared/git";

export function projectCommitUrl(
  identity: RepositoryIdentity | null | undefined,
  sha: string,
): string | null {
  if (!identity || !/^[a-f\d]{7,64}$/i.test(sha)) return null;
  const remote = parseGitRemoteRepository(identity.locator.remoteUrl);
  if (!remote) return null;
  const project = URL.parse(identity.webUrl ?? `https://${remote.host}/${remote.path}`);
  if (!project || (project.protocol !== "https:" && project.protocol !== "http:")) return null;
  const suffix =
    project.hostname === "gitlab.com"
      ? "-/commit"
      : project.hostname === "bitbucket.org"
        ? "commits"
        : "commit";
  project.pathname = `${project.pathname.replace(/\/+$/, "")}/${suffix}/${sha}`;
  project.search = "";
  project.hash = "";
  project.username = "";
  project.password = "";
  return project.toString();
}
