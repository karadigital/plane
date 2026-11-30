/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setToast } from "@plane/propel/toast";
import { BulkMoveBar } from "@/components/issues/bulk-operations/bulk-move-bar";

type TStubIssue = { id: string; project_id: string; cycle_id: string | null; module_ids: string[] };

const state: {
  allowed: boolean;
  issueMap: Record<string, TStubIssue>;
  store: Record<string, ReturnType<typeof vi.fn>>;
} = { allowed: true, issueMap: {}, store: {} };

vi.mock("next/navigation", () => ({ useParams: () => ({ workspaceSlug: "ws" }) }));
vi.mock("@/hooks/use-issue-layout-store", () => ({ useIssueStoreType: () => "PROJECT" }));
vi.mock("@/hooks/store/use-issues", () => ({
  useIssues: () => ({ issues: state.store, issueMap: state.issueMap }),
}));
vi.mock("@/hooks/store/user", () => ({
  useUserPermissions: () => ({ allowPermissions: () => state.allowed }),
}));
vi.mock("@plane/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, params?: { count?: number }) => (params?.count !== undefined ? `${key}:${params.count}` : key),
  }),
}));
vi.mock("@plane/propel/toast", () => ({
  setToast: vi.fn(),
  TOAST_TYPE: { SUCCESS: "success", ERROR: "error", INFO: "info" },
}));
vi.mock("@/components/dropdowns/cycle", () => ({
  CycleDropdown: (props: { disabled?: boolean; onChange: (value: string | null) => void }) => (
    <button type="button" disabled={props.disabled} onClick={() => props.onChange("c2")}>
      cycle
    </button>
  ),
}));
vi.mock("@/components/dropdowns/module/dropdown", () => ({
  ModuleDropdown: (props: { disabled?: boolean; onChange: (value: string | null) => void }) => (
    <button type="button" disabled={props.disabled} onClick={() => props.onChange("m3")}>
      module
    </button>
  ),
}));

const issue = (id: string, projectId = "p1", cycleId: string | null = null): TStubIssue => ({
  id,
  project_id: projectId,
  cycle_id: cycleId,
  module_ids: [],
});

describe("BulkMoveBar", () => {
  beforeEach(() => {
    state.allowed = true;
    state.issueMap = { a: issue("a", "p1", "c2"), b: issue("b"), c: issue("c") };
    state.store = {
      addIssueToCycle: vi.fn().mockResolvedValue(undefined),
      removeCycleFromIssue: vi.fn().mockResolvedValue(undefined),
      addIssuesToModule: vi.fn().mockResolvedValue(undefined),
      removeIssuesFromModule: vi.fn().mockResolvedValue(undefined),
      fetchParentStats: vi.fn(),
    };
    vi.mocked(setToast).mockClear();
  });
  afterEach(() => cleanup());

  it("shows the selected count", () => {
    render(<BulkMoveBar selectedIssueIds={["b", "c"]} onClearSelection={vi.fn()} />);
    expect(screen.getByText("bulk_operations.selected:2")).toBeTruthy();
  });

  it("moves the selection to a cycle and clears it", async () => {
    const onClearSelection = vi.fn();
    render(<BulkMoveBar selectedIssueIds={["a", "b", "c"]} onClearSelection={onClearSelection} />);
    fireEvent.click(screen.getByText("cycle"));
    await waitFor(() => expect(onClearSelection).toHaveBeenCalled());
    expect(state.store.addIssueToCycle).toHaveBeenCalledWith("ws", "p1", "c2", ["b", "c"], false);
    expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
  });

  it("disables moving for a selection across projects", () => {
    state.issueMap.c = issue("c", "p2");
    render(<BulkMoveBar selectedIssueIds={["b", "c"]} onClearSelection={vi.fn()} />);
    expect(screen.getByText("bulk_operations.mixed_projects")).toBeTruthy();
    expect(screen.queryByText("cycle")).toBeNull();
    expect(screen.queryByText("module")).toBeNull();
  });

  it("disables moving for a guest", () => {
    state.allowed = false;
    render(<BulkMoveBar selectedIssueIds={["b"]} onClearSelection={vi.fn()} />);
    expect((screen.getByText("cycle") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText("module") as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the selection when the move fails", async () => {
    state.store.addIssueToCycle.mockRejectedValue({ error: "boom" });
    const onClearSelection = vi.fn();
    render(<BulkMoveBar selectedIssueIds={["b"]} onClearSelection={onClearSelection} />);
    fireEvent.click(screen.getByText("cycle"));
    await waitFor(() =>
      expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: "boom" }))
    );
    expect(onClearSelection).not.toHaveBeenCalled();
  });

  it("does not send a request when every item is already there", async () => {
    render(<BulkMoveBar selectedIssueIds={["a"]} onClearSelection={vi.fn()} />);
    fireEvent.click(screen.getByText("cycle"));
    await waitFor(() => expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ type: "info" })));
    expect(state.store.addIssueToCycle).not.toHaveBeenCalled();
  });
});
