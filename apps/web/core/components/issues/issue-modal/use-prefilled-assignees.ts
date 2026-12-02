/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
// local imports
import { keepProjectMembers } from "@/components/profile/work-item-create-helpers";
import { useMember } from "@/hooks/store/use-member";

type TUsePrefilledAssigneesArgs = {
  workspaceSlug: string | undefined;
  projectId: string | null | undefined;
  /** Assignees the modal was opened with, e.g. the profile owner on a "Your work" Assigned tab. */
  prefilledAssigneeIds: string[] | undefined;
  setAssigneeIds: (ids: string[]) => void;
};

/**
 * Re-applies pre-filled assignees whenever the chosen project changes (the form clears assignees on a
 * project change), keeping only the people who are members of that project. The API silently drops
 * non-member assignees, so keeping them would show someone who then isn't assigned. Without a
 * pre-fill it does nothing.
 */
export const usePrefilledAssignees = (args: TUsePrefilledAssigneesArgs) => {
  const { workspaceSlug, projectId, prefilledAssigneeIds, setAssigneeIds } = args;
  const {
    project: { getProjectMemberIds, fetchProjectMembers },
  } = useMember();

  const memberIds = projectId ? getProjectMemberIds(projectId, false) : null;
  // Compare by content so a re-fetched list with the same members doesn't re-add someone removed by hand.
  const memberKey = memberIds ? memberIds.join(",") : null;
  const prefilledKey = (prefilledAssigneeIds ?? []).join(",");

  useEffect(() => {
    if (!prefilledKey || !projectId) return;
    if (!memberIds) {
      if (workspaceSlug) void fetchProjectMembers(workspaceSlug, projectId);
      return;
    }
    setAssigneeIds(keepProjectMembers(prefilledAssigneeIds ?? [], memberIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, memberKey, prefilledKey]);
};
