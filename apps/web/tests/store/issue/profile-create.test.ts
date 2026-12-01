/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TIssue } from "@plane/types";
import { IssueService } from "@/services/issue";
import { ProfileIssues } from "@/store/issue/profile/issue.store";

// The real module builds the whole RootStore on import; this test only needs the profile store.
vi.mock("@/lib/store-context", () => ({ store: { issue: { issues: { issuesMap: {} } } } }));

const createIssueMock = vi.spyOn(IssueService.prototype, "createIssue");

const created = (issue: Pick<TIssue, "id" | "assignee_ids" | "created_by">) =>
  ({ project_id: "p1", ...issue }) as TIssue;

const makeStore = (profileUserId: string) => {
  const issuesMap: Record<string, TIssue> = {};
  const rootIssueStore = {
    userId: profileUserId,
    issues: {
      issuesMap,
      addIssue: (list: TIssue[]) => list.forEach((issue) => (issuesMap[issue.id] = issue)),
      getIssueById: (id: string) => issuesMap[id],
    },
  };
  const store = new ProfileIssues(rootIssueStore as never, {} as never);
  const updateIssueList = vi.spyOn(store, "updateIssueList").mockImplementation(() => undefined);
  return { store, updateIssueList, issuesMap };
};

describe("ProfileIssues.createIssue", () => {
  beforeEach(() => createIssueMock.mockReset());

  it("adds the new item to the Assigned list when the profile user is an assignee", async () => {
    const { store, updateIssueList } = makeStore("owner");
    store.setViewId("assigned");
    createIssueMock.mockResolvedValue(created({ id: "i1", assignee_ids: ["owner"], created_by: "me" }));
    await store.createIssue("acme", "p1", { name: "x" });
    expect(updateIssueList).toHaveBeenCalledTimes(1);
  });

  it("keeps the item out of the Assigned list when the owner is not assigned, but stores it", async () => {
    const { store, updateIssueList, issuesMap } = makeStore("owner");
    store.setViewId("assigned");
    createIssueMock.mockResolvedValue(created({ id: "i2", assignee_ids: [], created_by: "me" }));
    await store.createIssue("acme", "p1", { name: "x" });
    expect(updateIssueList).not.toHaveBeenCalled();
    expect(issuesMap.i2).toBeDefined();
  });

  it("keeps my new item out of a teammate's Created list", async () => {
    const { store, updateIssueList } = makeStore("teammate");
    store.setViewId("created");
    createIssueMock.mockResolvedValue(created({ id: "i3", assignee_ids: [], created_by: "me" }));
    await store.createIssue("acme", "p1", { name: "x" });
    expect(updateIssueList).not.toHaveBeenCalled();
  });
});
