/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * Returns a new list without the module. It must not change the input, because the input is the issue's live
 * module_ids array and the store compares the old and new values to move the issue between groups.
 */
export const removeModuleId = (moduleIds: string[], moduleId: string): string[] =>
  moduleIds.filter((id) => id !== moduleId);
