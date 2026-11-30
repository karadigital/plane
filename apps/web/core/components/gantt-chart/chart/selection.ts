/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * Selection (and the bulk move bar) only makes sense on timelines that enable it for work item blocks.
 * The modules timeline leaves enableSelection at false, so it never selects.
 */
export const isGanttSelectionDisabled = (
  isBulkOperationsEnabled: boolean,
  isEpic: boolean,
  enableSelection: boolean | ((blockId: string) => boolean)
): boolean => !isBulkOperationsEnabled || isEpic || enableSelection === false;
