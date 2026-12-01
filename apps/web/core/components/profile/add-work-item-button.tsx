/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import { EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EIssuesStoreType, EUserWorkspaceRoles } from "@plane/types";
// hooks
import { useCommandPalette } from "@/hooks/store/use-command-palette";
import { useUserPermissions } from "@/hooks/store/user";

const CREATE_VIEWS = new Set(["assigned", "created"]);

/**
 * Whether "Add work item" is offered on the current "Your work" page, and the action that opens the
 * create modal. Offered on the Assigned and Created tabs, to workspace admins and members only.
 */
export const useProfileAddWorkItem = () => {
  const { userId, profileViewId } = useParams();
  const { allowPermissions } = useUserPermissions();
  const { toggleCreateIssueModal } = useCommandPalette();

  const canCreate = allowPermissions(
    [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    EUserPermissionsLevel.WORKSPACE
  );
  const isVisible = !!userId && CREATE_VIEWS.has(profileViewId?.toString() ?? "") && canCreate;

  const openCreateModal = () => toggleCreateIssueModal(true, EIssuesStoreType.PROFILE);

  return { isVisible, openCreateModal };
};

/** "Add work item" button for the "Your work" header. Renders nothing where adding isn't offered. */
export const ProfileAddWorkItemButton = observer(function ProfileAddWorkItemButton() {
  const { t } = useTranslation();
  const { isVisible, openCreateModal } = useProfileAddWorkItem();

  if (!isVisible) return null;

  return (
    <Button variant="primary" size="lg" onClick={openCreateModal}>
      {t("add_work_item")}
    </Button>
  );
});
