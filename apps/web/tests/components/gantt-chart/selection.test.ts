/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { isGanttSelectionDisabled } from "@/components/gantt-chart/chart/selection";

describe("isGanttSelectionDisabled", () => {
  it("allows selection on work item timelines", () => {
    expect(isGanttSelectionDisabled(true, false, true)).toBe(false);
    expect(isGanttSelectionDisabled(true, false, () => true)).toBe(false);
  });

  it("disables selection when the timeline does not enable it (e.g. the modules timeline)", () => {
    expect(isGanttSelectionDisabled(true, false, false)).toBe(true);
  });

  it("disables selection for epics or when bulk operations are off", () => {
    expect(isGanttSelectionDisabled(true, true, true)).toBe(true);
    expect(isGanttSelectionDisabled(false, false, true)).toBe(true);
  });
});
