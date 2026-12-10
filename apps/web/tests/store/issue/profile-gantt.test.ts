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
import { UserService } from "@/services/user.service";
import { ProfileIssues } from "@/store/issue/profile/issue.store";

// The real module builds the whole RootStore on import; this test only needs the profile store.
vi.mock("@/lib/store-context", () => ({ store: { issue: { issues: { issuesMap: {} } } } }));

const getUserProfileIssues = vi.spyOn(UserService.prototype, "getUserProfileIssues");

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
