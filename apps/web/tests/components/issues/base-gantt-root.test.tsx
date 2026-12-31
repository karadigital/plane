/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { EUserPermissions } from "@plane/constants";
import { setToast } from "@plane/propel/toast";
import { BaseGanttRoot } from "@/components/issues/issue-layouts/gantt/base-gantt-root";

type TBlockFlag = boolean | ((blockId: string) => boolean);
type TGanttProps = {
  enableBlockLeftResize: TBlockFlag;
  enableBlockRightResize: TBlockFlag;
  enableBlockMove: TBlockFlag;
  enableAddBlock: TBlockFlag;
  enableSelection: TBlockFlag;
  enableReorder: TBlockFlag;
  quickAdd?: unknown;
  updateBlockDates?: (updates: { id: string; start_date?: string; target_date?: string }[]) => Promise<void> | void;
};

const state: {
  params: { workspaceSlug: string; projectId?: string };
  roles: Record<string, EUserPermissions>;
  issueMap: Record<string, { id: string; project_id: string | null }>;
  bulkEnabled: boolean;
  props?: TGanttProps;
  updateIssueDates: ReturnType<typeof vi.fn>;
  storeType: string;
  fetchIssues: ReturnType<typeof vi.fn>;
  initGantt: ReturnType<typeof vi.fn>;
  chartMounted: ReturnType<typeof vi.fn<() => void>>;
} = {
  params: { workspaceSlug: "ws" },
  roles: {},
  issueMap: {},
  bulkEnabled: true,
  updateIssueDates: vi.fn(),
  storeType: "PROFILE",
  fetchIssues: vi.fn(),
  initGantt: vi.fn(),
  chartMounted: vi.fn(),
};

vi.mock("@plane/propel/toast", () => ({
  setToast: vi.fn(),
  TOAST_TYPE: { SUCCESS: "success", ERROR: "error", INFO: "info" },
}));
vi.mock("next/navigation", () => ({ useParams: () => state.params }));
vi.mock("@plane/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/hooks/use-issue-layout-store", () => ({ useIssueStoreType: () => state.storeType }));
vi.mock("@/hooks/use-bulk-operation-status", () => ({ useBulkOperationStatus: () => state.bulkEnabled }));
vi.mock("@/hooks/use-timeline-chart", () => ({ useTimeLineChart: () => ({ initGantt: state.initGantt }) }));
vi.mock("@/hooks/use-issues-actions", () => ({
  useIssuesActions: () => ({ fetchIssues: state.fetchIssues, fetchNextIssues: vi.fn(), updateIssue: vi.fn() }),
}));
vi.mock("@/hooks/store/use-issues", () => ({
  useIssues: () => ({
    issues: {
      groupedIssueIds: {},
      getPaginationData: () => undefined,
      viewFlags: { enableIssueCreation: true },
      updateIssueDates: state.updateIssueDates,
    },
    issuesFilter: { issueFilters: { displayFilters: { order_by: "sort_order" } } },
    issueMap: state.issueMap,
  }),
}));
// Like the real store: without a projectId it checks the route project.
vi.mock("@/hooks/store/user", () => ({
  useUserPermissions: () => ({
    allowPermissions: (allowed: EUserPermissions[], _level: string, _ws?: string, projectId?: string) => {
      const role = state.roles[projectId ?? state.params.projectId ?? ""];
      return role !== undefined && allowed.includes(role);
    },
  }),
}));
vi.mock("@/components/issues/issue-layouts/issue-layout-HOC", () => ({
  IssueLayoutHOC: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/gantt-chart/root", () => ({
  GanttChartRoot: (props: TGanttProps) => {
    state.props = props;
    // Like the real chart, which hands its blockIds to the timeline store in an effect.
    useEffect(() => {
      state.chartMounted();
    }, []);
    return null;
  },
}));
vi.mock("@/components/gantt-chart/sidebar/issues/sidebar", () => ({ IssueGanttSidebar: () => null }));
vi.mock("@/components/issues/issue-layouts/quick-add", () => ({
  GanttQuickAddIssueButton: () => null,
  QuickAddIssueRoot: () => <div />,
}));
vi.mock("@/components/issues/issue-layouts/gantt/blocks", () => ({ IssueGanttBlock: () => null }));

const PER_BLOCK = ["enableBlockLeftResize", "enableBlockRightResize", "enableBlockMove", "enableAddBlock"] as const;

const renderRoot = () => {
  render(<BaseGanttRoot />);
  return state.props as TGanttProps;
};

const check = (flag: TBlockFlag, blockId: string) => (typeof flag === "function" ? flag(blockId) : flag);

describe("BaseGanttRoot permissions", () => {
  beforeEach(() => {
    state.params = { workspaceSlug: "ws" };
    state.roles = { p1: EUserPermissions.ADMIN, p2: EUserPermissions.MEMBER, p3: EUserPermissions.GUEST };
    state.issueMap = {
      a: { id: "a", project_id: "p1" },
      m: { id: "m", project_id: "p2" },
      g: { id: "g", project_id: "p3" },
      n: { id: "n", project_id: null },
    };
    state.bulkEnabled = true;
    state.storeType = "PROFILE";
    state.fetchIssues = vi.fn();
    state.props = undefined;
    vi.mocked(setToast).mockClear();
  });
  afterEach(() => cleanup());

  describe("profile (no route project)", () => {
    it.each([
      ["a", "Admin", true],
      ["m", "Member", true],
      ["g", "Guest", false],
      ["n", "no project_id", false],
      ["missing", "unknown item", false],
    ])("item %s (%s) → %s", (blockId, _label, expected) => {
      const props = renderRoot();
      for (const key of PER_BLOCK) {
        expect(typeof props[key]).toBe("function");
        expect(check(props[key], blockId)).toBe(expected);
      }
      expect(props.enableSelection).toBe(false);
    });

    it("keeps reorder and quick add off", () => {
      const props = renderRoot();
      expect(props.enableReorder).toBe(false);
      expect(props.quickAdd).toBeUndefined();
    });

    it("keeps selection off even with bulk operations enabled", () => {
      state.bulkEnabled = true;
      expect(renderRoot().enableSelection).toBe(false);
    });

    it("shows one error toast when saving dates fails", async () => {
      state.updateIssueDates.mockRejectedValue(new Error("boom"));
      const props = renderRoot();
      await props.updateBlockDates?.([{ id: "a", start_date: "2026-02-01" }]);
      expect(setToast).toHaveBeenCalledTimes(1);
      expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });
  });

  it("initialises the timeline before the chart's mount effect", () => {
    state.initGantt = vi.fn();
    state.chartMounted = vi.fn();
    renderRoot();
    expect(state.initGantt.mock.invocationCallOrder[0]).toBeLessThan(state.chartMounted.mock.invocationCallOrder[0]);
  });

  describe("workspace view (GLOBAL store)", () => {
    it("does not fetch on mount, because AllIssueLayoutRoot does", () => {
      state.storeType = "GLOBAL";
      renderRoot();
      expect(state.fetchIssues).not.toHaveBeenCalled();
    });

    it("still fetches on mount for the profile store", () => {
      renderRoot();
      expect(state.fetchIssues).toHaveBeenCalledTimes(1);
    });

    it("checks each item's own project and keeps reorder, quick add and selection off", () => {
      state.storeType = "GLOBAL";
      const props = renderRoot();
      for (const key of PER_BLOCK)
        expect(["a", "m", "g", "n", "missing"].map((id) => check(props[key], id))).toEqual([
          true,
          true,
          false,
          false,
          false,
        ]);
      expect(props.enableReorder).toBe(false);
      expect(props.enableSelection).toBe(false);
      expect(props.quickAdd).toBeUndefined();
    });
  });

  describe("route with projectId", () => {
    it("passes boolean true to every flag for an Admin", () => {
      state.params = { workspaceSlug: "ws", projectId: "p1" };
      const props = renderRoot();
      for (const key of [...PER_BLOCK, "enableSelection", "enableReorder"] as const) expect(props[key]).toBe(true);
      expect(props.quickAdd).toBeDefined();
    });

    it("passes boolean false to every flag for a Guest", () => {
      state.params = { workspaceSlug: "ws", projectId: "p3" };
      const props = renderRoot();
      for (const key of [...PER_BLOCK, "enableSelection", "enableReorder"] as const) expect(props[key]).toBe(false);
      expect(props.quickAdd).toBeUndefined();
    });
  });
});
