/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@/helpers/cover-image.helper", () => ({ getRandomCoverImage: () => "cover" }));

import { getProjectFormValues } from "@/components/projects/create/utils";

describe("getProjectFormValues", () => {
  it("enables cycles, modules, views and pages by default", () => {
    expect(getProjectFormValues()).toMatchObject({
      cycle_view: true,
      module_view: true,
      issue_views_view: true,
      page_view: true,
    });
  });

  it("leaves intake off", () => {
    expect(getProjectFormValues()).not.toHaveProperty("inbox_view");
  });
});
