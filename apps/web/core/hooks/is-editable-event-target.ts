/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * True when a keyboard event comes from a place where the user is typing (input, textarea, select or a
 * rich text editor), so page-level shortcuts such as list selection with the arrow keys must ignore it.
 */
export const isEditableEventTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  return !!target.closest('[contenteditable]:not([contenteditable="false"])');
};
