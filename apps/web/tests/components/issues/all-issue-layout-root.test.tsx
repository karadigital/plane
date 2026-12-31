/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observable } from "mobx";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { EIssueFilterType } from "@plane/constants";
import type { TUpdateViewOptions } from "@plane/constants";
import type { IWorkspaceView, TWorkItemFilterExpression } from "@plane/types";
import { EIssueLayoutTypes } from "@plane/types";
import { getComputedDisplayFilters, getComputedDisplayProperties } from "@plane/utils";
import { AllIssueLayoutRoot } from "@/components/issues/issue-layouts/roots/all-issue-layout-root";
import { WorkspaceService } from "@/services/workspace.service";
import { WorkspaceIssuesFilter } from "@/store/issue/workspace/filter.store";

const state: {
  views: Record<string, IWorkspaceView>;
  filterStore?: WorkspaceIssuesFilter;
  updateViewOptions?: TUpdateViewOptions<TWorkItemFilterExpression>;
  fetchIssues: ReturnType<typeof vi.fn>;
  updateGlobalView: ReturnType<typeof vi.fn>;
} = { views: {}, fetchIssues: vi.fn(), updateGlobalView: vi.fn() };

// The real module builds the whole RootStore on import.
vi.mock("@/lib/store-context", () => ({ store: { issue: { issues: { issuesMap: {} } } } }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceSlug: "acme", globalViewId: "v1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-workspace-issue-properties", () => ({ useWorkspaceIssueProperties: () => undefined }));
vi.mock("@/hooks/store/use-issues", () => ({
  useIssues: () => ({
    issuesFilter: state.filterStore,
    issues: { clear: vi.fn(), fetchIssues: state.fetchIssues, fetchNextIssues: vi.fn() },
  }),
}));
vi.mock("@/hooks/store/use-global-view", () => ({
  useGlobalView: () => ({
    getViewDetailsById: (id: string) => state.views[id],
    fetchAllGlobalViews: vi.fn(),
    updateGlobalView: state.updateGlobalView,
  }),
}));
vi.mock("@/hooks/store/use-label", () => ({ useLabel: () => ({ getWorkspaceLabelIds: () => [] }) }));
vi.mock("@/hooks/store/use-member", () => ({
  useMember: () => ({ workspace: { getWorkspaceMemberIds: () => [] } }),
}));
vi.mock("@/hooks/store/use-project", () => ({ useProject: () => ({ joinedProjectIds: [] }) }));
vi.mock("@/hooks/store/user", () => ({
  useUser: () => ({ data: { id: "me" } }),
  useUserPermissions: () => ({ allowPermissions: () => true }),
}));
// Keep the real workspace-level HOC; only capture what it hands to the filter instance.
vi.mock("@/components/work-item-filters/filters-hoc/base", () => ({
  WorkItemFiltersHOC: (props: {
    updateViewOptions: TUpdateViewOptions<TWorkItemFilterExpression>;
    children: (args: { filter: undefined }) => React.ReactNode;
  }) => {
    state.updateViewOptions = props.updateViewOptions;
    return <>{props.children({ filter: undefined })}</>;
  },
}));
vi.mock("@/components/work-item-filters/filters-row", () => ({ WorkItemFiltersRow: () => null }));
vi.mock("@/components/views/helper", () => ({ WorkspaceActiveLayout: () => null }));
vi.mock("@/components/issues/peek-overview", () => ({ IssuePeekOverview: () => null }));
vi.mock("@/components/workspace/views/modal", () => ({ CreateUpdateWorkspaceViewModal: () => null }));

const getViewDetails = vi.spyOn(WorkspaceService.prototype, "getViewDetails");

const seed = (ownedBy: string, layout: EIssueLayoutTypes) => {
  const view = {
    id: "v1",
    owned_by: ownedBy,
    is_locked: false,
    rich_filters: {},
    display_filters: getComputedDisplayFilters({ layout, order_by: "-created_at" }),
    display_properties: getComputedDisplayProperties(),
  } as unknown as IWorkspaceView;
  state.views = observable({ v1: view });
  getViewDetails.mockResolvedValue(structuredClone(view));
  state.filterStore = new WorkspaceIssuesFilter({
    workspaceIssues: { fetchIssuesWithExistingPagination: vi.fn() },
  } as never);
};

const renderRoot = async () => {
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AllIssueLayoutRoot isDefaultView={false} toggleLoading={vi.fn()} />
    </SWRConfig>
  );
  await waitFor(() => expect(state.fetchIssues).toHaveBeenCalled());
};

const pickTimeline = () =>
  act(async () => {
    await state.filterStore?.updateFilters(
      "acme",
      undefined,
      EIssueFilterType.DISPLAY_FILTERS,
      { layout: EIssueLayoutTypes.GANTT },
      "v1"
    );
  });

describe("AllIssueLayoutRoot", () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.updateViewOptions = undefined;
    state.fetchIssues = vi.fn();
    state.updateGlobalView = vi.fn().mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it("offers the owner a view update after a layout-only change and saves the layout", async () => {
    seed("me", EIssueLayoutTypes.SPREADSHEET);
    await renderRoot();
    expect(state.updateViewOptions).toMatchObject({ isDisabled: false, hasAdditionalChanges: false });

    await pickTimeline();

    expect(state.updateViewOptions).toMatchObject({ isDisabled: false, hasAdditionalChanges: true });
    await act(async () => {
      await state.updateViewOptions?.onViewUpdate({});
    });
    expect(state.updateGlobalView).toHaveBeenCalledWith(
      "acme",
      "v1",
      expect.objectContaining({ display_filters: expect.objectContaining({ layout: "gantt_chart" }) }),
      false
    );
  });

  it("does not offer a view update to a non-owner", async () => {
    seed("someone-else", EIssueLayoutTypes.SPREADSHEET);
    await renderRoot();
    await pickTimeline();
    expect(state.updateViewOptions?.isDisabled).toBe(true);
  });

  it("fetches the work items once for a view saved as Timeline", async () => {
    seed("me", EIssueLayoutTypes.GANTT);
    await renderRoot();
    expect(state.fetchIssues.mock.calls).toEqual([
      ["acme", "v1", "init-loader", { canGroup: false, perPageCount: 100 }],
    ]);
  });
});
