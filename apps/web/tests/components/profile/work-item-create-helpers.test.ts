/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import {
  belongsToProfileView,
  getProfileCreateModalData,
  keepProjectMembers,
} from "@/components/profile/work-item-create-helpers";

describe("belongsToProfileView", () => {
  it("assigned: belongs when the profile user is an assignee", () => {
    expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "x" }, "assigned", "u1")).toBe(true);
  });

  it("assigned: not when the assignee was removed", () => {
    expect(belongsToProfileView({ assignee_ids: [], created_by: "u1" }, "assigned", "u1")).toBe(false);
  });

  it("created: belongs only for the creator's profile", () => {
    expect(belongsToProfileView({ assignee_ids: [], created_by: "me" }, "created", "me")).toBe(true);
    expect(belongsToProfileView({ assignee_ids: [], created_by: "me" }, "created", "teammate")).toBe(false);
  });

  it("subscribed or unknown view never adds", () => {
    expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "u1" }, "subscribed", "u1")).toBe(false);
    expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "u1" }, undefined, "u1")).toBe(false);
  });

  it("no profile user never adds", () => {
    expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "u1" }, "assigned", undefined)).toBe(false);
  });
});

describe("keepProjectMembers", () => {
  it("keeps only members", () => {
    expect(keepProjectMembers(["a", "b"], ["b", "c"])).toEqual(["b"]);
  });

  it("keeps nothing while members are unknown", () => {
    expect(keepProjectMembers(["a"], null)).toEqual([]);
    expect(keepProjectMembers(["a"], undefined)).toEqual([]);
  });
});

describe("getProfileCreateModalData", () => {
  it("pre-fills the owner only on assigned", () => {
    expect(getProfileCreateModalData({ userId: "u1", profileViewId: "assigned" })).toEqual({ assignee_ids: ["u1"] });
    expect(getProfileCreateModalData({ userId: "u1", profileViewId: "created" })).toBeUndefined();
    expect(getProfileCreateModalData({})).toBeUndefined();
  });
});
