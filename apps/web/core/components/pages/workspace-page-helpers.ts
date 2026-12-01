/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TWebhookConnectionQueryParams } from "@plane/types";

/**
 * Base path of a pages list: the project pages list when a project id is given,
 * the workspace pages list otherwise.
 */
export const getPagesListPath = (workspaceSlug: string, projectId?: string): string =>
  projectId ? `/${workspaceSlug}/projects/${projectId}/pages` : `/${workspaceSlug}/pages`;

/**
 * Live server connection params for a workspace page editor. Workspace pages have no project.
 */
export const getWorkspacePageConnectionParams = (workspaceSlug: string): TWebhookConnectionQueryParams => ({
  documentType: "workspace_page",
  workspaceSlug,
});
