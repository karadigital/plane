/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { canEditCycleDates } from "@/components/cycles/cycle-date-rules";

describe("canEditCycleDates", () => {
  it("allows editing dates of a finished cycle", () => {
    expect(canEditCycleDates({ isEditingAllowed: true, isArchived: false })).toBe(true);
  });

  it("keeps archived cycles read-only", () => {
    expect(canEditCycleDates({ isEditingAllowed: true, isArchived: true })).toBe(false);
  });

  it("keeps dates read-only without edit permission", () => {
    expect(canEditCycleDates({ isEditingAllowed: false, isArchived: false })).toBe(false);
  });
});
