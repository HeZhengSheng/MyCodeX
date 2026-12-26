import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import "../index.css";

const VALID_IMAGE_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z8AAAAASUVORK5CYII=";
const MISSING_IMAGE_MARKER = "missing.png";
const ENV_ID = EnvironmentId.make("environment-bot-images");
const BOT_WORKSPACE_DIR = "C:\\Users\\hank\\.t3\\bots\\bot_ethan";

const assetState = vi.hoisted(() => ({
  requests: [] as Array<unknown>,
  denied: false,
}));

vi.mock(import("~/state/assets"), async (original) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const createUrl = Atom.family((key: string) =>
    Atom.make(() => {
      const parsed = JSON.parse(key) as { readonly resource: { readonly path?: string } };
      assetState.requests.push(parsed.resource);
      if (parsed.resource.path?.includes(MISSING_IMAGE_MARKER)) {
        return AsyncResult.fail(new Error("Asset not found"));
      }
      return AsyncResult.success({
        relativeUrl: VALID_IMAGE_URL,
        expiresAt: Number.MAX_SAFE_INTEGER,
      });
    }).pipe(Atom.keepAlive),
  );
  const actual = await original();
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: (target: { readonly input: unknown }) => createUrl(JSON.stringify(target.input)),
    },
  };
});

vi.mock(import("~/state/session"), async (original) => {
  const { Option } = await import("effect");
  const { PrimaryConnectionTarget } = await import("@t3tools/client-runtime/connection");
  const { AuthStandardClientScopes, EnvironmentId } = await import("@t3tools/contracts");
  const target = new PrimaryConnectionTarget({
    environmentId: EnvironmentId.make("environment-bot-images"),
    label: "Local",
    httpBaseUrl: "http://localhost:1",
    wsBaseUrl: "ws://localhost:1",
  });
  const prepared: PreparedConnection = {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: target.httpBaseUrl,
    socketUrl: target.wsBaseUrl,
    httpAuthorization: null,
    target,
  };
  const granted = new Set<string>(AuthStandardClientScopes);
  const hasScope = (environmentId: unknown, scope: string) =>
    environmentId !== null && granted.has(scope);
  return {
    ...(await original()),
    usePreparedConnection: () => Option.some(prepared),
    useEnvironmentScope: hasScope as never,
    readEnvironmentScope: hasScope as never,
  };
});

vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () =>
    assetState.denied
      ? { canReadFiles: false, isPending: false, error: null }
      : { canReadFiles: true, isPending: false, error: null },
}));

vi.mock(import("~/remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));

import ChatMarkdown from "./ChatMarkdown";

describe("ChatMarkdown local images without threadRef (Bots chat)", () => {
  it("loads Windows drive, Chinese/space, percent-encoded, and relative images via draft-workspace-file and expands on click", async () => {
    assetState.requests.length = 0;
    assetState.denied = false;
    const onImageExpand = vi.fn();

    const markdown = [
      "![Bots 侧栏提供方角标改前改后对比](C:/Users/hank/.t3/bots/bot_acafae3d-95ba-45a0-bb06-981bffee4404/artifacts/bot-provider-badge-compare.png)",
      "",
      "![中文空格图](<C:/Users/hank/测试 目录/截图 一.webp>)",
      "",
      "![编码路径图](C:/Users/hank/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/photo.jpg)",
      "",
      "![相对路径图](artifacts/relative-shot.png)",
    ].join("\n");

    await using screen = await render(
      <ChatMarkdown
        text={markdown}
        cwd={BOT_WORKSPACE_DIR}
        environmentId={ENV_ID}
        onImageExpand={onImageExpand}
      />,
    );

    const compareImg = screen.getByRole("button", {
      name: "Preview Bots 侧栏提供方角标改前改后对比",
    });
    await expect.element(compareImg).toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Preview 中文空格图" }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Preview 编码路径图" }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Preview 相对路径图" }))
      .toBeInTheDocument();

    expect(assetState.requests).toEqual([
      {
        _tag: "draft-workspace-file",
        cwd: BOT_WORKSPACE_DIR,
        path: "C:/Users/hank/.t3/bots/bot_acafae3d-95ba-45a0-bb06-981bffee4404/artifacts/bot-provider-badge-compare.png",
      },
      {
        _tag: "draft-workspace-file",
        cwd: BOT_WORKSPACE_DIR,
        path: "C:/Users/hank/测试 目录/截图 一.webp",
      },
      {
        _tag: "draft-workspace-file",
        cwd: BOT_WORKSPACE_DIR,
        path: "C:/Users/hank/中文 目录/photo.jpg",
      },
      {
        _tag: "draft-workspace-file",
        cwd: BOT_WORKSPACE_DIR,
        path: "artifacts/relative-shot.png",
      },
    ]);

    await userEvent.click(compareImg);
    expect(onImageExpand).toHaveBeenCalledTimes(1);
    expect(onImageExpand.mock.calls[0]?.[0].images).toHaveLength(4);
  });

  it("blocks relative path traversal outside cwd without requesting an asset URL", async () => {
    assetState.requests.length = 0;
    assetState.denied = false;

    await using screen = await render(
      <ChatMarkdown
        text="![越界图](../../userdata/secrets/key.png)"
        cwd={BOT_WORKSPACE_DIR}
        environmentId={ENV_ID}
      />,
    );

    expect(screen.container.textContent).toContain("Image unavailable");
    expect(assetState.requests).toEqual([]);
  });

  it("renders a clear fallback without overlapping the previous line for missing images", async () => {
    assetState.requests.length = 0;
    assetState.denied = false;

    await using screen = await render(
      <div className="max-w-[580px] text-sm leading-relaxed">
        <ChatMarkdown
          text={
            "第一行说明文字，用于检测下方兜底提示是否会压住上一行。\n\n![缺失截图](C:/Users/hank/.t3/bots/bot_ethan/missing.png)"
          }
          cwd={BOT_WORKSPACE_DIR}
          environmentId={ENV_ID}
        />
      </div>,
    );

    const alert = screen.getByRole("alert");
    await expect.element(alert).toBeInTheDocument();
    expect(alert.element().textContent).toContain("Image unavailable");
    expect(alert.element().textContent).toContain("缺失截图");

    const paragraphs = screen.container.querySelectorAll("p");
    expect(paragraphs.length).toBe(2);
    const textRect = paragraphs[0]!.getBoundingClientRect();
    const fallbackRect = alert.element().getBoundingClientRect();
    expect(fallbackRect.top).toBeGreaterThanOrEqual(textRect.bottom - 1);
  });

  it("renders an inline missing-image fallback without overlapping the previous line", async () => {
    assetState.requests.length = 0;
    assetState.denied = false;

    await using screen = await render(
      <div className="max-w-[580px] text-sm leading-relaxed">
        <ChatMarkdown
          text={
            "第一行说明文字，用于检测下方兜底提示是否会压住上一行。\n![缺失截图](C:/Users/hank/.t3/bots/bot_ethan/missing.png)"
          }
          cwd={BOT_WORKSPACE_DIR}
          environmentId={ENV_ID}
        />
      </div>,
    );

    await expect.element(screen.getByText(/Image unavailable · 缺失截图/)).toBeInTheDocument();
    const fallback = screen.container.querySelector<HTMLElement>("[data-markdown-copy]");
    expect(fallback).not.toBeNull();

    const paragraph = screen.container.querySelector("p");
    expect(paragraph).not.toBeNull();
    const walker = document.createTreeWalker(paragraph!, NodeFilter.SHOW_TEXT);
    const firstTextNode = walker.nextNode();
    expect(firstTextNode?.textContent).toContain("第一行说明文字");
    const range = document.createRange();
    range.selectNodeContents(firstTextNode!);
    const textRect = range.getBoundingClientRect();
    const fallbackRect = fallback!.getBoundingClientRect();
    expect(fallbackRect.top).toBeGreaterThanOrEqual(textRect.bottom - 1);
  });

  it("keeps blocked inline fallback clear of the previous line of text", async () => {
    assetState.requests.length = 0;
    assetState.denied = false;

    await using screen = await render(
      <div className="max-w-[580px] text-sm leading-relaxed">
        <ChatMarkdown
          text={
            "第一行说明文字，用于检测下方兜底提示是否会压住上一行。\n![越界截图](../../userdata/secrets/key.png)"
          }
          cwd={BOT_WORKSPACE_DIR}
          environmentId={ENV_ID}
        />
      </div>,
    );

    const fallback = screen.container.querySelector<HTMLElement>("[data-markdown-copy]");
    expect(fallback).not.toBeNull();
    expect(fallback!.textContent).toContain("Image unavailable");

    const paragraph = screen.container.querySelector("p");
    expect(paragraph).not.toBeNull();
    const walker = document.createTreeWalker(paragraph!, NodeFilter.SHOW_TEXT);
    const firstTextNode = walker.nextNode();
    expect(firstTextNode?.textContent).toContain("第一行说明文字");
    const range = document.createRange();
    range.selectNodeContents(firstTextNode!);
    const textRect = range.getBoundingClientRect();
    const fallbackRect = fallback!.getBoundingClientRect();
    expect(fallbackRect.top).toBeGreaterThanOrEqual(textRect.bottom - 1);
  });

  it("explains missing file access without requesting an asset URL", async () => {
    assetState.requests.length = 0;
    assetState.denied = true;

    await using screen = await render(
      <ChatMarkdown
        text="![权限测试](C:/Users/hank/.t3/bots/bot_ethan/shot.png)"
        cwd={BOT_WORKSPACE_DIR}
        environmentId={ENV_ID}
      />,
    );

    const alert = screen.getByRole("alert");
    await expect.element(alert).toBeInTheDocument();
    expect(alert.element().textContent).toContain("This connection cannot read host files");
    expect(assetState.requests).toEqual([]);
  });
});
