/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";

/** The fields of a work item that a bulk cycle/module move needs. */
export type TBulkMoveIssue = {
  id: string;
  project_id: string | null;
  cycle_id: string | null;
  module_ids: string[] | null;
};

export type TCyclePlan = {
  addTo: { cycleId: string; issueIds: string[] } | null;
  removeIssueIds: string[];
};

export type TModulePlan = {
  addTo: { moduleId: string; issueIds: string[] } | null;
  removeFrom: { moduleId: string; issueIds: string[] }[];
};

/** Returns the one project shared by every selected work item, or null when the selection is empty or mixed. */
export const getSelectionProjectId = (issues: TBulkMoveIssue[]): string | null => {
  const projectIds = new Set(issues.map((issue) => issue.project_id));
  if (projectIds.size !== 1) return null;
  const [projectId] = projectIds;
  return projectId ?? null;
};

/**
 * Plans a cycle move. A target cycle adds every item not already in it (the backend moves it out of its old cycle);
 * null removes the cycle from every item that has one.
 */
export const planCycleMove = (issues: TBulkMoveIssue[], targetCycleId: string | null): TCyclePlan => {
  if (targetCycleId === null) {
    return { addTo: null, removeIssueIds: issues.filter((issue) => !!issue.cycle_id).map((issue) => issue.id) };
  }
  const issueIds = issues.filter((issue) => issue.cycle_id !== targetCycleId).map((issue) => issue.id);
  return { addTo: issueIds.length ? { cycleId: targetCycleId, issueIds } : null, removeIssueIds: [] };
};

/**
 * Plans a module move. A target module is added to every item that lacks it; on a module page the current module is
 * also removed, so the items move. null removes every module from every item.
 */
export const planModuleMove = (
  issues: TBulkMoveIssue[],
  targetModuleId: string | null,
  currentModuleId?: string
): TModulePlan => {
  if (targetModuleId === null) {
    const byModule = new Map<string, string[]>();
    issues.forEach((issue) => {
      (issue.module_ids ?? []).forEach((moduleId) => {
        byModule.set(moduleId, [...(byModule.get(moduleId) ?? []), issue.id]);
      });
    });
    const removeFrom = sortBy([...byModule.keys()]).map((moduleId) => ({
      moduleId,
      issueIds: byModule.get(moduleId) ?? [],
    }));
    return { addTo: null, removeFrom };
  }

  if (currentModuleId === targetModuleId) return { addTo: null, removeFrom: [] };

  const addIds = issues.filter((issue) => !(issue.module_ids ?? []).includes(targetModuleId)).map((issue) => issue.id);
  const removeIds = currentModuleId
    ? issues.filter((issue) => (issue.module_ids ?? []).includes(currentModuleId)).map((issue) => issue.id)
    : [];

  return {
    addTo: addIds.length ? { moduleId: targetModuleId, issueIds: addIds } : null,
    removeFrom: currentModuleId && removeIds.length ? [{ moduleId: currentModuleId, issueIds: removeIds }] : [],
  };
};

const plannedIssueIds = (plan: TCyclePlan | TModulePlan): Set<string> => {
  const ids = new Set<string>(plan.addTo?.issueIds ?? []);
  if ("removeIssueIds" in plan) plan.removeIssueIds.forEach((id) => ids.add(id));
  else plan.removeFrom.forEach((entry) => entry.issueIds.forEach((id) => ids.add(id)));
  return ids;
};

/** True when the plan would not send any request. */
export const isEmptyPlan = (plan: TCyclePlan | TModulePlan): boolean => plannedIssueIds(plan).size === 0;

/** Number of unique work items the plan touches. */
export const countPlannedIssues = (plan: TCyclePlan | TModulePlan): number => plannedIssueIds(plan).size;
