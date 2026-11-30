/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { getCreatableModuleName, mergeCreatedModuleValue } from "@/components/dropdowns/module/helpers";

describe("getCreatableModuleName", () => {
  it("returns the trimmed name when no module matches", () => {
    expect(getCreatableModuleName("  Sprint 3 ", ["Sprint 1"])).toBe("Sprint 3");
  });

  it("returns null for an empty or whitespace-only query", () => {
    expect(getCreatableModuleName("", [])).toBeNull();
    expect(getCreatableModuleName("   ", [])).toBeNull();
  });

  it("returns null when a module has the same name ignoring case", () => {
    expect(getCreatableModuleName("sprint 1", ["Sprint 1"])).toBeNull();
    expect(getCreatableModuleName(" Sprint 1 ", ["Sprint 1"])).toBeNull();
  });

  it("still allows a name that only partly matches", () => {
    expect(getCreatableModuleName("Sprint", ["Sprint 1"])).toBe("Sprint");
  });
});

describe("mergeCreatedModuleValue", () => {
  it("appends to the current ids when multiple", () => {
    expect(mergeCreatedModuleValue(["a"], "b", true)).toEqual(["a", "b"]);
  });

  it("starts a list from null when multiple", () => {
    expect(mergeCreatedModuleValue(null, "b", true)).toEqual(["b"]);
  });

  it("does not add the same id twice", () => {
    expect(mergeCreatedModuleValue(["b"], "b", true)).toEqual(["b"]);
  });

  it("replaces the value when single", () => {
    expect(mergeCreatedModuleValue("a", "b", false)).toBe("b");
  });
});
