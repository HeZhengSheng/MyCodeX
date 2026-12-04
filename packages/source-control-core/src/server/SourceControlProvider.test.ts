import { assert, it } from "@effect/vitest";

import {
  repositoryPathFromRemoteUrl,
  transportSafeSourceControlErrorValue,
} from "./SourceControlProvider.ts";

it("removes URL credentials, query parameters, and fragments from error transport values", () => {
  assert.strictEqual(
    transportSafeSourceControlErrorValue(
      "https://user:secret@example.test/org/repo/pull/42?token=secret#discussion",
    ),
    "https://example.test/org/repo/pull/42",
  );
});

it.each([
  ["git@github.com:T3Tools/mxcode.git", "T3Tools/mxcode"],
  ["git@github.com:/T3Tools/mxcode.git", "T3Tools/mxcode"],
  ["github.com:T3Tools/mxcode.git", "T3Tools/mxcode"],
  ["github.com:/T3Tools/mxcode.git", "T3Tools/mxcode"],
  ["gitlab.com:T3Tools/platform/mxcode", "T3Tools/platform/mxcode"],
  ["hg::user@host:Owner/Repo.git", null],
  ["https://github.com/T3Tools/mxcode.git", "T3Tools/mxcode"],
  ["https://github.com/T3Tools/mxcode.git?view=compact", "T3Tools/mxcode"],
  ["https://github.com/T3Tools/mxcode.git#section", "T3Tools/mxcode"],
  ["C:/repos/mxcode", null],
  ["file:///tmp/T3Tools/mxcode.git", null],
])("reads the repository path of %s", (remoteUrl, expected) => {
  assert.strictEqual(repositoryPathFromRemoteUrl(remoteUrl), expected);
});
