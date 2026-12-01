/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { getCreateIssueModalData } from "@/components/modals/create-issue-modal-data";
import { usePrefilledAssignees } from "@/components/issues/issue-modal/use-prefilled-assignees";

const members: Record<string, string[] | null> = {};
const fetchProjectMembers = vi.fn();

vi.mock("@/hooks/store/use-member", () => ({
  useMember: () => ({
    project: {
      getProjectMemberIds: (projectId: string) => members[projectId] ?? null,
      fetchProjectMembers,
    },
  }),
}));

type THookProps = { projectId: string | undefined; prefilled: string[] | undefined };

const renderPrefill = (initial: THookProps) => {
  const setAssigneeIds = vi.fn();
  const view = renderHook(
    ({ projectId, prefilled }: THookProps) =>
      usePrefilledAssignees({ workspaceSlug: "acme", projectId, prefilledAssigneeIds: prefilled, setAssigneeIds }),
    { initialProps: initial }
  );
  return { ...view, setAssigneeIds };
};

describe("usePrefilledAssignees", () => {
  beforeEach(() => {
    for (const key of Object.keys(members)) delete members[key];
    fetchProjectMembers.mockReset();
  });

  it("keeps the owner for a project they are a member of", () => {
    members.P1 = ["owner", "x"];
    const { setAssigneeIds } = renderPrefill({ projectId: "P1", prefilled: ["owner"] });
    expect(setAssigneeIds).toHaveBeenLastCalledWith(["owner"]);
  });

  it("drops the owner when the chosen project doesn't have them", () => {
    members.P1 = ["owner"];
    members.P2 = ["x"];
    const { setAssigneeIds, rerender } = renderPrefill({ projectId: "P1", prefilled: ["owner"] });
    rerender({ projectId: "P2", prefilled: ["owner"] });
    expect(setAssigneeIds).toHaveBeenLastCalledWith([]);
  });

  it("loads unknown project members, then applies the filter", () => {
    const { setAssigneeIds, rerender } = renderPrefill({ projectId: "P3", prefilled: ["owner"] });
    expect(fetchProjectMembers).toHaveBeenCalledWith("acme", "P3");
    expect(setAssigneeIds).not.toHaveBeenCalled();
    members.P3 = ["owner"];
    rerender({ projectId: "P3", prefilled: ["owner"] });
    expect(setAssigneeIds).toHaveBeenLastCalledWith(["owner"]);
  });

  it("does nothing without a pre-fill", () => {
    members.P1 = ["owner"];
    const { setAssigneeIds } = renderPrefill({ projectId: "P1", prefilled: undefined });
    expect(setAssigneeIds).not.toHaveBeenCalled();
    expect(fetchProjectMembers).not.toHaveBeenCalled();
  });
});

describe("getCreateIssueModalData", () => {
  it("pre-fills the profile owner on the Assigned tab", () => {
    expect(getCreateIssueModalData({ userId: "u1", profileViewId: "assigned" })).toEqual({ assignee_ids: ["u1"] });
  });

  it("keeps cycle and module pre-fills first", () => {
    expect(getCreateIssueModalData({ cycleId: "c1", userId: "u1", profileViewId: "assigned" })).toEqual({
      cycle_id: "c1",
    });
    expect(getCreateIssueModalData({ moduleId: "m1" })).toEqual({ module_ids: ["m1"] });
  });

  it("returns nothing elsewhere", () => {
    expect(getCreateIssueModalData({ userId: "u1", profileViewId: "created" })).toBeUndefined();
    expect(getCreateIssueModalData({})).toBeUndefined();
  });
});
