const SCP_SSH_REMOTE_PATTERN = /^[^-@/\\:\s][^/\\:\s]*@[^@:/]+:/;
// Git reads `host:path` as SSH too, leaving the user to ssh config. A single letter is a Windows
// drive and `::` names a remote helper.
const USERLESS_SCP_SSH_REMOTE_PATTERN =
  /^([^@:/\\\s]{2,}):(?!:)\/?(?:[^/\s]| )+(?:\/+(?:[^/\s]| )+)*\/*$/u;

/** Null unless the remote is `host:path`, with no user. */
export function userlessScpRemoteHost(remoteUrl: string): string | null {
  return USERLESS_SCP_SSH_REMOTE_PATTERN.exec(remoteUrl.trim())?.[1] ?? null;
}

export interface GitRemoteHost {
  readonly remoteUrl: string;
  readonly host: string;
  readonly hostname: string;
}

function hasBracketedHost(text: string): boolean {
  const atBracket = text.indexOf("@[");
  const hostStart = atBracket >= 0 ? atBracket + 1 : 0;
  return text.startsWith("[", hostStart) && text.includes("]", hostStart + 1);
}

function scpRemoteHost(remote: string): string | null {
  const colon = remote.indexOf(":");
  if (colon < 0 || remote.includes("://")) return null;
  const slash = remote.indexOf("/");
  if (slash >= 0 && slash < colon) return null;
  const userHost = remote.slice(0, colon);
  if (hasBracketedHost(remote) || hasBracketedHost(userHost)) return null;
  if (userHost.startsWith("-") || remote.startsWith("-", colon + 1)) return null;
  const at = userHost.lastIndexOf("@");
  const host = at > 0 ? userHost.slice(at + 1) : "";
  return host.trim().length > 0 ? host : null;
}

/** Null when the remote names no host, such as a local path. */
export function parseGitRemoteHost(remoteUrl: string): GitRemoteHost | null {
  const trimmed = remoteUrl.trim();
  if (trimmed.length === 0) return null;
  let host: string;
  const scpHost = scpRemoteHost(trimmed) ?? userlessScpRemoteHost(trimmed);
  if (scpHost) {
    host = scpHost.toLowerCase();
  } else {
    try {
      const url = new URL(trimmed);
      host = (url.protocol === "ssh:" ? url.hostname : url.host).toLowerCase();
    } catch {
      return null;
    }
  }
  if (host.length === 0) return null;
  let hostname: string;
  try {
    hostname = new URL(`https://${host}`).hostname.toLowerCase();
  } catch {
    hostname = host.replace(/:\d+$/u, "").toLowerCase();
  }
  return { remoteUrl: trimmed, host, hostname };
}

export function repositoryPathFromRemoteUrl(url: string | null): string | null {
  const remote = url?.trim() ?? "";
  const trimmed = /^(?:ssh|https?|git):\/\//iu.test(remote) ? remote.split(/[?#]/u, 1)[0]! : remote;
  if (trimmed.length === 0) {
    return null;
  }

  const match =
    /^(?:[^@/:\s]+@[^:/\s]+:\/?|[^@:/\\\s]{2,}:(?!:)\/?|(?:ssh|https?|git):\/\/[^/]+\/)((?:[^/\s]+\/)+[^/\s]+?)(?:\.git)?\/?$/iu.exec(
      trimmed,
    );
  const path = match?.[1]?.trim() ?? "";
  return path.length > 0 ? path : null;
}

export function isSshRemoteUrl(remoteUrl: string): boolean {
  const trimmed = remoteUrl.trim();
  return (
    SCP_SSH_REMOTE_PATTERN.test(trimmed) ||
    trimmed.toLowerCase().startsWith("ssh://") ||
    userlessScpRemoteHost(trimmed) !== null
  );
}
