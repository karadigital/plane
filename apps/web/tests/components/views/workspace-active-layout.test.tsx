/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EIssueLayoutTypes } from "@plane/types";
import { WorkspaceActiveLayout } from "@/components/views/helper";

vi.mock("@/components/issues/issue-layouts/spreadsheet/roots/workspace-root", () => ({
  WorkspaceSpreadsheetRoot: () => <div data-testid="spreadsheet-root" />,
}));
vi.mock("@/components/issues/issue-layouts/gantt/base-gantt-root", () => ({
  BaseGanttRoot: ({ viewId }: { viewId?: string }) => <div data-testid="gantt-root" data-view-id={viewId} />,
}));

const renderLayout = (activeLayout: EIssueLayoutTypes | undefined) =>
  render(
    <WorkspaceActiveLayout
      activeLayout={activeLayout}
      isDefaultView={false}
      toggleLoading={vi.fn()}
      workspaceSlug="acme"
      globalViewId="v1"
      routeFilters={{}}
      fetchNextPages={vi.fn()}
      globalViewsLoading={false}
      issuesLoading={false}
    />
  );

describe("WorkspaceActiveLayout", () => {
  afterEach(() => cleanup());

  it("renders the timeline with the view id", () => {
    renderLayout(EIssueLayoutTypes.GANTT);
    expect(screen.queryByTestId("gantt-root")?.getAttribute("data-view-id")).toBe("v1");
    expect(screen.queryByTestId("spreadsheet-root")).toBeNull();
  });

  it.each([EIssueLayoutTypes.SPREADSHEET, undefined])("renders the spreadsheet for %s", (layout) => {
    renderLayout(layout);
    expect(screen.queryByTestId("spreadsheet-root")).not.toBeNull();
    expect(screen.queryByTestId("gantt-root")).toBeNull();
  });
});
