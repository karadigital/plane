/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export const BRANCH_PREFIX = "feature/";
export const BRANCH_SLUG_MAX_LENGTH = 50;

const trimHyphens = (value: string) => value.replace(/^-+|-+$/g, "");

/**
 * Turns a work item title into a branch-safe slug: accents removed, lowercase, every run of other characters
 * replaced with one "-", and cut to at most 50 characters at a word boundary.
 */
export const slugifyBranchTitle = (title: string): string => {
  const slug = trimHyphens(
    title
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
  );
  if (slug.length <= BRANCH_SLUG_MAX_LENGTH) return slug;

  const head = slug.slice(0, BRANCH_SLUG_MAX_LENGTH);
  // the cut lands exactly between two words
  if (slug[BRANCH_SLUG_MAX_LENGTH] === "-") return trimHyphens(head);
  const lastHyphen = head.lastIndexOf("-");
  return trimHyphens(lastHyphen > 0 ? head.slice(0, lastHyphen) : head);
};

/** Branch name for a work item, e.g. feature/KARA-35-plane-create-new-branch. */
export const getWorkItemBranchName = (args: {
  projectIdentifier: string;
  sequenceId: number;
  name: string;
}): string => {
  const { projectIdentifier, sequenceId, name } = args;
  const slug = slugifyBranchTitle(name);
  // Identifiers set through the API may contain spaces, quotes or backticks; keep only letters and digits so the
  // name stays valid for git and the copied `git checkout -b` command is safe to paste into a shell.
  const identifier = projectIdentifier.replace(/[^\p{L}\p{N}]+/gu, "");
  const base = identifier ? `${BRANCH_PREFIX}${identifier}-${sequenceId}` : `${BRANCH_PREFIX}${sequenceId}`;
  return slug ? `${base}-${slug}` : base;
};

/** Command that creates and switches to the branch. */
export const getGitCheckoutCommand = (branchName: string): string => `git checkout -b ${branchName}`;
