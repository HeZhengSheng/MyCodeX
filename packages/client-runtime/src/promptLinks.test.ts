import {
  ProviderDriverKind,
  ProviderInstanceId,
  type RepositoryIdentity,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { findPromptLinkProjects, resolvePromptLinkModelSelection } from "./promptLinks.ts";

const identity = (canonicalKey: string, origin?: string): RepositoryIdentity => ({
  canonicalKey,
  locator: { source: "git-remote", remoteName: "origin", remoteUrl: `https://${canonicalKey}` },
  ...(origin ? { origin: { canonicalKey: origin } } : {}),
});

describe("findPromptLinkProjects", () => {
  it("keeps exact matches in order and never a fork of the repository", () => {
    const projects = [
      {
        id: "fork",
        repositoryIdentity: identity("github.com/pingdotgg/mxcode", "github.com/me/mxcode"),
      },
      { id: "none", repositoryIdentity: null },
      { id: "recent", repositoryIdentity: identity("github.com/PingDotGG/MXCode") },
      { id: "older", repositoryIdentity: identity("github.com/pingdotgg/mxcode") },
    ];
    const ids = (owner: string, name: string) =>
      findPromptLinkProjects(projects, { owner, name }).map((project) => project.id);
    expect(ids("pingdotgg", "mxcode")).toEqual(["recent", "older"]);
    expect(ids("me", "mxcode")).toEqual(["fork"]);
    expect(ids("gitlab", "x")).toEqual([]);
  });

  it("matches a checkout of the repository's GitCafe mirror", () => {
    const projects = [
      { id: "gitcafe", repositoryIdentity: identity("git.cafe/pingdotgg/mxcode") },
      { id: "staging", repositoryIdentity: identity("staging.git.cafe/pingdotgg/mxcode") },
      { id: "gitlab", repositoryIdentity: identity("gitlab.com/pingdotgg/mxcode") },
    ];
    expect(
      findPromptLinkProjects(projects, { owner: "pingdotgg", name: "mxcode" }).map(
        (project) => project.id,
      ),
    ).toEqual(["gitcafe", "staging"]);
  });
});

describe("resolvePromptLinkModelSelection", () => {
  const provider = (
    instanceId: string,
    driver: string,
    status: "ready" | "warning" | "error" | "disabled" = "ready",
    models: ReadonlyArray<{
      readonly slug: string;
      readonly name: string;
      readonly aliases?: ReadonlyArray<string>;
      readonly isDefault?: boolean;
    }> = [
      { slug: "small", name: "Small" },
      { slug: "big", name: "Big", aliases: ["opus"], isDefault: true },
    ],
  ) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    status,
    models,
  });

  it("maps the requested provider and model onto a usable instance", () => {
    const providers = [provider("broken", "claudeAgent", "error"), provider("work", "claudeAgent")];
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "claude", model: "small" }),
    ).toEqual({
      selection: { instanceId: "work", model: "small" },
      exact: true,
    });
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "claudeagent", model: "opus" }),
    ).toEqual({
      selection: { instanceId: "work", model: "big" },
      exact: true,
    });
  });

  it("uses the instance default for an unknown model, and nothing for a missing provider", () => {
    const providers = [provider("codex", "codex")];
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "codex", model: "nope" }),
    ).toEqual({
      selection: { instanceId: "codex", model: "big" },
      exact: false,
    });
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "cursor", model: null }),
    ).toBeNull();
  });

  it("checks other usable instances in ready-before-warning order for the requested model", () => {
    const providers = [
      provider("warn", "codex", "warning", [
        { slug: "work-only", name: "Work Only", isDefault: true },
        { slug: "warn-only", name: "Warn Only" },
      ]),
      provider("personal", "codex", "ready", [{ slug: "base", name: "Base", isDefault: true }]),
      provider("work", "codex", "ready", [
        { slug: "work-only", name: "Work Only", isDefault: true },
      ]),
      provider("broken", "codex", "error", [{ slug: "broken-only", name: "Broken Only" }]),
    ];

    expect(
      resolvePromptLinkModelSelection(providers, { provider: "codex", model: "work-only" }),
    ).toEqual({
      selection: { instanceId: "work", model: "work-only" },
      exact: true,
    });
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "codex", model: "warn-only" }),
    ).toEqual({
      selection: { instanceId: "warn", model: "warn-only" },
      exact: true,
    });
    expect(
      resolvePromptLinkModelSelection(providers, { provider: "codex", model: "broken-only" }),
    ).toEqual({
      selection: { instanceId: "personal", model: "base" },
      exact: false,
    });
  });
});
