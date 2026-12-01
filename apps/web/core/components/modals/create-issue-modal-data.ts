/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssue } from "@plane/types";
import { getProfileCreateModalData } from "@/components/profile/work-item-create-helpers";

/**
 * Initial data for the global "create work item" modal, from the current route:
 * the open cycle or module, or the profile owner as assignee on a "Your work" Assigned tab.
 */
export const getCreateIssueModalData = (params: {
  cycleId?: string;
  moduleId?: string;
  userId?: string;
  profileViewId?: string;
}): Partial<TIssue> | undefined => {
  const { cycleId, moduleId, userId, profileViewId } = params;
  if (cycleId) return { cycle_id: cycleId };
  if (moduleId) return { module_ids: [moduleId] };
  return getProfileCreateModalData({ userId, profileViewId });
};
