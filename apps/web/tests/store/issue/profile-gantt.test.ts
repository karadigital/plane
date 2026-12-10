/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_ISSUES } from "@plane/constants";
import type { TIssue, TIssuesResponse } from "@plane/types";
import { EIssueLayoutTypes } from "@plane/types";
import { handleIssueQueryParamsByLayout } from "@plane/utils";
import { IssueService } from "@/services/issue";
import { UserService } from "@/services/user.service";
import { ProfileIssues } from "@/store/issue/profile/issue.store";

// The real module builds the whole RootStore on import; this test only needs the profile store.
vi.mock("@/lib/store-context", () => ({ store: { issue: { issues: { issuesMap: {} } } } }));

const getUserProfileIssues = vi.spyOn(UserService.prototype, "getUserProfileIssues");
const updateIssueDates = vi.spyOn(IssueService.prototype, "updateIssueDates");

const flatPage = (ids: string[]) =>
  ({
    results: ids.map((id) => ({ id, project_id: "p1" }) as TIssue),
    total_count: ids.length,
    next_cursor: "",
    prev_cursor: "",
    next_page_results: false,
    prev_page_results: false,
  }) as unknown as TIssuesResponse;

const makeStore = () => {
  const issuesMap: Record<string, TIssue> = {};
  const rootIssueStore = {
    userId: "owner",
    issues: {
      issuesMap,
      addIssue: (list: TIssue[]) => list.forEach((issue) => (issuesMap[issue.id] = issue)),
      getIssueById: (id: string) => issuesMap[id],
      getIssuesByIds: (ids: string[]) => ids.map((id) => issuesMap[id]),
      updateIssue: (id: string, data: Partial<TIssue>) => {
        if (issuesMap[id]) issuesMap[id] = { ...issuesMap[id], ...data };
      },
    },
    issueDetail: { relation: { extractRelationsFromIssues: () => undefined } },
  };
  const filterStore = {
    issueFilters: { displayFilters: { layout: "gantt_chart", group_by: "priority" } },
    getFilterParams: () => ({}),
  };
  return new ProfileIssues(rootIssueStore as never, filterStore as never);
};

describe("profile_issues timeline query params", () => {
  it("returns params without group_by for the timeline layout and does not throw", () => {
    const params = handleIssueQueryParamsByLayout(EIssueLayoutTypes.GANTT, "profile_issues");
    expect(params).toContain("order_by");
    expect(params).not.toContain("group_by");
  });

  it("still includes group_by for the list layout", () => {
    expect(handleIssueQueryParamsByLayout(EIssueLayoutTypes.LIST, "profile_issues")).toContain("group_by");
  });
});

describe("ProfileIssues.fetchIssues on the timeline layout", () => {
  beforeEach(() => getUserProfileIssues.mockReset());

  it("keeps a flat page under ALL_ISSUES", async () => {
    const store = makeStore();
    getUserProfileIssues.mockResolvedValue(flatPage(["i1", "i2"]));
    await store.fetchIssues("acme", "owner", "init-loader", { canGroup: false, perPageCount: 100 }, "assigned");
    expect(store.groupedIssueIds?.[ALL_ISSUES]).toEqual(["i1", "i2"]);
  });
});

const dated = (id: string, projectId: string) =>
  ({ id, project_id: projectId, start_date: "2026-01-01", target_date: "2026-01-05" }) as TIssue;
const seed = () => {
  const store = makeStore();
  const map = store.rootIssueStore.issues.issuesMap;
  for (const issue of [dated("a", "p1"), dated("b", "p1"), dated("c", "p2")]) map[issue.id] = issue;
  return { store, map };
};
const move = (id: string) => ({ id, start_date: "2026-02-01", target_date: "2026-02-03" });

describe("ProfileIssues.updateIssueDates", () => {
  beforeEach(() => {
    updateIssueDates.mockReset();
    updateIssueDates.mockResolvedValue(undefined);
  });

  it("sends one request per project with that project's items", async () => {
    const { store } = seed();
    await store.updateIssueDates("acme", [move("a"), move("c"), move("b")]);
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

  it("uses the given projectId for all updates", async () => {
    const { store } = seed();
    await store.updateIssueDates("acme", [move("a"), move("c")], "p9");
    expect(updateIssueDates).toHaveBeenCalledTimes(1);
    expect(updateIssueDates).toHaveBeenCalledWith("acme", "p9", [move("a"), move("c")]);
  });

  it("skips items that are not in the store", async () => {
    const { store } = seed();
    await store.updateIssueDates("acme", [move("ghost"), move("a")]);
    expect(updateIssueDates).toHaveBeenCalledTimes(1);
    expect(updateIssueDates).toHaveBeenCalledWith("acme", "p1", [move("a")]);
  });

  it("skips items whose project_id is null", async () => {
    const { store, map } = seed();
    map.n = { ...dated("n", "p1"), project_id: null } as unknown as TIssue;
    await store.updateIssueDates("acme", [move("n"), move("a")]);
    expect(updateIssueDates).toHaveBeenCalledTimes(1);
    expect(updateIssueDates).toHaveBeenCalledWith("acme", "p1", [move("a")]);
  });

  it("does nothing for empty updates", async () => {
    const { store } = seed();
    await expect(store.updateIssueDates("acme", [])).resolves.toBeUndefined();
    expect(updateIssueDates).not.toHaveBeenCalled();
  });
});
