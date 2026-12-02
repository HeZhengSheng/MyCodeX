const get = (id) => document.getElementById(id);
const timeZone = "Asia/Shanghai";
const day = new Intl.DateTimeFormat("zh-CN", { timeZone, dateStyle: "long" });
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone, timeStyle: "medium", hourCycle: "h23" });
const brief = new Intl.DateTimeFormat("zh-CN", {
  timeZone,
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});
const number = new Intl.NumberFormat("zh-CN");
const repo = "https://github.com/pingdotgg/t3code";

let page = 1;
let pageCount = 1;
let request;
let queryTimer;
let refreshing = false;
let renderedVersion;
let lastData;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function commitLink(sha, label = `${sha.slice(0, 8)} ↗`) {
  const link = element("a", "commit-link mono", label);
  link.href = `${repo}/commit/${sha}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function renderEvidence(analysis) {
  const details = element("details");
  details.append(element("summary", "", `查看 ${analysis.files.length} 个变更文件`));
  const files = element("div", "files");
  for (const file of analysis.files) {
    const box = element("div", "file");
    const header = element("div", "file-header");
    const name = file.previousPath ? `${file.previousPath} → ${file.path}` : file.path;
    header.append(element("code", "", name));
    header.append(
      element("span", "", file.added === null ? "二进制" : `+${file.added}  −${file.removed}`),
    );
    box.append(header);
    for (const change of file.evidence) {
      const hunk = element("pre", "hunk");
      hunk.append(element("span", "", `@@ ${change.line}  ${change.context}`));
      for (const line of change.removed) hunk.append(element("span", "removed", `− ${line}`));
      for (const line of change.added) hunk.append(element("span", "added", `+ ${line}`));
      box.append(hunk);
    }
    files.append(box);
  }
  if (analysis.inspected < analysis.files.length) {
    details.append(
      element(
        "p",
        "cases",
        `摘要读取了 ${analysis.inspected} 个文件的文本差异。完整差异见提交链接。`,
      ),
    );
  }
  details.append(files);
  return details;
}

function renderCommit(commit, expanded) {
  const { analysis } = commit;
  const article = element("article", "commit");
  article.dataset.sha = commit.sha;
  const head = element("div", "commit-heading");
  const date = new Date(commit.timestamp * 1000);
  const time = element("time", "commit-clock mono", clock.format(date));
  time.dateTime = date.toISOString();
  head.append(time, element("h3", "", commit.subject || "无标题提交"), commitLink(commit.sha));
  article.append(head);

  const body = element("div", "commit-body");
  const meta = element("div", "meta");
  meta.append(element("span", "", commit.author));
  if (commit.parents.length > 1) meta.append(element("span", "", "合并提交 · 与第一个父提交比对"));
  if (analysis) {
    const added = analysis.files.reduce((sum, file) => sum + (file.added ?? 0), 0);
    const removed = analysis.files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
    if (analysis.areas.length > 0) meta.append(element("span", "", analysis.areas.join(" / ")));
    meta.append(
      element("span", "added mono", `+${number.format(added)}`),
      element("span", "removed mono", `−${number.format(removed)}`),
    );
  }
  body.append(meta);
  if (analysis) {
    const summary = element("ul", "change-summary");
    for (const line of analysis.summary) summary.append(element("li", "", line));
    body.append(summary);
    if (analysis.tests.length)
      body.append(element("p", "cases", `变更涉及的测试：${analysis.tests.join(" / ")}`));
    if (analysis.files.length) {
      const details = renderEvidence(analysis);
      details.open = expanded.has(commit.sha);
      body.append(details);
    }
  } else {
    body.append(element("p", "analysis-error", `读取代码差异失败。${commit.analysisError ?? ""}`));
  }
  article.append(body);
  return article;
}

function showStatus(message, error = false) {
  const status = get("status");
  status.hidden = !message;
  status.textContent = message;
  status.classList.toggle("error", error);
}

function render(data) {
  lastData = data;
  page = data.page;
  pageCount = Math.max(1, Math.ceil(data.count / data.pageSize));
  get("baseline-time").textContent =
    `${brief.format(new Date(data.baselineTime))} · 按初版源码匹配`;
  get("baseline").title = `与 MyCodeX ${data.initialCommit.slice(0, 8)} 的文件内容比对所得`;
  get("total").textContent = data.head ? number.format(data.total) : "—";
  get("checked").textContent = data.checkedAt ? brief.format(new Date(data.checkedAt)) : "—";
  get("interval").textContent = `监测服务运行时每 ${data.refreshMinutes} 分钟拉取`;
  get("refresh").disabled = refreshing || data.refreshing;
  get("refresh").textContent = refreshing || data.refreshing ? "检查中…" : "检查更新";

  const error = data.error ? `拉取失败${data.head ? "，正在显示缓存记录" : ""}。${data.error}` : "";
  showStatus(
    error ||
      (data.refreshing
        ? "正在拉取上游 main，首次下载可能需要一点时间…"
        : data.count
          ? ""
          : get("query").value
            ? "没有匹配的提交。"
            : "基线之后暂无提交。"),
    Boolean(error),
  );
  const version = data.items
    .map(({ sha, analysisError }) => `${sha}:${analysisError ?? ""}`)
    .join("|");
  if (version !== renderedVersion) {
    const expanded = new Set(
      Array.from(
        get("commits").querySelectorAll("article:has(details[open])"),
        (node) => node.dataset.sha,
      ),
    );
    const results = document.createDocumentFragment();
    let previousDay;
    for (const commit of data.items) {
      const currentDay = day.format(commit.timestamp * 1000);
      if (currentDay !== previousDay) results.append(element("div", "day", currentDay));
      previousDay = currentDay;
      results.append(renderCommit(commit, expanded));
    }
    get("commits").replaceChildren(results);
    renderedVersion = version;
  }
  get("pagination").hidden = data.count === 0;
  get("items-count").textContent =
    `显示 ${(page - 1) * data.pageSize + 1}–${Math.min(data.count, page * data.pageSize)} 条，共 ${number.format(data.count)} 条`;
  get("page").textContent = `${page} / ${pageCount}`;
  get("previous").disabled = page <= 1;
  get("next").disabled = page >= pageCount;
}

async function load() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const params = new URLSearchParams({
    page: String(page),
    order: get("order").value,
    q: get("query").value,
  });
  try {
    const response = await fetch(`/api/commits?${params}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!controller.signal.aborted) render(data);
  } catch (error) {
    if (!controller.signal.aborted) showStatus(`读取提交失败。${error.message}`, true);
  }
}

get("refresh").addEventListener("click", async () => {
  refreshing = true;
  get("refresh").disabled = true;
  get("refresh").textContent = "检查中…";
  showStatus("正在检查上游 main…");
  try {
    const response = await fetch("/api/refresh", {
      method: "POST",
      headers: { "x-upstream-monitor": "refresh" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    refreshing = false;
    await load();
  } catch (error) {
    refreshing = false;
    get("refresh").disabled = false;
    get("refresh").textContent = "检查更新";
    showStatus(`检查失败。${error.message}`, true);
  }
});
get("query").addEventListener("input", () => {
  clearTimeout(queryTimer);
  queryTimer = setTimeout(() => {
    page = 1;
    void load();
  }, 220);
});
get("order").addEventListener("change", () => {
  page = 1;
  void load();
});
for (const [id, step] of [
  ["previous", -1],
  ["next", 1],
]) {
  get(id).addEventListener("click", () => {
    page = Math.max(1, Math.min(pageCount, page + step));
    void load();
    get("timeline-title").scrollIntoView({ block: "start" });
  });
}
setInterval(() => {
  if (!refreshing && !document.hidden) void load();
}, 15_000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && lastData) void load();
});
void load();
