/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EIssueFilterType, ISSUE_DISPLAY_FILTERS_BY_PAGE } from "@plane/constants";
import { GlobalIssuesHeader } from "@/app/(all)/[workspaceSlug]/(projects)/workspace-views/header";

const state: {
  layout: string | undefined;
  isLocked: boolean;
  updateFilters: ReturnType<typeof vi.fn>;
  displayOptions?: unknown;
} = {
  layout: undefined,
  isLocked: false,
  updateFilters: vi.fn(),
};

vi.mock("next/navigation", () => ({ useParams: () => ({ workspaceSlug: "acme", globalViewId: "v1" }) }));
vi.mock("@plane/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/hooks/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/store/use-global-view", () => ({
  useGlobalView: () => ({
    getViewDetailsById: () => ({ id: "v1", name: "View", is_locked: state.isLocked }),
    currentWorkspaceViews: [],
  }),
}));
vi.mock("@/hooks/store/use-issues", () => ({
  useIssues: () => ({
    issuesFilter: {
      filters: { v1: { displayFilters: { layout: state.layout } } },
      updateFilters: state.updateFilters,
    },
  }),
}));
// Keep the real switcher; the barrel also loads filter components that need the whole store.
vi.mock("@/components/issues/issue-layouts/filters", async () => {
  const { LayoutSelection } = await vi.importActual<
    typeof import("@/components/issues/issue-layouts/filters/header/layout-selection")
  >("@/components/issues/issue-layouts/filters/header/layout-selection");
  return {
    LayoutSelection: (props: React.ComponentProps<typeof LayoutSelection>) => (
      <div data-testid="switcher">
        <LayoutSelection {...props} />
      </div>
    ),
    FiltersDropdown: ({ children }: { children?: React.ReactNode }) => <div data-testid="display-menu">{children}</div>,
    DisplayFiltersSelection: (props: { layoutDisplayFiltersOptions: unknown }) => {
      state.displayOptions = props.layoutDisplayFiltersOptions;
      return null;
    },
  };
});
vi.mock("@/components/issues/issue-layouts/layout-icon", () => ({
  IssueLayoutIcon: ({ layout }: { layout: string }) => <span>{layout}</span>,
}));
vi.mock("@/components/work-item-filters/filters-toggle", () => ({ WorkItemFiltersToggle: () => null }));
vi.mock("@/components/workspace/views/default-view-quick-action", () => ({
  DefaultWorkspaceViewQuickActions: () => null,
}));
vi.mock("@/components/workspace/views/modal", () => ({ CreateUpdateWorkspaceViewModal: () => null }));
vi.mock("@/components/workspace/views/quick-action", () => ({ WorkspaceViewQuickActions: () => null }));
vi.mock("@/components/common/breadcrumb-link", () => ({ BreadcrumbLink: () => null }));
vi.mock("@/components/common/switcher-label", () => ({ SwitcherLabel: () => null }));
function Pass({ children }: { children?: React.ReactNode }) {
  return <div>{children}</div>;
}
vi.mock("@plane/ui", () => ({
  Breadcrumbs: Object.assign(Pass, { Item: () => null, Icon: Pass }),
  Header: Object.assign(Pass, { LeftItem: Pass, RightItem: Pass }),
  BreadcrumbNavigationSearchDropdown: () => null,
}));

const offeredLayouts = () => {
  const switcher = screen.queryByTestId("switcher");
  return switcher ? within(switcher).getAllByRole("button") : [];
};

describe("GlobalIssuesHeader layout switcher", () => {
  beforeEach(() => {
    state.layout = undefined;
    state.isLocked = false;
    state.updateFilters = vi.fn();
  });
  afterEach(() => cleanup());

  it("offers exactly Spreadsheet and Timeline", () => {
    render(<GlobalIssuesHeader />);
    expect(offeredLayouts().map((button) => button.textContent)).toEqual(["spreadsheet", "gantt_chart"]);
  });

  it("saves only the layout when Timeline is picked", () => {
    render(<GlobalIssuesHeader />);
    offeredLayouts().forEach((button) => fireEvent.click(button));
    // Spreadsheet is already selected when no layout is stored, so only the Timeline click saves.
    expect(state.updateFilters.mock.calls).toEqual([
      ["acme", undefined, EIssueFilterType.DISPLAY_FILTERS, { layout: "gantt_chart" }, "v1"],
    ]);
  });

  it("switches back from Timeline and shows the Timeline display options", () => {
    state.layout = "gantt_chart";
    render(<GlobalIssuesHeader />);
    offeredLayouts().forEach((button) => fireEvent.click(button));
    expect(state.updateFilters.mock.calls).toEqual([
      ["acme", undefined, EIssueFilterType.DISPLAY_FILTERS, { layout: "spreadsheet" }, "v1"],
    ]);
    expect(state.displayOptions).toBe(ISSUE_DISPLAY_FILTERS_BY_PAGE.my_issues.layoutOptions.gantt_chart);
  });

  it("hides the switcher on a locked view", () => {
    state.isLocked = true;
    render(<GlobalIssuesHeader />);
    expect(offeredLayouts()).toEqual([]);
    expect(screen.queryByTestId("display-menu")).toBeNull();
  });
});
