/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { removeModuleId } from "@/store/issue/helpers/module-ids";

describe("removeModuleId", () => {
  it("returns a new list without the module and leaves the input unchanged", () => {
    const moduleIds = ["m1", "m2"];
    const result = removeModuleId(moduleIds, "m1");
    expect(result).toEqual(["m2"]);
    expect(moduleIds).toEqual(["m1", "m2"]);
    expect(result).not.toBe(moduleIds);
  });
});
