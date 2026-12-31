/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { EIssueFilterType, ISSUE_DISPLAY_FILTERS_BY_PAGE } from "@plane/constants";
import type { TIssue } from "@plane/types";
import { EIssueLayoutTypes } from "@plane/types";
import { handleIssueQueryParamsByLayout } from "@plane/utils";
import { IssueService } from "@/services/issue";
import { WorkspaceIssuesFilter } from "@/store/issue/workspace/filter.store";
import { WorkspaceIssues } from "@/store/issue/workspace/issue.store";

// The real module builds the whole RootStore on import; this test only needs the workspace store.
vi.mock("@/lib/store-context", () => ({ store: { issue: { issues: { issuesMap: {} } } } }));

const updateIssueDates = vi.spyOn(IssueService.prototype, "updateIssueDates");

const dated = (id: string, projectId: string | null) =>
  ({ id, project_id: projectId, start_date: "2026-01-01", target_date: "2026-01-05" }) as TIssue;
const move = (id: string) => ({ id, start_date: "2026-02-01", target_date: "2026-02-03" });

const seed = () => {
  const map: Record<string, TIssue> = {};
  for (const issue of [dated("a", "p1"), dated("b", "p1"), dated("c", "p2"), dated("n", null)]) map[issue.id] = issue;
  const rootIssueStore = {
    issues: {
      issuesMap: map,
      getIssueById: (id: string) => map[id],
      updateIssue: (id: string, data: Partial<TIssue>) => {
        if (map[id]) map[id] = { ...map[id], ...data };
      },
    },
  };
  const filterStore = { issueFilters: { displayFilters: { layout: "gantt_chart" } } };
  return { store: new WorkspaceIssues(rootIssueStore as never, filterStore as never), map };
};

describe("my_issues timeline options", () => {
  it("offers the timeline display options", () => {
    const options = ISSUE_DISPLAY_FILTERS_BY_PAGE.my_issues.layoutOptions.gantt_chart;
    expect(options?.display_filters.order_by).toEqual([
      "-created_at",
      "-updated_at",
      "start_date",
      "target_date",
      "-priority",
    ]);
    expect(options?.extra_options).toEqual({ access: true, values: ["sub_issue"] });
  });

  // WorkspaceIssuesFilter always uses the spreadsheet's params, so the two layouts must match.
  it("uses the same query params as the spreadsheet, with no group_by", () => {
    expect(ISSUE_DISPLAY_FILTERS_BY_PAGE.my_issues.layoutOptions).toHaveProperty("gantt_chart");
    const params = handleIssueQueryParamsByLayout(EIssueLayoutTypes.GANTT, "my_issues");
    const spreadsheetParams = handleIssueQueryParamsByLayout(EIssueLayoutTypes.SPREADSHEET, "my_issues");
    expect(new Set(params)).toEqual(new Set(spreadsheetParams));
    expect(params).not.toContain("group_by");
  });
});

describe("WorkspaceIssuesFilter layout on a default view", () => {
  it("keeps the Timeline layout for the next visit", async () => {
    window.localStorage.clear();
    const root = { workspaceIssues: { fetchIssuesWithExistingPagination: vi.fn() } };
    const filterStore = new WorkspaceIssuesFilter(root as never);
    await filterStore.fetchFilters("acme", "all-issues");
    await filterStore.updateFilters(
      "acme",
      undefined,
      EIssueFilterType.DISPLAY_FILTERS,
      { layout: EIssueLayoutTypes.GANTT },
      "all-issues"
    );
    expect(window.localStorage.getItem("issue_local_filters")).toContain("gantt_chart");

    const nextVisit = new WorkspaceIssuesFilter(root as never);
    await nextVisit.fetchFilters("acme", "all-issues");
    expect(nextVisit.getIssueFilters("all-issues")?.displayFilters?.layout).toBe("gantt_chart");
  });
});

describe("WorkspaceIssues.updateIssueDates without a projectId", () => {
  beforeEach(() => {
    updateIssueDates.mockReset();
    updateIssueDates.mockResolvedValue(undefined);
  });

  it("sends one request per project and skips items with no known project", async () => {
    const { store } = seed();
    await store.updateIssueDates("acme", [move("a"), move("c"), move("b"), move("n"), move("missing")]);
    expect(updateIssueDates).toHaveBeenCalledTimes(2);
    expect(updateIssueDates).toHaveBeenCalledWith("acme", "p1", [move("a"), move("b")]);
    expect(updateIssueDates).toHaveBeenCalledWith("acme", "p2", [move("c")]);
  });

  it("rolls back only the failed project's items and rejects", async () => {
    const { store, map } = seed();
    updateIssueDates.mockImplementation(async (_ws, projectId) => {
      if (projectId === "p2") throw new Error("boom");
    });
    await expect(store.updateIssueDates("acme", [move("a"), move("c")])).rejects.toThrow("boom");
    expect(map.a).toMatchObject({ start_date: "2026-02-01", target_date: "2026-02-03" });
    expect(map.c).toMatchObject({ start_date: "2026-01-01", target_date: "2026-01-05" });
  });
});
