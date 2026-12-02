/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { isEditableEventTarget } from "@/hooks/is-editable-event-target";

describe("isEditableEventTarget", () => {
  it("is true for inputs, textareas and selects", () => {
    expect(isEditableEventTarget(document.createElement("input"))).toBe(true);
    expect(isEditableEventTarget(document.createElement("textarea"))).toBe(true);
    expect(isEditableEventTarget(document.createElement("select"))).toBe(true);
  });

  it("is true inside a rich text editor", () => {
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const paragraph = document.createElement("p");
    editor.appendChild(paragraph);
    expect(isEditableEventTarget(paragraph)).toBe(true);
  });

  it("is false for plain elements, non-editable content and no target", () => {
    expect(isEditableEventTarget(document.createElement("div"))).toBe(false);
    const readOnly = document.createElement("div");
    readOnly.setAttribute("contenteditable", "false");
    expect(isEditableEventTarget(readOnly)).toBe(false);
    expect(isEditableEventTarget(window)).toBe(false);
    expect(isEditableEventTarget(null)).toBe(false);
  });
});
