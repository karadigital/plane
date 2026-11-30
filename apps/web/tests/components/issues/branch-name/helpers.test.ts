/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import {
  getGitCheckoutCommand,
  getWorkItemBranchName,
  slugifyBranchTitle,
} from "@/components/issues/branch-name/helpers";

describe("getWorkItemBranchName", () => {
  it("builds feature/<ID>-<seq>-<slug> from the title", () => {
    expect(
      getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "[Plane] Create new branch" })
    ).toBe("feature/KARA-35-plane-create-new-branch");
  });

  it("drops the slug for titles without latin letters or digits", () => {
    expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "修复登录" })).toBe(
      "feature/KARA-35"
    );
    expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "🚀 !!" })).toBe("feature/KARA-35");
  });

  it("only produces characters git allows", () => {
    expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 1, name: "a~b^c:d?e*f[g\\h i..j" })).toMatch(
      /^feature\/KARA-1-[a-z0-9]+(-[a-z0-9]+)*$/
    );
  });
});

describe("slugifyBranchTitle", () => {
  it("removes accents and punctuation", () => {
    expect(slugifyBranchTitle('Café: "login" / SSO — v2.0')).toBe("cafe-login-sso-v2-0");
  });

  it("cuts long titles at a word boundary within 50 characters", () => {
    const slug = slugifyBranchTitle("Allow users to bulk move many work items between cycles and modules quickly");
    expect(slug).toBe("allow-users-to-bulk-move-many-work-items-between");
    expect(slug.length).toBeLessThanOrEqual(50);
  });

  it("hard-cuts a single long word", () => {
    expect(slugifyBranchTitle("a".repeat(60))).toBe("a".repeat(50));
  });
});

describe("getGitCheckoutCommand", () => {
  it("builds the git command", () => {
    expect(getGitCheckoutCommand("feature/KARA-35-x")).toBe("git checkout -b feature/KARA-35-x");
  });
});
