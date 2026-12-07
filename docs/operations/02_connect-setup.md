# MX Connect setup

Deployment and client configuration for T3 Connect. See [T3 Connect](../internals/06_t3-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#deployment) for relay provisioning.

## 自建 MX Connect

`relay.dailynotes.cn` 负责设备登记和隧道分配。`app.dailynotes.cn` 提供浏览器入口和 CLI 登录页。Agent 仍在被连接的电脑上执行。

1. 在 Cloudflare 添加 `dailynotes.cn`，从阿里云导入并核对网站、邮箱和验证记录。核对后在注册商更新 NS，等 Cloudflare 显示域名已激活。Relay API 和设备隧道可以共用这个 DNS 区域。
2. 创建专用的 Neon 或 Supabase Postgres 数据库，以及自己的 Clerk 应用。按下文配置 JWT、桌面回调和公共 OAuth 应用，并启用 Clerk Restricted 或邮箱白名单。无头 CLI 还需要 Clerk 开通 Device authorization grant。
3. 复制 `infra/relay/.env.example` 到同目录的 `.env`。填写 `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`、`DATABASE_URL`、`CLERK_PUBLISHABLE_KEY` 和 `CLERK_SECRET_KEY`。数据库使用直连 URL。Cloudflare 凭据需要能管理 Workers、部署状态、Tunnel、Hyperdrive 和该区域的 DNS。
4. 从仓库根目录迁移并部署 Relay。自建模式使用自备 Postgres 和 Cloudflare Workers 日志，默认关闭推送和注销邮件。配置 `RELAY_LOCAL_STATE=true` 后，Alchemy 将部署状态保存在 `infra/relay/.alchemy/state`。后续部署需保留这个目录。

   ```powershell
   vp run --filter mxcode-relay db:migrate
   vp run --filter mxcode-relay deploy --stage prod --yes
   Invoke-RestMethod https://relay.dailynotes.cn/health
   ```

5. 复制根目录 `.env.example` 到 `.env`，填写 Clerk 公开配置。执行 `vp run --filter @t3tools/web build`，将 `apps/web/dist` 上传到 Cloudflare Pages，绑定 `app.dailynotes.cn`。保留 Pages 默认的 SPA 回退，让 `/connect` 和 `/threads/...` 能直接打开。构建目录根层应包含 `index.html`，避免放入顶层 `404.html`。
6. 将下文五项公开配置同步到 Windows 发版工作流使用的 GitHub Actions Variables。先用测试构建开启 MX Connect 并绑定一台主机，再从另一个网络打开 Web 端连接，并验证 CLI 登录。原有 T3 Connect 设备需要在新的账号下重新绑定。

Cloudflare Token、数据库连接串和 Clerk Secret Key 只写入 Relay 本地 `.env` 或部署环境的 Secret。

## Public application configuration

MX Connect is disabled in a fresh clone. Copy `.env.example` to `.env` and fill in the public identifiers, or set them in `.env` / `.env.local` (process env > `.env.local` > `.env`):

```dotenv
MXCODE_CLERK_PUBLISHABLE_KEY=<publishable key>
MXCODE_CLERK_JWT_TEMPLATE=<JWT template name>
MXCODE_CLERK_CLI_OAUTH_CLIENT_ID=<public OAuth application client ID>
MXCODE_RELAY_URL=https://relay.dailynotes.cn
MXCODE_HOSTED_APP_URL=https://app.dailynotes.cn
```

`CLERK_SECRET_KEY` belongs only in relay secrets, never in client config. Client and bundled-server builds embed these values at build time; EAS preview/production environments need the publishable key, JWT template, and relay URL.

## Clerk setup

### CLI OAuth application

Create a public OAuth application in Clerk (authorization code + PKCE):

1. Redirect URI: `http://127.0.0.1:34338/callback`
2. Scopes: `openid`, `profile`, `email`, `offline_access`
3. Enable **Device authorization grant** (required for headless/SSH login; Clerk enables it per account on request).
4. Set `MXCODE_CLERK_CLI_OAUTH_CLIENT_ID` to its public client ID.

### JWT template

Create a Clerk JWT template named `t3-relay` with `{ "aud": "mx-code-relay" }`. Set `MXCODE_CLERK_JWT_TEMPLATE=t3-relay` on clients and `CLERK_JWT_AUDIENCE=mx-code-relay` on the relay.

### Desktop OAuth redirects

Enable Clerk's Native API, add `mxcode-dev://app/` and `mxcode://app/` to the SSO redirect allowlist, and add `mxcode-dev://app` and `mxcode://app` to `allowed_origins` via `PATCH https://api.clerk.com/v1/instance` (preserving existing entries).

### Android native sign-in redirects

In Clerk **Native applications > Allowlist for mobile SSO redirect**, allow each variant's callback:

| Variant     | Callback                                      |
| ----------- | --------------------------------------------- |
| Development | `clerk://com.t3tools.mxcode.dev.callback`     |
| Preview     | `clerk://com.t3tools.mxcode.preview.callback` |
| Production  | `clerk://com.t3tools.mxcode.callback`         |

### Restricting sign-ups

Use Clerk's allowlist or Restricted mode for new sign-ups (an enabled empty allowlist blocks all sign-ups). Ban the account in Clerk to revoke existing sessions.

### Account deletion webhook

Under Clerk **Webhooks**, add an endpoint at `https://<relay domain>/v1/webhooks/clerk` subscribed to `user.deleted`, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET` on the relay. Deleting a user in Clerk then records the deletion, and the relay's five-minute cron tears down their managed tunnels and deletes their relay rows, retrying until a pass succeeds after the user's relay tokens have expired. Each deletion is a row in `relay_account_deletions`: pending while `completed_at` is null (`attempts` climbing means it keeps failing), then kept as the record of which account was deleted and when. Before restoring the relay database from a backup, export `relay_account_deletions`: the backup may predate some requests. After the restore, insert the exported rows that are missing, then set `completed_at` back to null on every row so the restored data is deleted again. Without the secret the route answers 404.

Each deletion whose `user.deleted` event carries the user's primary email address gets a notice once it completes, saying the account's data will be gone within 30 days. The address is kept in `notify_email` only until then. The relay sends through Cloudflare Email Sending from `noreply@mail.<RELAY_API_ZONE_NAME>`. The `prod` stage creates that sending subdomain, and every other stage sends from it, so those stages can send only after `prod` has deployed it. A notice that keeps failing is retried on each sweep and given up after a day; `notify_email` is cleared either way.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`com.t3tools.mxcode.{dev,preview}` / `com.t3tools.mxcode`) in Firebase and download `google-services.json`.
2. Pass `MXCODE_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Desktop passkeys

For a signed macOS build (`com.t3tools.mxcode`):

1. Create an explicit macOS App ID with **Associated Domains** and a matching distribution provisioning profile.
2. In Clerk Native API settings, add an iOS app with the same Apple Team ID and bundle ID, and verify `https://<frontend-api>/.well-known/apple-app-site-association` includes `<TEAM_ID>.com.t3tools.mxcode`.
3. Configure signing per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). Local signed builds use `MXCODE_APPLE_TEAM_ID`, `MXCODE_MACOS_PROVISIONING_PROFILE`, and optionally `MXCODE_CLERK_PASSKEY_RP_DOMAINS`. Bump the build version after changing Associated Domains so macOS refreshes cached Shared Web Credentials.

Unsigned `dev:desktop` cannot exercise passkeys. For renderer HMR with passkeys, launch an installed signed build against `vp run dev:web`:

```sh
VITE_DEV_SERVER_URL=http://127.0.0.1:5733 MXCODE_PORT=13773 \
  "/Applications/MX Code (Alpha).app/Contents/MacOS/MX Code (Alpha)"
```
