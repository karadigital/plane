/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCycleMove, runModuleMove } from "@/components/issues/bulk-operations/bulk-move";

const makeStore = () => ({
  addIssueToCycle: vi.fn().mockResolvedValue(undefined),
  removeCycleFromIssue: vi.fn().mockResolvedValue(undefined),
  addIssuesToModule: vi.fn().mockResolvedValue(undefined),
  removeIssuesFromModule: vi.fn().mockResolvedValue(undefined),
  fetchParentStats: vi.fn(),
});

describe("runCycleMove", () => {
  let store: ReturnType<typeof makeStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it("moves to a cycle in one call and refreshes the cycle the items left", async () => {
    const result = await runCycleMove(
      store,
      "ws",
      "p1",
      { addTo: { cycleId: "c2", issueIds: ["a", "b"] }, removeIssueIds: [] },
      "c1"
    );
    expect(store.addIssueToCycle).toHaveBeenCalledWith("ws", "p1", "c2", ["a", "b"], false);
    expect(store.fetchParentStats).toHaveBeenCalledWith("ws", "p1", "c1");
    expect(result).toEqual({ moved: 2, failed: 0 });
  });

  it("removes cycles one by one and reports partial failure", async () => {
    store.removeCycleFromIssue.mockImplementation((_ws: string, _projectId: string, issueId: string) =>
      issueId === "b" ? Promise.reject({ error: "nope" }) : Promise.resolve()
    );
    const result = await runCycleMove(store, "ws", "p1", { addTo: null, removeIssueIds: ["a", "b"] });
    expect(store.removeCycleFromIssue).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ moved: 1, failed: 1, error: "nope" });
  });

  it("reports the backend error when the target cycle is completed", async () => {
    const error = "The Cycle has already been completed so no new issues can be added";
    store.addIssueToCycle.mockRejectedValue({ error });
    const result = await runCycleMove(store, "ws", "p1", {
      addTo: { cycleId: "c9", issueIds: ["a"] },
      removeIssueIds: [],
    });
    expect(result).toEqual({ moved: 0, failed: 1, error });
  });
});

describe("runModuleMove", () => {
  let store: ReturnType<typeof makeStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it("adds to the target module before removing from the current one", async () => {
    const order: string[] = [];
    store.addIssuesToModule.mockImplementation(async () => void order.push("add"));
    store.removeIssuesFromModule.mockImplementation(async () => void order.push("remove"));
    const result = await runModuleMove(store, "ws", "p1", {
      addTo: { moduleId: "m3", issueIds: ["a"] },
      removeFrom: [{ moduleId: "m1", issueIds: ["a"] }],
    });
    expect(order).toEqual(["add", "remove"]);
    expect(store.addIssuesToModule).toHaveBeenCalledWith("ws", "p1", "m3", ["a"], false);
    expect(store.removeIssuesFromModule).toHaveBeenCalledWith("ws", "p1", "m1", ["a"]);
    expect(result).toEqual({ moved: 1, failed: 0 });
  });

  it("does not remove from the current module when adding fails", async () => {
    store.addIssuesToModule.mockRejectedValue({ detail: "x" });
    const result = await runModuleMove(store, "ws", "p1", {
      addTo: { moduleId: "m3", issueIds: ["a"] },
      removeFrom: [{ moduleId: "m1", issueIds: ["a"] }],
    });
    expect(store.removeIssuesFromModule).not.toHaveBeenCalled();
    expect(result).toEqual({ moved: 0, failed: 1, error: "x" });
  });

  it("does nothing for an empty plan", async () => {
    const result = await runModuleMove(store, "ws", "p1", { addTo: null, removeFrom: [] });
    expect(result).toEqual({ moved: 0, failed: 0 });
    expect(store.addIssuesToModule).not.toHaveBeenCalled();
    expect(store.removeIssuesFromModule).not.toHaveBeenCalled();
  });
});
