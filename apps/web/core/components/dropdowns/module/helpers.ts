/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * Returns the name a new module would get from the search query, or null when nothing should be created:
 * the trimmed query is empty, or a module with the same name (ignoring case) already exists.
 */
export const getCreatableModuleName = (query: string, existingNames: string[]): string | null => {
  const name = query.trim();
  if (!name) return null;
  const lowerName = name.toLowerCase();
  if (existingNames.some((existing) => existing.trim().toLowerCase() === lowerName)) return null;
  return name;
};

/**
 * Returns the dropdown value after a newly created module is selected:
 * appended to the current ids when multiple, otherwise it replaces the value.
 */
export const mergeCreatedModuleValue = (
  value: string[] | string | null | undefined,
  newId: string,
  multiple: boolean
): string[] | string => {
  if (!multiple) return newId;
  const current = Array.isArray(value) ? value : [];
  return current.includes(newId) ? current : [...current, newId];
};
