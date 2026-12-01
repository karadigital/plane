/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * Whether a cycle's dates can be changed in the UI: by project admins/members, on any non-archived
 * cycle — finished ones included, so they can be reopened or corrected. The API allows only date
 * (and sort order) changes on a finished cycle.
 */
export const canEditCycleDates = (args: { isEditingAllowed: boolean; isArchived: boolean }): boolean =>
  args.isEditingAllowed && !args.isArchived;
