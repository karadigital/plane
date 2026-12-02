/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setToast } from "@plane/propel/toast";
import { copyTextToClipboard } from "@plane/utils";
import { WorkItemBranchMenu } from "@/components/issues/branch-name";

vi.mock("@plane/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@plane/propel/toast", () => ({
  setToast: vi.fn(),
  TOAST_TYPE: { SUCCESS: "success", ERROR: "error", INFO: "info" },
}));
vi.mock("@plane/utils", async () => ({
  ...(await vi.importActual<typeof import("@plane/utils")>("@plane/utils")),
  copyTextToClipboard: vi.fn(),
}));

const BRANCH = "feature/KARA-35-plane-create-new-branch";

const renderMenu = (projectIdentifier: string | undefined) =>
  render(<WorkItemBranchMenu projectIdentifier={projectIdentifier} sequenceId={35} name="[Plane] Create new branch" />);

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "issue.branch.label" }));

describe("WorkItemBranchMenu", () => {
  beforeEach(() => {
    vi.mocked(copyTextToClipboard).mockReset().mockResolvedValue(undefined);
    vi.mocked(setToast).mockClear();
  });
  afterEach(() => cleanup());

  it("copies the branch name", async () => {
    renderMenu("KARA");
    openMenu();
    fireEvent.click(screen.getByText("issue.branch.copy_name"));
    await waitFor(() =>
      expect(setToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", title: "issue.branch.name_copied" })
      )
    );
    expect(copyTextToClipboard).toHaveBeenCalledWith(BRANCH);
  });

  it("copies the git checkout command", async () => {
    renderMenu("KARA");
    openMenu();
    fireEvent.click(screen.getByText("issue.branch.copy_command"));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith(`git checkout -b ${BRANCH}`));
    await waitFor(() =>
      expect(setToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", title: "issue.branch.command_copied" })
      )
    );
  });

  it("shows the values in the menu", () => {
    renderMenu("KARA");
    openMenu();
    expect(screen.getByText(BRANCH)).toBeTruthy();
    expect(screen.getByText(`git checkout -b ${BRANCH}`)).toBeTruthy();
  });

  it("shows an error toast when the clipboard is blocked", async () => {
    vi.mocked(copyTextToClipboard).mockRejectedValue(new Error("denied"));
    renderMenu("KARA");
    openMenu();
    fireEvent.click(screen.getByText("issue.branch.copy_name"));
    await waitFor(() => expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" })));
    expect(setToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
  });

  it("renders nothing until the project identifier is known", () => {
    const { container } = renderMenu(undefined);
    expect(container.innerHTML).toBe("");
  });
});
