import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { parseStats, selectEvidenceFiles, summarizeDiff } from "./diff.ts";

export const repository = "pingdotgg/t3code";
export const initialCommit = "f0f72684602e01742a494f5dcb43b6e33f58dbac";
// The nearest upstream snapshot found by comparing blob IDs with MyCodeX's initial tree.
export const baseline = "179e6c3e518662488f01df22ce6d9fbaf7941a40";
export const baselineTime = "2026-12-01T05:25:18Z";
export const refreshMinutes = 10;

const upstreamRef = "refs/remotes/upstream/main";
const remote = `https://github.com/${repository}.git`;
const earliestFetch = "2026-11-30T23:00:00Z";
const pageSize = 18;

class GitCommandError extends Schema.TaggedError<GitCommandError>()("GitCommandError", {
  message: Schema.String,
}) {}

interface Commit {
  readonly sha: string;
  readonly parents: string[];
  readonly timestamp: number;
  readonly author: string;
  readonly subject: string;
}

type Analysis = ReturnType<typeof summarizeDiff>;

function parseHistory(raw: string) {
  const fields = raw.split("\0");
  const commits: Commit[] = [];
  for (let index = 0; index + 4 < fields.length; index += 5) {
    const [sha, parents, timestamp, author, subject] = fields.slice(index, index + 5);
    if (sha && parents && timestamp && author !== undefined && subject !== undefined) {
      commits.push({
        sha,
        parents: parents.split(" "),
        timestamp: Number(timestamp),
        author,
        subject,
      });
    }
  }
  return commits.sort((a, b) => a.timestamp - b.timestamp || a.sha.localeCompare(b.sha));
}

export const makeHistory = Effect.fn("UpstreamMonitor.makeHistory")(function* (directory: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* fs.makeDirectory(directory, { recursive: true });
  const cache = yield* Ref.make<{
    readonly commits: readonly Commit[];
    readonly head: string | null;
    readonly checkedAt: string | null;
    readonly refreshing: boolean;
    readonly error: string | null;
  }>({ commits: [], head: null, checkedAt: null, refreshing: true, error: null });
  const analyses = new Map<string, Analysis>();
  const refreshLock = yield* Semaphore.make(1);
  const diffSlots = yield* Semaphore.make(4);

  const git = Effect.fn("UpstreamMonitor.git")(function* (
    args: readonly string[],
    timeout = "45 seconds",
  ) {
    return yield* Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(
          "git",
          ["--literal-pathspecs", "-c", "core.quotePath=false", "-c", "gc.auto=0", ...args],
          { cwd: directory, extendEnv: true, env: { GIT_TERMINAL_PROMPT: "0" } },
        ),
      );
      const [code, out, err] = yield* Effect.all(
        [
          child.exitCode,
          child.stdout.pipe(Stream.decodeText(), Stream.mkString),
          child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        ],
        { concurrency: "unbounded" },
      );
      if (Number(code) !== 0) {
        return yield* new GitCommandError({
          message: err.trim().slice(-800) || `git ${args[0]} (${code})`,
        });
      }
      return out;
    }).pipe(Effect.scoped, Effect.timeout(timeout));
  });

  const index = Effect.fn("UpstreamMonitor.index")(function* () {
    const head = (yield* git(["rev-parse", "--verify", upstreamRef])).trim();
    if ((yield* Ref.get(cache)).head === head) return;
    yield* git(["merge-base", "--is-ancestor", baseline, head]).pipe(
      Effect.mapError(
        () => new GitCommandError({ message: "上游 main 已无法追溯到监测基线。请核对上游历史。" }),
      ),
    );
    const log = yield* git([
      "log",
      "--format=%H%x00%P%x00%ct%x00%an%x00%s",
      "-z",
      `${baseline}..${head}`,
    ]);
    const commits = parseHistory(log);
    yield* Ref.update(cache, (state) => ({ ...state, head, commits }));
  });

  const refresh = refreshLock.withPermitsIfAvailable(1)(
    Effect.gen(function* () {
      yield* Ref.update(cache, (state) => ({ ...state, refreshing: true, error: null }));
      yield* Effect.gen(function* () {
        if (!(yield* fs.exists(path.join(directory, "config")))) {
          yield* git(["init", "--bare", "--template="]);
        }
        const cached = yield* git(["show-ref", "--verify", upstreamRef]).pipe(Effect.option);
        if (cached._tag === "Some") yield* index().pipe(Effect.ignore);
        yield* git(
          [
            "fetch",
            "--no-tags",
            "--no-auto-maintenance",
            ...(cached._tag === "None" ? [`--shallow-since=${earliestFetch}`] : []),
            remote,
            `+refs/heads/main:${upstreamRef}`,
          ],
          "4 minutes",
        );
        yield* index();
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
        yield* Ref.update(cache, (state) => ({ ...state, checkedAt }));
      }).pipe(
        Effect.catch((error) =>
          Ref.update(cache, (state) => ({
            ...state,
            error: error instanceof Error ? error.message : String(error),
          })),
        ),
        Effect.ensuring(Ref.update(cache, (state) => ({ ...state, refreshing: false }))),
      );
    }),
  );

  const analyze = Effect.fn("UpstreamMonitor.analyze")(function* (commit: Commit) {
    return yield* diffSlots.withPermits(1)(
      Effect.gen(function* () {
        const cached = analyses.get(commit.sha);
        if (cached) return cached;
        const parent = commit.parents[0];
        if (!parent) return summarizeDiff([], [], "");
        const options = ["diff", "--no-ext-diff", "--no-textconv", "--find-renames"];
        const stats = yield* git([...options, "--numstat", "-z", parent, commit.sha, "--"]);
        const files = parseStats(stats);
        const evidence = selectEvidenceFiles(files);
        const paths = [
          ...new Set(
            evidence.flatMap((file) =>
              file.previousPath ? [file.previousPath, file.path] : [file.path],
            ),
          ),
        ];
        const patch = paths.length
          ? yield* git([
              ...options,
              "--no-color",
              "--src-prefix=a/",
              "--dst-prefix=b/",
              "--unified=0",
              parent,
              commit.sha,
              "--",
              ...paths,
            ])
          : "";
        const analysis = summarizeDiff(files, evidence, patch);
        if (analyses.size >= 320) analyses.delete(analyses.keys().next().value ?? "");
        analyses.set(commit.sha, analysis);
        return analysis;
      }),
    );
  });

  const getPage = Effect.fn("UpstreamMonitor.getPage")(function* (input: {
    readonly page: number;
    readonly query: string;
    readonly newestFirst: boolean;
  }) {
    const { commits, ...status } = yield* Ref.get(cache);
    const query = input.query.trim().toLowerCase();
    const filtered = query
      ? commits.filter(({ sha, subject, author }) =>
          `${sha} ${subject} ${author}`.toLowerCase().includes(query),
        )
      : commits;
    const count = filtered.length;
    const page = Math.min(Math.max(1, input.page), Math.max(1, Math.ceil(count / pageSize)));
    const offset = (page - 1) * pageSize;
    const selected = input.newestFirst
      ? filtered.slice(Math.max(0, count - offset - pageSize), count - offset).reverse()
      : filtered.slice(offset, offset + pageSize);
    const items = yield* Effect.forEach(
      selected,
      (commit) =>
        analyze(commit).pipe(
          Effect.match({
            onSuccess: (analysis) => ({ ...commit, analysis, analysisError: null }),
            onFailure: (error) => ({
              ...commit,
              analysis: null,
              analysisError: error instanceof Error ? error.message : String(error),
            }),
          }),
        ),
      { concurrency: 4 },
    );
    return { ...status, items, page, pageSize, count, total: commits.length };
  });

  return { refresh, getPage };
});
