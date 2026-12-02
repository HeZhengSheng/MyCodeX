export interface ChangedFile {
  readonly path: string;
  readonly previousPath?: string;
  readonly added: number | null;
  readonly removed: number | null;
}

interface Hunk {
  readonly context: string;
  readonly line: number;
  readonly added: string[];
  readonly removed: string[];
}

const GENERATED =
  /(^|\/)(?:\.repos|translations|locales|fixtures|dist|__snapshots__)(\/|$)|(?:lock\.ya?ml|\.snap|\.gen\.ts)$/;
const TEST = /(?:\.(?:test|spec|e2e)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|tests|__tests__)\/)/;
const DOC = /(?:\.(?:md|mdx|rst)$|^docs\/)/;

export function parseStats(raw: string): ChangedFile[] {
  const records = raw.split("\0");
  const files: ChangedFile[] = [];
  for (let index = 0; index < records.length; index++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index] ?? "");
    if (!match) continue;
    const [, added, removed, path] = match;
    const previousPath = path === "" ? records[++index] : undefined;
    const name = path || records[++index];
    if (!name) continue;
    files.push({
      path: name,
      ...(previousPath ? { previousPath } : {}),
      added: added === "-" ? null : Number(added),
      removed: removed === "-" ? null : Number(removed),
    });
  }
  return files;
}

export function selectEvidenceFiles(files: readonly ChangedFile[]) {
  const score = (file: ChangedFile) =>
    (GENERATED.test(file.path) ? 0 : TEST.test(file.path) ? 100 : DOC.test(file.path) ? 50 : 200) +
    Math.min(49, (file.added ?? 0) + (file.removed ?? 0));
  const candidates = files
    .filter(({ added, removed }) => added !== null && removed !== null && added + removed <= 1600)
    .toSorted((a, b) => score(b) - score(a));
  const primary = candidates.filter(({ path }) => !GENERATED.test(path));
  const checks = primary.filter(({ path }) => TEST.test(path)).slice(0, 4);
  return [...new Set([...(primary.length ? primary : candidates).slice(0, 16), ...checks])];
}

function parseHunks(patch: string) {
  const files = new Map<string, Hunk[]>();
  let oldPath = "";
  let path = "";
  let hunk: Hunk | undefined;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      oldPath = "";
      path = "";
      hunk = undefined;
    } else if (!hunk && line.startsWith("--- a/")) {
      oldPath = line.slice(6).replace(/\t$/, "");
    } else if (!hunk && line.startsWith("+++ ")) {
      path = line.startsWith("+++ b/") ? line.slice(6).replace(/\t$/, "") : oldPath;
    } else if (line.startsWith("@@ ")) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@\s*(.*)$/.exec(line);
      if (!match || !path) continue;
      hunk = { line: Number(match[1]), context: match[2] ?? "", added: [], removed: [] };
      const hunks = files.get(path) ?? [];
      hunks.push(hunk);
      files.set(path, hunks);
    } else if (line.startsWith("+")) {
      hunk?.added.push(line.slice(1));
    } else if (line.startsWith("-")) {
      hunk?.removed.push(line.slice(1));
    }
  }
  return files;
}

const areaPatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/^apps\/web\//, "Web 界面"],
  [/^apps\/desktop\//, "桌面端"],
  [/^apps\/mobile\//, "移动端"],
  [/^apps\/server\//, "服务端"],
  [/^packages\/contracts\//, "通信契约"],
  [/^packages\/client-runtime\//, "客户端连接"],
  [/^packages\/source-control/, "Git 与代码托管"],
  [/^packages\/(?:provider-|effect-codex)/, "代理接入"],
  [/^packages\//, "共享模块"],
  [/^(?:\.github\/|scripts\/|infra\/)/, "构建与运维"],
  [/^(?:native\/|packaging\/)/, "系统与打包"],
];

function fileArea(path: string) {
  if (/\/translations\//.test(path)) return "界面翻译";
  if (/lock\.ya?ml$/.test(path)) return "依赖锁文件";
  if (DOC.test(path)) return "文档";
  return areaPatterns.find(([pattern]) => pattern.test(path))?.[1] ?? "仓库文件";
}

const behaviorPatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:if|else|case)\b|\?\?|\?\s+[^?]|\.filter\(|\.match\(/, "条件或筛选逻辑"],
  [/\b(?:retry|timeout|sleep|debounce|backoff|AbortSignal)\w*/i, "重试、超时或调度逻辑"],
  [/\b(?:throw|catch|fail|toast|alert)\w*/i, "报错或提示处理"],
  [/\b(?:save|persist|write|delete|remove|restore|rollback)\w*/i, "写入、清理或恢复逻辑"],
  [/\b(?:schema|decode|parse|validate|encode)\w*/i, "数据解析或校验"],
  [/\b(?:focus|keyboard|onKeyDown|aria-[\w-]+|tabIndex)\b/i, "键盘操作、焦点或无障碍属性"],
  [/\b(?:sort|localeCompare|orderBy)\b/, "排序逻辑"],
  [/\b(?:useMemo|memo|cache)\w*/i, "缓存或重复计算处理"],
];

function usefulLines(lines: readonly string[]) {
  return lines.map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));
}

function detailsOf(hunks: readonly Hunk[], key: "added" | "removed") {
  return usefulLines(hunks.flatMap((hunk) => hunk[key]));
}

function guardChange(hunks: readonly Hunk[]) {
  const condition = (lines: readonly string[]) =>
    usefulLines(lines)
      .map((line) => /^if\s*\((.+)\)\s*(?:\{|return\b|throw\b|$)/.exec(line)?.[1])
      .find(Boolean);
  for (const hunk of hunks) {
    const before = condition(hunk.removed);
    const after = condition(hunk.added);
    if (before && after && before !== after) {
      return `将判断条件从「${quote(before, 85)}」改为「${quote(after, 85)}」`;
    }
    if (after && !before) return `新增「${quote(after, 85)}」判断`;
  }
  return undefined;
}

function calls(lines: string) {
  const excluded =
    /^(?:if|map|filter|from|for|function|return|expect|test|it|describe|catch|while|String|Number|Boolean|void|fn|succeed|sync|trim|slice|push|has|get|set|of|then|pipe)$/;
  return [
    ...new Set(Array.from(lines.matchAll(/\b([A-Za-z_$][\w$.]*)\s*\(/g), ([, name]) => name ?? "")),
  ].filter((name) => !excluded.test(name.split(".").at(-1) ?? ""));
}

function quote(text: string, max = 130) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function excerpt(hunks: readonly Hunk[]) {
  return hunks
    .filter(({ added, removed }) => usefulLines([...added, ...removed]).length > 0)
    .slice(0, 2)
    .map(({ line, context, added, removed }) => ({
      line,
      context: quote(context),
      added: usefulLines(added)
        .slice(0, 4)
        .map((value) => quote(value, 200)),
      removed: usefulLines(removed)
        .slice(0, 4)
        .map((value) => quote(value, 200)),
    }));
}

function describeFile(file: ChangedFile, hunks: readonly Hunk[]) {
  const name = file.path.split("/").at(-1) ?? file.path;
  const added = detailsOf(hunks, "added");
  const removed = detailsOf(hunks, "removed");
  if (file.previousPath && !added.length && !removed.length) {
    return `将 ${file.previousPath} 移至 ${file.path}。`;
  }
  if (file.added === null) return `更新二进制文件 ${name}。`;
  if (hunks.length > 0 && [...added, ...removed].length === 0) {
    return `调整 ${name} 的空白或格式。`;
  }
  if (!hunks.length) return `更新 ${name}（增加 ${file.added} 行，删除 ${file.removed} 行）。`;
  if (DOC.test(file.path) || GENERATED.test(file.path)) {
    const line = added.find((value) => !/^[{[\]}]+$/.test(value)) ?? removed[0];
    return `${added.length ? "补充或修改" : "移除"} ${name} 中的内容${line ? `，涉及「${quote(line)}」` : ""}。`;
  }

  const asCode = (lines: string[]) =>
    lines.filter((line) => !/^(?:\/\/|\/\*|\*\s|import\s)/.test(line)).join("\n");
  const newText = asCode(added);
  const oldText = asCode(removed);
  const newCalls = calls(newText);
  const oldCalls = calls(oldText);
  const introduced = newCalls.filter((name) => !oldCalls.includes(name)).slice(0, 3);
  const dropped = oldCalls.filter((name) => !newCalls.includes(name)).slice(0, 3);
  const behavior = behaviorPatterns
    .filter(([pattern]) => pattern.test(newText) || pattern.test(oldText))
    .map(([, label]) => label)
    .slice(0, 2);
  const focus = hunks.find(
    ({ context }) => context && !/^(?:import|\/\/|\/\*)/.test(context),
  )?.context;
  const guard = guardChange(hunks);
  const parts = [
    ...(guard ? [guard] : behavior.length ? [`调整${behavior.join("和")}`] : []),
    ...(introduced.length ? [`加入 ${introduced.join("、")} 调用或定义`] : []),
    ...(dropped.length ? [`移除 ${dropped.join("、")} 调用或定义`] : []),
  ];
  if (!parts.length) {
    const sample = added[0] ?? removed[0];
    parts.push(sample ? `${added.length ? "改为" : "移除"}「${quote(sample)}」` : "调整代码");
  }
  return `${name}${focus ? ` 在「${quote(focus, 65)}」附近` : ""}${parts.join("，")}。`;
}

function testCases(files: ReadonlyMap<string, Hunk[]>) {
  const cases: string[] = [];
  for (const [path, hunks] of files) {
    if (!TEST.test(path)) continue;
    for (const hunk of hunks) {
      for (const text of [hunk.added.join("\n"), hunk.context]) {
        for (const match of text.matchAll(
          /\b(?:it|test)(?:\.[\w.]+)?\(\s*["'`]([^"'`\r\n]{10,180})/g,
        )) {
          if (match[1] && !cases.includes(match[1])) cases.push(match[1]);
        }
      }
    }
  }
  return cases.slice(0, 3);
}

export function summarizeDiff(
  files: readonly ChangedFile[],
  evidenceFiles: readonly ChangedFile[],
  patch: string,
) {
  const hunks = parseHunks(patch);
  const source = evidenceFiles.filter(({ path }) => !TEST.test(path) && !GENERATED.test(path));
  const main = source.length ? source : evidenceFiles;
  const highlights = (main.length ? main : files).slice(0, 3);
  return {
    areas: [...new Set(files.map(({ path }) => fileArea(path)))],
    summary: highlights.length
      ? highlights.map((file) => describeFile(file, hunks.get(file.path) ?? []))
      : ["此提交相对第一个父提交没有文件内容变化。"],
    tests: testCases(hunks),
    inspected: hunks.size,
    files: files.map((file) => ({ ...file, evidence: excerpt(hunks.get(file.path) ?? []) })),
  };
}
