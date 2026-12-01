/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { EIssuesStoreType } from "@plane/types";
import { ProfileAddWorkItemButton, useProfileAddWorkItem } from "@/components/profile/add-work-item-button";

const state: { params: Record<string, string | undefined>; isMember: boolean } = {
  params: {},
  isMember: true,
};
const toggleCreateIssueModal = vi.fn();

vi.mock("next/navigation", () => ({ useParams: () => state.params }));
vi.mock("@/hooks/store/user", () => ({
  useUserPermissions: () => ({ allowPermissions: () => state.isMember }),
}));
vi.mock("@/hooks/store/use-command-palette", () => ({
  useCommandPalette: () => ({ toggleCreateIssueModal }),
}));
vi.mock("@plane/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe("ProfileAddWorkItemButton", () => {
  beforeEach(() => {
    state.params = { workspaceSlug: "acme", userId: "u1", profileViewId: "assigned" };
    state.isMember = true;
    toggleCreateIssueModal.mockReset();
  });
  afterEach(() => cleanup());

  it("opens the create modal on the Assigned tab", () => {
    render(<ProfileAddWorkItemButton />);
    fireEvent.click(screen.getByText("add_work_item"));
    expect(toggleCreateIssueModal).toHaveBeenCalledWith(true, EIssuesStoreType.PROFILE);
  });

  it("shows on the Created tab", () => {
    state.params.profileViewId = "created";
    render(<ProfileAddWorkItemButton />);
    expect(screen.getByText("add_work_item")).toBeTruthy();
  });

  it("is hidden on the Subscribed tab", () => {
    state.params.profileViewId = "subscribed";
    const { container } = render(<ProfileAddWorkItemButton />);
    expect(container.innerHTML).toBe("");
  });

  it("is hidden for a workspace guest", () => {
    state.isMember = false;
    const { container } = render(<ProfileAddWorkItemButton />);
    expect(container.innerHTML).toBe("");
  });

  it("is hidden outside a profile page", () => {
    state.params = { workspaceSlug: "acme" };
    const { container } = render(<ProfileAddWorkItemButton />);
    expect(container.innerHTML).toBe("");
  });
});

describe("useProfileAddWorkItem", () => {
  beforeEach(() => {
    state.params = { workspaceSlug: "acme", userId: "u1", profileViewId: "assigned" };
    state.isMember = true;
    toggleCreateIssueModal.mockReset();
  });

  it("gives the empty state a visible action that opens the modal", () => {
    const { result } = renderHook(() => useProfileAddWorkItem());
    expect(result.current.isVisible).toBe(true);
    result.current.openCreateModal();
    expect(toggleCreateIssueModal).toHaveBeenCalledWith(true, EIssuesStoreType.PROFILE);
  });

  it("hides the action on Subscribed", () => {
    state.params.profileViewId = "subscribed";
    const { result } = renderHook(() => useProfileAddWorkItem());
    expect(result.current.isVisible).toBe(false);
  });
});
