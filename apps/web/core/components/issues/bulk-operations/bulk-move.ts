/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { IBaseIssuesStore } from "@/store/issue/helpers/base-issues.store";
import type { TCyclePlan, TModulePlan } from "./helpers";
import { countPlannedIssues } from "./helpers";

/** The issue store actions a bulk move needs. Every project-level issue store provides them. */
export type TBulkMoveStore = Pick<
  IBaseIssuesStore,
  "addIssueToCycle" | "removeCycleFromIssue" | "addIssuesToModule" | "removeIssuesFromModule"
> & {
  fetchParentStats: (workspaceSlug: string, projectId?: string, id?: string) => void;
};

export type TBulkMoveResult = { moved: number; failed: number; error?: string };

type TApiError = { error?: string; detail?: string } | undefined;

const getErrorMessage = (reason: unknown): string | undefined => {
  const apiError = reason as TApiError;
  return apiError?.error ?? apiError?.detail ?? undefined;
};

/** Runs one request per item group and collects the ids of the groups that failed. */
const settle = async (calls: { issueIds: string[]; run: () => Promise<unknown> }[]) => {
  const results = await Promise.allSettled(calls.map((call) => call.run()));
  const failedIds = new Set<string>();
  let error: string | undefined;
  results.forEach((result, index) => {
    if (result.status === "fulfilled") return;
    calls[index].issueIds.forEach((id) => failedIds.add(id));
    error = error ?? getErrorMessage(result.reason);
  });
  return { failedIds, error };
};

const toResult = (plan: TCyclePlan | TModulePlan, failedIds: Set<string>, error?: string): TBulkMoveResult => {
  const result: TBulkMoveResult = { moved: countPlannedIssues(plan) - failedIds.size, failed: failedIds.size };
  if (error) result.error = error;
  return result;
};

/**
 * Moves the planned work items to a cycle (one request) or out of their cycles (one request per item).
 * When the user is on a cycle page the items leave, that cycle's stats are refreshed as well.
 */
export const runCycleMove = async (
  store: TBulkMoveStore,
  workspaceSlug: string,
  projectId: string,
  plan: TCyclePlan,
  currentCycleId?: string
): Promise<TBulkMoveResult> => {
  const { addTo } = plan;
  const calls = [
    ...(addTo
      ? [
          {
            issueIds: addTo.issueIds,
            run: () => store.addIssueToCycle(workspaceSlug, projectId, addTo.cycleId, addTo.issueIds, false),
          },
        ]
      : []),
    ...plan.removeIssueIds.map((issueId) => ({
      issueIds: [issueId],
      run: () => store.removeCycleFromIssue(workspaceSlug, projectId, issueId),
    })),
  ];
  const { failedIds, error } = await settle(calls);

  if (addTo && currentCycleId && currentCycleId !== addTo.cycleId)
    store.fetchParentStats(workspaceSlug, projectId, currentCycleId);

  return toResult(plan, failedIds, error);
};

/**
 * Adds the planned work items to the target module first, then removes them from the listed modules.
 * If adding fails nothing is removed, so a failed move never leaves items without either module.
 */
export const runModuleMove = async (
  store: TBulkMoveStore,
  workspaceSlug: string,
  projectId: string,
  plan: TModulePlan
): Promise<TBulkMoveResult> => {
  const { addTo } = plan;
  if (addTo) {
    try {
      await store.addIssuesToModule(workspaceSlug, projectId, addTo.moduleId, addTo.issueIds, false);
    } catch (reason) {
      const error = getErrorMessage(reason);
      const failed = countPlannedIssues(plan);
      return error ? { moved: 0, failed, error } : { moved: 0, failed };
    }
  }

  const { failedIds, error } = await settle(
    plan.removeFrom.map((entry) => ({
      issueIds: entry.issueIds,
      run: () => store.removeIssuesFromModule(workspaceSlug, projectId, entry.moduleId, entry.issueIds),
    }))
  );
  return toResult(plan, failedIds, error);
};
