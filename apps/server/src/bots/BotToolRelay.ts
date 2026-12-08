// @effect-diagnostics nodeBuiltinImport:off - uses Node crypto createHash/timingSafeEqual for bearer token verification.
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "node:crypto";

import type { BotApprovalId, BotId, BotMcpToolPolicy } from "@t3tools/contracts";

import { BotService } from "./BotService.ts";
import type { BotLocalTools } from "./BotCollaborationTools.ts";
import type { ForwardBotMcpRequest } from "./BotStdioMcp.ts";

const DEFAULT_WRITE_TOOL_PATTERNS = [
  /_update$/i,
  /_create$/i,
  /_delete$/i,
  /_remove$/i,
  /_add_users$/i,
  /_rename$/i,
  /^write_/i,
  /^send_/i,
];

export interface BotRelayGrant {
  readonly grantId: string;
  readonly botId: BotId;
  readonly serverName: string;
  readonly tokenHash: Buffer;
  readonly upstreamUrl?: string | undefined;
  readonly upstreamHeaders: Readonly<Record<string, string>>;
  readonly localTools?: BotLocalTools;
  readonly forward?: ForwardBotMcpRequest;
  readonly readOnlyTools: Set<string>;
  readonly annotatedWriteTools: Set<string>;
  readonly upstreamSession: { id?: string; protocol?: string };
  readonly dispatchId?: string;
  readonly actor?: { readonly role: "owner" | "member"; readonly name: string };
}

export interface BotToolCallContext {
  readonly token: string;
  readonly originHeader?: string;
  readonly toolName: string;
  readonly argumentsPreview: string;
  readonly actorRole: "owner" | "member";
  readonly actorName: string;
  readonly approvalId?: BotApprovalId;
}

export type BotToolCallDecision =
  | { readonly allowed: true; readonly injectedHeaders: Readonly<Record<string, string>> }
  | {
      readonly allowed: false;
      readonly status: 403 | 409;
      readonly reason: string;
      readonly approvalId?: BotApprovalId;
    };

function sha256(value: string): Buffer {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest();
}

export function isWriteToolName(toolName: string): boolean {
  return DEFAULT_WRITE_TOOL_PATTERNS.some((pattern) => pattern.test(toolName));
}

export interface BotRelayHttpTarget {
  readonly grant: BotRelayGrant;
  readonly policy: BotMcpToolPolicy;
}

export interface BotToolRelayShape {
  readonly issueGrant: (input: {
    readonly botId: BotId;
    readonly serverName: string;
    readonly upstreamUrl?: string;
    readonly upstreamHeaders: Readonly<Record<string, string>>;
    readonly localTools?: BotLocalTools;
    readonly forward?: ForwardBotMcpRequest;
    readonly dispatchId?: string;
    readonly actor?: BotRelayGrant["actor"];
  }) => Effect.Effect<{ readonly grantId: string; readonly bearerToken: string }>;
  readonly localTools: (token: string) => Effect.Effect<BotLocalTools | undefined>;
  readonly revokeGrant: (grantId: string) => Effect.Effect<void>;
  readonly revokeBotGrants: (botId: BotId) => Effect.Effect<void>;
  readonly resolveHttpTarget: (token: string) => Effect.Effect<BotRelayHttpTarget | null>;
  readonly authorizeToolCall: (input: BotToolCallContext) => Effect.Effect<BotToolCallDecision>;
}

/**
 * Local zero-token-exposure proxy & write-approval gate for Bot MCP/HTTP tools.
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
            readOnlyTools: new Set(),
            annotatedWriteTools: new Set(),
            upstreamSession: {},
            ...(input.forward === undefined ? {} : { forward: input.forward }),
            ...(input.localTools === undefined ? {} : { localTools: input.localTools }),
            ...(input.dispatchId === undefined ? {} : { dispatchId: input.dispatchId }),
            ...(input.actor === undefined ? {} : { actor: input.actor }),
          });
          return { grantId, bearerToken };
        },
      );

      const revokeBotGrants: BotToolRelayShape["revokeBotGrants"] = (botId) =>
        Effect.sync(() => {
          for (const [key, grant] of grants.entries()) {
            if (grant.botId === botId) {
              grants.delete(key);
            }
          }
        });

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
        const policy = bot.mcpPolicies.find((p) => p.serverName === grant.serverName);
        if (!policy) return null;
        return { grant, policy };
      });

      const authorizeToolCall: BotToolRelayShape["authorizeToolCall"] = Effect.fn(
        "BotToolRelay.authorizeToolCall",
      )(function* (input) {
        if (input.originHeader !== undefined && input.originHeader.length > 0) {
          return {
            allowed: false,
            status: 403,
            reason: "Origin header forbidden on loopback BotToolRelay.",
          };
        }

        const grant = findGrantByToken(input.token);
        if (!grant) {
          return { allowed: false, status: 403, reason: "Invalid or revoked BotToolRelay token." };
        }

        const { bots } = yield* botService.list.pipe(Effect.orElseSucceed(() => ({ bots: [] })));
        const bot = bots.find((b) => b.id === grant.botId);
        if (!bot) {
          return { allowed: false, status: 403, reason: "Owning bot no longer exists." };
        }
        if (bot.paused) {
          return { allowed: false, status: 403, reason: "Bot is paused." };
        }

        const policy: BotMcpToolPolicy | undefined = bot.mcpPolicies.find(
          (p) => p.serverName === grant.serverName,
        );
        if (!policy) {
          return {
            allowed: false,
            status: 403,
            reason: `MCP server "${grant.serverName}" is not permitted for this bot.`,
          };
        }

        const writeTool =
          isWriteToolName(input.toolName) || grant.annotatedWriteTools.has(input.toolName);
        const actorRole = grant.actor?.role ?? input.actorRole;
        const actorName = grant.actor?.name ?? input.actorName;
        if (policy.readOnlyOnly && writeTool) {
          return {
            allowed: false,
            status: 403,
            reason: `Tool "${input.toolName}" blocked: server is configured read-only.`,
          };
        }

        // Non-owner triggers on read_only bots cannot execute write tools directly.
        const needsApproval =
          policy.requireApprovalTools.includes(input.toolName) ||
          (writeTool &&
            (grant.dispatchId !== undefined ||
              bot.permissionMode === "owner_only" ||
              (bot.permissionMode === "read_only" && actorRole !== "owner")));

        if (needsApproval) {
          if (input.approvalId) {
            const approved = bot.approvals.find(
              (a) =>
                a.id === input.approvalId &&
                a.toolName === input.toolName &&
                a.status === "approved",
            );
            if (approved) {
              return { allowed: true, injectedHeaders: grant.upstreamHeaders };
            }
            return {
              allowed: false,
              status: 403,
              reason: "Approval ID is missing, mismatched, or not approved.",
            };
          }

          const created = yield* botService
            .requestApproval({
              botId: bot.id,
              title: `高危写操作审批：${input.toolName}`,
              summary: `发起人 ${actorName} 请求调用 ${grant.serverName}.${input.toolName}`,
              toolName: input.toolName,
              argumentsPreview: input.argumentsPreview,
              requestedBy: actorName,
              ...(grant.dispatchId === undefined ? {} : { dispatchId: grant.dispatchId }),
            })
            .pipe(Effect.option);

          return {
            allowed: false,
            status: 409,
            reason: `Tool "${input.toolName}" requires owner approval in Needs You.`,
            ...(created._tag === "Some" ? { approvalId: created.value.id } : {}),
          };
        }

        return { allowed: true, injectedHeaders: grant.upstreamHeaders };
      });

      return {
        issueGrant,
        localTools: (token) => Effect.sync(() => findGrantByToken(token)?.localTools),
        revokeGrant: (grantId) =>
          Effect.sync(() => {
            grants.delete(grantId);
          }),
        revokeBotGrants,
        resolveHttpTarget,
        authorizeToolCall,
      } satisfies BotToolRelayShape;
    }),
  );
}
