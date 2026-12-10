/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ProfileIssuesPage } from "@/components/profile/profile-issues";

const state: { layout: string | undefined } = { layout: "list" };

vi.mock("next/navigation", () => ({ useParams: () => ({ workspaceSlug: "acme", userId: "u1" }) }));
vi.mock("swr", () => ({ default: () => ({}) }));
vi.mock("@/hooks/store/use-issues", () => ({
  useIssues: () => ({
    issues: { setViewId: vi.fn() },
    issuesFilter: {
      issueFilters: { displayFilters: { layout: state.layout } },
      fetchFilters: vi.fn(),
      updateFilterExpression: vi.fn(),
    },
  }),
}));
vi.mock("@/components/work-item-filters/filters-hoc/workspace-level", () => ({
  WorkspaceLevelWorkItemFiltersHOC: ({ children }: { children: (props: { filter: undefined }) => React.ReactNode }) =>
    children({ filter: undefined }),
}));
vi.mock("@/components/work-item-filters/filters-row", () => ({ WorkItemFiltersRow: () => null }));
vi.mock("@/components/issues/peek-overview", () => ({ IssuePeekOverview: () => null }));
vi.mock("@/components/issues/issue-layouts/list/roots/profile-issues-root", () => ({
  ProfileIssuesListLayout: () => <div data-testid="list-root" />,
}));
vi.mock("@/components/issues/issue-layouts/kanban/roots/profile-issues-root", () => ({
  ProfileIssuesKanBanLayout: () => <div data-testid="kanban-root" />,
}));
vi.mock("@/components/issues/issue-layouts/gantt/base-gantt-root", () => ({
  BaseGanttRoot: ({ viewId }: { viewId?: string }) => <div data-testid="gantt-root" data-view-id={viewId} />,
}));

describe("ProfileIssuesPage layouts", () => {
  beforeEach(() => {
    state.layout = "list";
  });
  afterEach(() => cleanup());

  it("renders the timeline with the tab as viewId", () => {
    state.layout = "gantt_chart";
    render(<ProfileIssuesPage type="created" />);
    expect(screen.getByTestId("gantt-root").getAttribute("data-view-id")).toBe("created");
  });

  it("renders the list root and no timeline for the list layout", () => {
    render(<ProfileIssuesPage type="assigned" />);
    expect(screen.getByTestId("list-root")).toBeTruthy();
    expect(screen.queryByTestId("gantt-root")).toBeNull();
  });
});
