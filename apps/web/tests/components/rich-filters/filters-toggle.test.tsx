/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WorkItemFilterStore } from "@plane/shared-state";
import { EIssuesStoreType } from "@plane/types";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";

vi.mock("@/components/rich-filters/add-filters/button", () => ({
  AddFilterButton: () => <div data-testid="add-filter" />,
}));

const makeFilter = (hasAdditionalChanges: boolean, isDisabled = false) =>
  new WorkItemFilterStore().getOrCreateFilter({
    entityType: EIssuesStoreType.GLOBAL,
    entityId: "v1",
    expressionOptions: { updateViewOptions: { hasAdditionalChanges, isDisabled, onViewUpdate: vi.fn() } },
  });

describe("FiltersToggle", () => {
  afterEach(() => cleanup());

  it("opens the filter row when only the display settings changed", () => {
    const filter = makeFilter(true);
    render(<FiltersToggle filter={filter} />);
    expect(screen.queryByTestId("add-filter")).toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(filter.isVisible).toBe(true);
  });

  it.each([
    ["nothing changed", false, false],
    ["the view cannot be updated", true, true],
  ])("shows the add-filter button when %s", (_label, hasAdditionalChanges, isDisabled) => {
    render(<FiltersToggle filter={makeFilter(hasAdditionalChanges, isDisabled)} />);
    expect(screen.queryByTestId("add-filter")).not.toBeNull();
  });
});
