/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssue } from "@plane/types";

export type TProfileViewId = "assigned" | "created" | "subscribed";

/**
 * Whether a work item belongs on a member's "Your work" tab: Assigned lists items assigned to the
 * profile owner, Created lists items they created. Subscribed and unknown tabs never take new items.
 */
export const belongsToProfileView = (
  issue: Pick<TIssue, "assignee_ids" | "created_by">,
  view: TProfileViewId | string | undefined,
  profileUserId: string | undefined
): boolean => {
  if (!profileUserId) return false;
  if (view === "assigned") return (issue.assignee_ids ?? []).includes(profileUserId);
  if (view === "created") return issue.created_by === profileUserId;
  return false;
};

/** Keeps only the assignees who are members of the chosen project. An unknown member list keeps nobody. */
export const keepProjectMembers = (assigneeIds: string[], projectMemberIds: string[] | null | undefined): string[] => {
  if (!projectMemberIds) return [];
  return assigneeIds.filter((id) => projectMemberIds.includes(id));
};

/** Pre-filled create-modal data for a "Your work" page: the profile owner as assignee on the Assigned tab. */
export const getProfileCreateModalData = (params: {
  userId?: string;
  profileViewId?: string;
}): Partial<TIssue> | undefined => {
  const { userId, profileViewId } = params;
  if (userId && profileViewId === "assigned") return { assignee_ids: [userId] };
  return undefined;
};

/**
 * Pre-filled assignees to put in the form for a project: filtered to its members when the member list
 * is known, unchanged while it is still loading (usePrefilledAssignees filters once it arrives).
 */
export const resolvePrefilledAssignees = (
  prefilledAssigneeIds: string[] | undefined,
  projectMemberIds: string[] | null | undefined
): string[] | undefined => {
  if (!prefilledAssigneeIds) return undefined;
  if (!projectMemberIds) return prefilledAssigneeIds;
  return keepProjectMembers(prefilledAssigneeIds, projectMemberIds);
};
