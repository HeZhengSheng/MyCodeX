// @effect-diagnostics nodeBuiltinImport:off - uses Node crypto createHash/timingSafeEqual for bearer token verification.
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "node:crypto";

import type { BotId } from "@t3tools/contracts";

import { BotService } from "./BotService.ts";
import type { BotLocalTools } from "./BotCollaborationTools.ts";

export interface BotRelayGrant {
  readonly grantId: string;
  readonly botId: BotId;
  readonly serverName: string;
  readonly tokenHash: Buffer;
  readonly upstreamUrl?: string | undefined;
  readonly upstreamHeaders: Readonly<Record<string, string>>;
  readonly localTools?: BotLocalTools;
  readonly upstreamSession: { id?: string; protocol?: string };
}

function sha256(value: string): Buffer {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest();
}

export interface BotToolRelayShape {
  readonly issueGrant: (input: {
    readonly botId: BotId;
    readonly serverName: string;
    readonly upstreamUrl?: string;
    readonly upstreamHeaders: Readonly<Record<string, string>>;
    readonly localTools?: BotLocalTools;
  }) => Effect.Effect<{ readonly grantId: string; readonly bearerToken: string }>;
  readonly revokeGrant: (grantId: string) => Effect.Effect<void>;
  readonly resolveHttpTarget: (token: string) => Effect.Effect<BotRelayGrant | null>;
}

/**
 * Local proxy for Bot MCP tools.
 * Agents receive only opaque loopback bearer tokens; upstream secrets stay in-process.
 */
export class BotToolRelay extends Context.Service<BotToolRelay, BotToolRelayShape>()(
  "t3/bots/BotToolRelay",
) {
  static readonly layer = Layer.effect(
    BotToolRelay,
    Effect.gen(function* () {
      const botService = yield* BotService;
      const random = yield* SecureRandom.SecureRandom;
      const grants = new Map<string, BotRelayGrant>();

      const issueGrant: BotToolRelayShape["issueGrant"] = Effect.fn("BotToolRelay.issueGrant")(
        function* (input) {
          const grantId = `grant_${yield* random.uuidV4()}`;
          const bearerToken = `mxb_${yield* random.uuidV4()}`;
          grants.set(grantId, {
            grantId,
            botId: input.botId,
            serverName: input.serverName,
            tokenHash: sha256(bearerToken),
            ...(input.upstreamUrl !== undefined ? { upstreamUrl: input.upstreamUrl } : {}),
            upstreamHeaders: { ...input.upstreamHeaders },
            upstreamSession: {},
            ...(input.localTools === undefined ? {} : { localTools: input.localTools }),
          });
          return { grantId, bearerToken };
        },
      );

      const findGrantByToken = (token: string): BotRelayGrant | null => {
        const candidateHash = sha256(token);
        for (const grant of grants.values()) {
          if (
            grant.tokenHash.length === candidateHash.length &&
            NodeCrypto.timingSafeEqual(grant.tokenHash, candidateHash)
          ) {
            return grant;
          }
        }
        return null;
      };

      const resolveHttpTarget: BotToolRelayShape["resolveHttpTarget"] = Effect.fn(
        "BotToolRelay.resolveHttpTarget",
      )(function* (token) {
        const grant = findGrantByToken(token);
        if (!grant) return null;
        const { bots } = yield* botService.list.pipe(Effect.orElseSucceed(() => ({ bots: [] })));
        const bot = bots.find((b) => b.id === grant.botId);
        if (!bot || bot.paused) return null;
        return grant;
      });

      return {
        issueGrant,
        revokeGrant: (grantId) =>
          Effect.sync(() => {
            grants.delete(grantId);
          }),
        resolveHttpTarget,
      } satisfies BotToolRelayShape;
    }),
  );
}
