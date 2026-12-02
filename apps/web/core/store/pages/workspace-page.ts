/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { computed, makeObservable } from "mobx";
import { computedFn } from "mobx-utils";
// constants
import { EPageAccess, EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TPage } from "@plane/types";
// plane web store
import type { RootStore } from "@/store/root.store";
// services
import { WorkspacePageService } from "@/services/page";
// store
import { BasePage } from "./base-page";
import type { TPageInstance } from "./base-page";

const workspacePageService = new WorkspacePageService();

export type TWorkspacePage = TPageInstance;

/**
 * A workspace-level page (`is_global`, no project). Permissions follow the backend rules for
 * workspace pages, based on the user's workspace role:
 * - writes need workspace ADMIN/MEMBER (guests are read-only)
 * - access changes are owner-only
 * - lock/unlock is for any workspace ADMIN/MEMBER
 * - archive and delete are for the owner or a workspace admin; delete only once archived
 * - favorites and moving between projects are not supported
 */
export class WorkspacePage extends BasePage implements TWorkspacePage {
  constructor(store: RootStore, page: TPage) {
    // required fields for API calls
    const { workspaceSlug } = store.router;
    // initialize base instance
    super(store, page, {
      update: async (payload) => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        return await workspacePageService.update(workspaceSlug, page.id, payload);
      },
      updateDescription: async (document) => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        await workspacePageService.updateDescription(workspaceSlug, page.id, document);
      },
      updateAccess: async (payload) => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        await workspacePageService.updateAccess(workspaceSlug, page.id, payload);
      },
      lock: async () => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        await workspacePageService.lock(workspaceSlug, page.id);
      },
      unlock: async () => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        await workspacePageService.unlock(workspaceSlug, page.id);
      },
      archive: async () => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        return await workspacePageService.archive(workspaceSlug, page.id);
      },
      restore: async () => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        await workspacePageService.restore(workspaceSlug, page.id);
      },
      duplicate: async () => {
        if (!workspaceSlug || !page.id) throw new Error("Missing required fields.");
        return await workspacePageService.duplicate(workspaceSlug, page.id);
      },
    });
    makeObservable(this, {
      // computed
      canCurrentUserAccessPage: computed,
      canCurrentUserEditPage: computed,
      canCurrentUserDuplicatePage: computed,
      canCurrentUserLockPage: computed,
      canCurrentUserChangeAccess: computed,
      canCurrentUserArchivePage: computed,
      canCurrentUserDeletePage: computed,
      canCurrentUserFavoritePage: computed,
      canCurrentUserMovePage: computed,
      isContentEditable: computed,
    });
  }

  /**
   * @description true if the current user's workspace role is one of the given roles
   */
  private hasWorkspaceRole(roles: EUserPermissions[]): boolean {
    const { workspaceSlug } = this.rootStore.router;
    if (!workspaceSlug) return false;
    return !!this.rootStore.user.permission.allowPermissions(
      roles,
      EUserPermissionsLevel.WORKSPACE,
      workspaceSlug.toString()
    );
  }

  /**
   * @description workspace ADMIN or MEMBER, i.e. allowed to write workspace pages
   */
  private get isWorkspaceWriter() {
    return this.hasWorkspaceRole([EUserPermissions.ADMIN, EUserPermissions.MEMBER]);
  }

  /**
   * @description workspace ADMIN
   */
  private get isWorkspaceAdmin() {
    return this.hasWorkspaceRole([EUserPermissions.ADMIN]);
  }

  /**
   * @description returns true if the current logged in user can access the page
   */
  get canCurrentUserAccessPage() {
    const isPagePublic = this.access === EPageAccess.PUBLIC;
    return isPagePublic || this.isCurrentUserOwner;
  }

  /**
   * @description returns true if the current logged in user can edit the page
   */
  get canCurrentUserEditPage() {
    const isPagePublic = this.access === EPageAccess.PUBLIC;
    return this.isWorkspaceWriter && (isPagePublic || this.isCurrentUserOwner);
  }

  /**
   * @description returns true if the current logged in user can duplicate the page
   */
  get canCurrentUserDuplicatePage() {
    return this.isWorkspaceWriter && this.canCurrentUserAccessPage;
  }

  /**
   * @description returns true if the current logged in user can lock the page. Like the API (and project
   * pages), any workspace ADMIN/MEMBER can lock or unlock a page they can see.
   */
  get canCurrentUserLockPage() {
    return this.isWorkspaceWriter;
  }

  /**
   * @description returns true if the current logged in user can change the access of the page.
   * The API only lets the owner change access.
   */
  get canCurrentUserChangeAccess() {
    return this.isWorkspaceWriter && this.isCurrentUserOwner;
  }

  /**
   * @description returns true if the current logged in user can archive (or restore) the page
   */
  get canCurrentUserArchivePage() {
    return this.isWorkspaceWriter && (this.isCurrentUserOwner || this.isWorkspaceAdmin);
  }

  /**
   * @description returns true if the current logged in user can delete the page. Only archived
   * pages can be deleted.
   */
  get canCurrentUserDeletePage() {
    return !!this.archived_at && this.canCurrentUserArchivePage;
  }

  /**
   * @description favorites are not supported for workspace pages
   */
  get canCurrentUserFavoritePage() {
    return false;
  }

  /**
   * @description workspace pages can't be moved to a project
   */
  get canCurrentUserMovePage() {
    return false;
  }

  /**
   * @description returns true if the page content can be edited
   */
  get isContentEditable() {
    const isArchived = !!this.archived_at;
    const isLocked = this.is_locked;
    return !isArchived && !isLocked && this.canCurrentUserEditPage;
  }

  getRedirectionLink = computedFn(() => {
    const { workspaceSlug } = this.rootStore.router;
    return `/${workspaceSlug}/pages/${this.id}`;
  });
}
