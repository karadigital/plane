/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import type { TBulkMoveIssue } from "@/components/issues/bulk-operations/helpers";
import {
  countPlannedIssues,
  getSelectionProjectId,
  isEmptyPlan,
  planCycleMove,
  planModuleMove,
} from "@/components/issues/bulk-operations/helpers";

const a: TBulkMoveIssue = { id: "a", project_id: "p1", cycle_id: "c1", module_ids: ["m1"] };
const b: TBulkMoveIssue = { id: "b", project_id: "p1", cycle_id: null, module_ids: ["m1", "m2"] };
const c: TBulkMoveIssue = { id: "c", project_id: "p1", cycle_id: "c2", module_ids: [] };

describe("getSelectionProjectId", () => {
  it("returns the shared project", () => {
    expect(getSelectionProjectId([a, b])).toBe("p1");
  });

  it("returns null for mixed projects or an empty selection", () => {
    expect(getSelectionProjectId([a, { ...c, project_id: "p2" }])).toBeNull();
    expect(getSelectionProjectId([])).toBeNull();
  });
});

describe("planCycleMove", () => {
  it("skips items already in the target", () => {
    expect(planCycleMove([a, b, c], "c1")).toEqual({
      addTo: { cycleId: "c1", issueIds: ["b", "c"] },
      removeIssueIds: [],
    });
  });

  it("with null removes only items that have a cycle", () => {
    expect(planCycleMove([a, b, c], null)).toEqual({ addTo: null, removeIssueIds: ["a", "c"] });
  });

  it("is empty when all items are already in the target", () => {
    expect(isEmptyPlan(planCycleMove([a], "c1"))).toBe(true);
  });
});

describe("planModuleMove", () => {
  it("adds without removing outside a module page", () => {
    expect(planModuleMove([a, b, c], "m2")).toEqual({
      addTo: { moduleId: "m2", issueIds: ["a", "c"] },
      removeFrom: [],
    });
  });

  it("moves out of the current module on a module page", () => {
    expect(planModuleMove([a, b], "m3", "m1")).toEqual({
      addTo: { moduleId: "m3", issueIds: ["a", "b"] },
      removeFrom: [{ moduleId: "m1", issueIds: ["a", "b"] }],
    });
  });

  it("to the current module is empty", () => {
    expect(isEmptyPlan(planModuleMove([a], "m1", "m1"))).toBe(true);
  });

  it("with null removes every module", () => {
    expect(planModuleMove([a, b, c], null)).toEqual({
      addTo: null,
      removeFrom: [
        { moduleId: "m1", issueIds: ["a", "b"] },
        { moduleId: "m2", issueIds: ["b"] },
      ],
    });
  });

  it("countPlannedIssues counts unique items", () => {
    expect(countPlannedIssues(planModuleMove([a, b], "m3", "m1"))).toBe(2);
  });
});
