import type {
  GitRunStackedActionInput,
  GitStackedAction,
  VcsStatusResult,
} from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export type GitActionIconName = "commit" | "push";

export type GitDialogAction = "commit" | "push";

export interface GitActionMenuItem {
  id: "commit" | "push";
  label: string;
  disabled: boolean;
  icon: GitActionIconName;
  kind: "open_dialog";
  dialogAction?: GitDialogAction;
}

export interface GitQuickAction {
  label: string;
  disabled: boolean;
  kind: "run_action" | "run_pull" | "show_hint";
  action?: GitStackedAction;
  hint?: string;
}

export interface DefaultBranchActionDialogCopy {
  title: string;
  description: string;
  continueLabel: string;
}

export type DefaultBranchConfirmableAction = "push" | "commit_push";

export type GitActionRequestInput = Pick<
  GitRunStackedActionInput,
  "action" | "commitMessage" | "featureBranch" | "filePaths"
>;

export function buildMenuItems(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  hasPrimaryRemote = true,
  resolve: MFunctionType = mFallback,
): GitActionMenuItem[] {
  if (!gitStatus) return [];

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const isBehind = gitStatus.behindCount > 0;
  const canPushWithoutUpstream = hasPrimaryRemote && !gitStatus.hasUpstream;
  const canCommit = !isBusy && hasChanges;
  const canPush =
    !isBusy &&
    hasBranch &&
    !isBehind &&
    gitStatus.aheadCount > 0 &&
    (gitStatus.hasUpstream || canPushWithoutUpstream);
  const commitItem: GitActionMenuItem = {
    id: "commit",
    label: resolve(msg("Commit", { $context: "verb, git action" })),
    disabled: !canCommit,
    icon: "commit",
    kind: "open_dialog",
    dialogAction: "commit",
  };

  if (!hasPrimaryRemote) {
    return [commitItem];
  }

  const pushItem: GitActionMenuItem = {
    id: "push",
    label: resolve(msg("Push", { $context: "verb, git action" })),
    disabled: !canPush,
    icon: "push",
    kind: "open_dialog",
    dialogAction: "push",
  };

  return [commitItem, pushItem];
}

export function getMenuActionDisabledReason(
  {
    item,
    gitStatus,
    isBusy,
    hasPrimaryRemote,
  }: {
    item: GitActionMenuItem;
    gitStatus: VcsStatusResult | null;
    isBusy: boolean;
    hasPrimaryRemote: boolean;
  },
  resolve: MFunctionType = mFallback,
): string | null {
  if (!item.disabled) return null;
  if (isBusy) return resolve(msg("Git action in progress."));
  if (!gitStatus) return resolve(msg("Git status is unavailable."));

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const isAhead = gitStatus.aheadCount > 0;
  const isBehind = gitStatus.behindCount > 0;

  if (item.id === "commit") {
    if (!hasChanges) {
      return resolve(msg("Worktree is clean. Make changes before committing."));
    }
    return resolve(msg("Commit is currently unavailable."));
  }

  if (!hasBranch) {
    return resolve(msg("Detached HEAD: check out a branch before pushing."));
  }
  if (isBehind) {
    return resolve(msg("Branch is behind upstream. Pull/rebase before pushing."));
  }
  if (!gitStatus.hasUpstream && !hasPrimaryRemote) {
    return resolve(msg('Add an "origin" remote before pushing.'));
  }
  if (!isAhead) {
    return resolve(msg("No local commits to push."));
  }
  return resolve(msg("Push is currently unavailable."));
}

export function resolveQuickAction(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  _isDefaultRef = false,
  hasPrimaryRemote = true,
  resolve: MFunctionType = mFallback,
): GitQuickAction {
  if (isBusy) {
    return {
      label: resolve(msg("Commit", { $context: "verb, git action" })),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Git action in progress.")),
    };
  }

  if (!gitStatus) {
    return {
      label: resolve(msg("Commit", { $context: "verb, git action" })),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Git status is unavailable.")),
    };
  }

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const isAhead = gitStatus.aheadCount > 0;
  const isBehind = gitStatus.behindCount > 0;
  const isDiverged = isAhead && isBehind;

  if (!hasBranch) {
    return {
      label: resolve(msg("Commit", { $context: "verb, git action" })),
      disabled: !hasChanges,
      kind: hasChanges ? "run_action" : "show_hint",
      ...(hasChanges
        ? { action: "commit" }
        : { hint: resolve(msg("Detached HEAD: check out a branch before pushing.")) }),
    };
  }

  if (hasChanges) {
    if (isBehind || (!gitStatus.hasUpstream && !hasPrimaryRemote)) {
      return {
        label: resolve(msg("Commit", { $context: "verb, git action" })),
        disabled: false,
        kind: "run_action",
        action: "commit",
      };
    }
    return {
      label: resolve(msg("Commit & push")),
      disabled: false,
      kind: "run_action",
      action: "commit_push",
    };
  }

  if (!gitStatus.hasUpstream && !hasPrimaryRemote) {
    return {
      label: resolve(msg("Push", { $context: "verb, git action" })),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg('Add an "origin" remote before pushing.')),
    };
  }

  if (isDiverged) {
    return {
      label: resolve(msg("Sync ref")),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Branch has diverged from upstream. Rebase/merge first.")),
    };
  }

  if (isBehind) {
    return {
      label: resolve(msg("Pull")),
      disabled: false,
      kind: "run_pull",
    };
  }

  if (isAhead) {
    return {
      label: resolve(msg("Push", { $context: "verb, git action" })),
      disabled: false,
      kind: "run_action",
      action: "push",
    };
  }

  return {
    label: resolve(msg("Commit", { $context: "verb, git action" })),
    disabled: true,
    kind: "show_hint",
    hint: resolve(msg("Branch is up to date. No action needed.")),
  };
}

export function resolveDefaultBranchActionDialogCopy(
  input: {
    action: DefaultBranchConfirmableAction;
    branchName: string;
    includesCommit: boolean;
  },
  resolve: MFunctionType = mFallback,
): DefaultBranchActionDialogCopy {
  const branch = input.branchName;

  if (input.includesCommit) {
    return {
      title: resolve(msg("Commit & push to default ref?")),
      description: resolve(
        msg(
          'This action will commit and push changes on "{branch}". You can continue on this ref or create a feature ref and run the same action there.',
          { branch },
        ),
      ),
      continueLabel: resolve(msg("Commit & push to {branch}", { branch })),
    };
  }
  return {
    title: resolve(msg("Push to default ref?")),
    description: resolve(
      msg(
        'This action will push local commits on "{branch}". You can continue on this ref or create a feature ref and run the same action there.',
        { branch },
      ),
    ),
    continueLabel: resolve(msg("Push to {branch}", { branch })),
  };
}

export function requiresDefaultBranchConfirmation(
  action: GitStackedAction,
  isDefaultBranch: boolean,
): boolean {
  return isDefaultBranch && (action === "push" || action === "commit_push");
}
