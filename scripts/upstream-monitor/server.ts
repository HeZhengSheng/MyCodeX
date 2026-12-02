// @effect-diagnostics-next-line nodeBuiltinImport:off - NodeHttpServer.layer takes Node's createServer.
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import {
  baseline,
  baselineTime,
  initialCommit,
  makeHistory,
  refreshMinutes,
  repository,
} from "./history.ts";

const port = Flag.Int("port").pipe(
  Flag.withSchema(Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))),
  Flag.withDefault(8765),
);

const command = Command.make("upstream-monitor", { port }, ({ port }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const origin = `http://127.0.0.1:${port}`;
    const history = yield* makeHistory(
      path.resolve(import.meta.dirname, "../../.t3/upstream-monitor/git"),
    );
    yield* history.refresh.pipe(
      Effect.andThen(Effect.sleep(`${refreshMinutes} minutes`)),
      Effect.forever,
      Effect.forkScoped,
    );

    const local = Effect.fn("UpstreamMonitor.local")(function* <E, R>(
      response: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ) {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (
        request.headers.host !== `127.0.0.1:${port}` ||
        (request.headers.origin && request.headers.origin !== origin)
      ) {
        return HttpServerResponse.text("Forbidden", { status: 403 });
      }
      return yield* response;
    });

    const files = [
      ["/", "index.html", "text/html"],
      ["/style.css", "style.css", "text/css"],
      ["/app.js", "app.js", "text/javascript"],
    ] as const;
    const routes = HttpRouter.addAll([
      ...files.map(([url, name, type]) =>
        HttpRouter.route(
          "GET",
          url,
          local(
            HttpServerResponse.file(path.join(import.meta.dirname, name)).pipe(
              Effect.map(
                HttpServerResponse.setHeaders({
                  "content-type": `${type}; charset=utf-8`,
                  "content-security-policy":
                    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
                  "x-content-type-options": "nosniff",
                }),
              ),
            ),
          ),
        ),
      ),
      HttpRouter.route(
        "GET",
        "/api/commits",
        local(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            const { searchParams } = new URL(request.url, origin);
            const requestedPage = Number(searchParams.get("page"));
            const result = yield* history.getPage({
              page: Number.isSafeInteger(requestedPage) ? Math.max(1, requestedPage) : 1,
              query: searchParams.get("q")?.slice(0, 160) ?? "",
              newestFirst: searchParams.get("order") === "newest",
            });
            return HttpServerResponse.jsonUnsafe(
              { ...result, repository, baseline, baselineTime, initialCommit, refreshMinutes },
              {
                headers: { "cache-control": "no-store" },
              },
            );
          }),
        ),
      ),
      HttpRouter.route(
        "POST",
        "/api/refresh",
        local(
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            if (request.headers["x-upstream-monitor"] !== "refresh") {
              return HttpServerResponse.text("Forbidden", { status: 403 });
            }
            yield* history.refresh;
            return HttpServerResponse.empty({ status: 204 });
          }),
        ),
      ),
    ]);

    yield* Console.log(`MX Code 上游更新 · ${origin}`);
    return yield* HttpRouter.serve(routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(NodeHttp.createServer, { host: "127.0.0.1", port })),
      Layer.launch,
    );
  }).pipe(Effect.scoped),
);

if (import.meta.main) {
  Command.run(command, { version: "1.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
