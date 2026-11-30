# KARA-31: Create a Module from the Module Dropdown — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user can type a new module name in the module dropdown of a work item and create the module right there.
The new module is then added to the work item. This works the same way as Labels.

**Architecture:** This is frontend only. The API (`POST .../modules/`, open to ADMIN and MEMBER) and the store
(`useModule().createModule`) already exist. `ModuleDropdown` creates the module and checks permission.
`ModuleDropdownBase` adds the new id to the value (multi-select) or replaces it (single-select).
`ModuleOptions` shows a `+ Add "<name>" to modules` row. Two small pure helpers hold the logic, so it can be
unit-tested. Every place that uses `ModuleDropdown` gets the feature: the issue detail sidebar, list/kanban
properties, the spreadsheet column, the issue create modal, the intake create modal, and workspace drafts.

**Tech Stack:** React + MobX (`observer`), `@headlessui/react` Combobox, `@plane/i18n`, `@plane/propel/toast`,
Vitest (jsdom) + `@testing-library/react` in `apps/web`.

**Spec:** Plane work item KARA-31, "[Plane] Enable to add new module". The request is: "Increase accessibility
to create modules not only in the Modules menu, but also when selecting modules, similar to Labels."
The reference behavior is `apps/web/core/components/issues/issue-detail/label/select/label-select.tsx`.

**Branch:** `feature/KARA-31-create-module-from-dropdown` (from `master`; use the `branch-name` skill).

## Global Constraints

- Only project **ADMIN** and **MEMBER** can create a module. This matches `@allow_permission([ROLE.ADMIN, ROLE.MEMBER])` on `ModuleViewSet.create`. Guests never see the create row.
- The create payload is `{ name }` only. The name is the search text with spaces trimmed. Status and dates use the backend defaults.
- Module names are unique per project (`module_unique_name_project_when_deleted_at_null`). The backend returns 400 `{"error": "Module with this name already exists"}` for a duplicate.
- Do not show the create row when the trimmed query matches an existing module name exactly, ignoring case.
- New UI text goes through i18n keys in `packages/i18n/src/locales/*/module.json` for all 19 locales. Use the `translate` skill. Do not repeat the label component's `{/* TODO: Translate here */}`.
- Each new file starts with the repo's AGPL copyright header, copied from any neighboring file.
- Run `pnpm check` before the final commit (format, lint, types).

## Review Focus

1. **Duplicate of an archived module.** Archived modules are hidden from the list, so the create row shows. The backend then rejects the name. The user must see an error toast with the backend message, and no module is selected. This is covered by Task 3's error path.
2. **Whitespace-only or padded query** (`"   "`, `"  Sprint 1 "`). Whitespace only gives no create row. A padded name is trimmed before the duplicate check and before the create call. Tested in Task 1.
3. **Case-only difference** (`"sprint 1"` when `"Sprint 1"` exists). No create row is shown, because two modules that differ only in case are confusing. Tested in Task 1.
4. **Single-select dropdown** (`multiple: false`). Every current `ModuleDropdown` caller is multi-select, but the component's type allows single-select. In that case the new id replaces the value, and the dropdown closes. In multi-select, the new id is appended and the dropdown stays open. Tested in Task 1 (`mergeCreatedModuleValue`).
5. **Double submit** (Enter pressed twice, or a click while the request is running). Only one create request is sent. The row shows a loader while `submitting` is true. Tested in Task 2.

---

### Task 1: Pure helpers for the create row and value merge

**Files:**
- Create: `apps/web/core/components/dropdowns/module/helpers.ts`
- Test: `apps/web/tests/components/dropdowns/module/helpers.test.ts`

**Interfaces:**
- Produces:
  - `getCreatableModuleName(query: string, existingNames: string[]): string | null` returns the trimmed name, or `null` when the trimmed query is empty or matches an existing name exactly (case-insensitive).
  - `mergeCreatedModuleValue(value: string[] | string | null | undefined, newId: string, multiple: boolean): string[] | string` returns `[...value, newId]` (no duplicate) when `multiple` is true, and `newId` when it is false.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { getCreatableModuleName, mergeCreatedModuleValue } from "@/components/dropdowns/module/helpers";

describe("getCreatableModuleName", () => {
  it("returns the trimmed name when no module matches", () => {
    expect(getCreatableModuleName("  Sprint 3 ", ["Sprint 1"])).toBe("Sprint 3");
  });
  it("returns null for an empty or whitespace-only query", () => {
    expect(getCreatableModuleName("", [])).toBeNull();
    expect(getCreatableModuleName("   ", [])).toBeNull();
  });
  it("returns null when a module has the same name ignoring case", () => {
    expect(getCreatableModuleName("sprint 1", ["Sprint 1"])).toBeNull();
    expect(getCreatableModuleName(" Sprint 1 ", ["Sprint 1"])).toBeNull();
  });
  it("still allows a name that only partly matches", () => {
    expect(getCreatableModuleName("Sprint", ["Sprint 1"])).toBe("Sprint");
  });
});

describe("mergeCreatedModuleValue", () => {
  it("appends to the current ids when multiple", () => {
    expect(mergeCreatedModuleValue(["a"], "b", true)).toEqual(["a", "b"]);
  });
  it("starts a list from null when multiple", () => {
    expect(mergeCreatedModuleValue(null, "b", true)).toEqual(["b"]);
  });
  it("does not add the same id twice", () => {
    expect(mergeCreatedModuleValue(["b"], "b", true)).toEqual(["b"]);
  });
  it("replaces the value when single", () => {
    expect(mergeCreatedModuleValue("a", "b", false)).toBe("b");
  });
});
```

- [ ] **Step 2: Run the tests and check they fail**

Run: `pnpm --filter=web test -- tests/components/dropdowns/module/helpers.test.ts`
Expected: FAIL, because the module `@/components/dropdowns/module/helpers` cannot be resolved.

- [ ] **Step 3: Implement both functions in `helpers.ts`**

- [ ] **Step 4: Run the tests and check they pass**

Run: `pnpm --filter=web test -- tests/components/dropdowns/module/helpers.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/core/components/dropdowns/module/helpers.ts apps/web/tests/components/dropdowns/module/helpers.test.ts
git commit -m "KARA-31 feat(web): add helpers for creating a module from the dropdown"
```

---

### Task 2: "Add module" row in `ModuleOptions` + i18n keys

**Files:**
- Modify: `apps/web/core/components/dropdowns/module/module-options.tsx`
- Modify: `packages/i18n/src/locales/*/module.json` (all 19 locales)
- Test: `apps/web/tests/components/dropdowns/module/module-options.test.tsx`

**Interfaces:**
- Consumes: `getCreatableModuleName` (Task 1).
- Produces: two new optional props on `ModuleOptions`:
  - `onCreateModule?: (name: string) => Promise<void>`. If it is missing, the create row is never shown.
  - (no separate permission prop: the parent passes `onCreateModule` only when the user is allowed to create.)
- New i18n keys in `module.json`, under `module`:
  - `"create_option": "Add \"{name}\" to modules"`
  - `"create_failed": "Module could not be created. Please try again."`
  - Indonesian (`id`): `"Tambah \"{name}\" ke modul"` and `"Modul gagal dibuat. Silakan coba lagi."`
  - Other locales: use the `translate` skill.

**Behavior:**
- `creatableName = getCreatableModuleName(query, moduleIds.map(id => getModuleById(id)?.name ?? ""))`.
- When `onCreateModule && creatableName`, render a plain `<button type="button">` row (not a `Combobox.Option`) **below** the filtered options. Show it even when some options match. Its text is `+ ` plus `t("module.create_option", { name: creatableName })`. While `submitting`, it shows the lucide `Loader` with `spin` class instead, and it is disabled.
- When the list is empty and the create row shows, hide the "no matching results" text.
- Enter in the search input when `filteredOptions` is empty and `creatableName` is not null: call `e.preventDefault(); e.stopPropagation()`, then create. When options are showing, Enter keeps the Combobox's normal behavior (it selects the active option).
- `handleCreate(name)`: if `submitting`, return. Otherwise set `submitting = true`, `await onCreateModule(name)`, then `setQuery("")`. Set `submitting = false` in a `finally` block.

- [ ] **Step 1: Write the failing component tests**

Render `<Combobox value={[]} onChange={() => {}} multiple><ModuleOptions … /></Combobox>` with
`vi.mock("@plane/i18n", () => ({ useTranslation: () => ({ t: (k: string, p?: { name?: string }) => (p?.name ? `${k}:${p.name}` : k) }) }))`.
Use the fixtures `getModuleById` → `{ id: "m1", name: "Sprint 1" }`, `moduleIds: ["m1"]`, `multiple: true`, `isOpen: true`, `placement: undefined`, `referenceElement: null`.

```tsx
it("shows the create row for a new name and calls onCreateModule with the trimmed name", async () => {
  const onCreateModule = vi.fn().mockResolvedValue(undefined);
  render(/* …with onCreateModule */);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: " Sprint 2 " } });
  fireEvent.click(screen.getByText("module.create_option:Sprint 2", { exact: false }));
  await waitFor(() => expect(onCreateModule).toHaveBeenCalledWith("Sprint 2"));
});

it("hides the create row when the name already exists (case-insensitive)", () => {
  render(/* …with onCreateModule */);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "sprint 1" } });
  expect(screen.queryByText("module.create_option", { exact: false })).toBeNull();
});

it("never shows the create row without onCreateModule", () => {
  render(/* …without onCreateModule */);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "New" } });
  expect(screen.queryByText("module.create_option", { exact: false })).toBeNull();
  expect(screen.getByText("common.search.no_matching_results")).toBeTruthy();
});

it("creates on Enter when no option matches, and only once while submitting", async () => {
  let resolve!: () => void;
  const onCreateModule = vi.fn(() => new Promise<void>((r) => (resolve = r)));
  render(/* …with onCreateModule */);
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "Brand new" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onCreateModule).toHaveBeenCalledTimes(1);
  resolve();
});
```

If `@testing-library/react` is not installed yet, run `pnpm install` at the repo root first.
It is already in `apps/web/package.json`.

- [ ] **Step 2: Run and check they fail**

Run: `pnpm --filter=web test -- tests/components/dropdowns/module/module-options.test.tsx`
Expected: FAIL. The create row is not found, and `onCreateModule` is not called.

- [ ] **Step 3: Implement the behavior above in `module-options.tsx`**

- [ ] **Step 4: Add the two i18n keys to every `packages/i18n/src/locales/*/module.json`**

Load the `translate` skill first. Use the `en`/`id` strings above. Keep `{name}` and the escaped quotes in every locale.

- [ ] **Step 5: Run and check they pass**

Run: `pnpm --filter=web test -- tests/components/dropdowns/module/`
Expected: PASS (helpers + module-options).

- [ ] **Step 6: Commit**

```bash
git add apps/web/core/components/dropdowns/module/module-options.tsx apps/web/tests/components/dropdowns/module/module-options.test.tsx packages/i18n/src/locales
git commit -m "KARA-31 feat(web): show an add-module row in the module dropdown"
```

---

### Task 3: Wire creation through `ModuleDropdownBase` and `ModuleDropdown`

**Files:**
- Modify: `apps/web/core/components/dropdowns/module/base.tsx`
- Modify: `apps/web/core/components/dropdowns/module/dropdown.tsx`

**Interfaces:**
- Consumes: `mergeCreatedModuleValue` (Task 1), `ModuleOptions.onCreateModule` (Task 2), and `useModule().createModule(workspaceSlug, projectId, data: Partial<IModule>): Promise<IModule>`.
- Produces:
  - `ModuleDropdownBase` has a new optional prop `onCreateModule?: (name: string) => Promise<string | undefined>`. It returns the new module id, or `undefined` on failure.
  - `ModuleDropdown` has a new optional prop `allowCreate?: boolean` (default `true`). Any caller can turn creation off. No existing caller needs to change.

**Behavior:**
- `ModuleDropdown`:
  - `canCreate = allowCreate && !!projectId && !!workspaceSlug && allowPermissions([EUserPermissions.ADMIN, EUserPermissions.MEMBER], EUserPermissionsLevel.PROJECT, workspaceSlug.toString(), projectId)`. Import `allowPermissions` from `useUserPermissions` (`@/hooks/store/user`) and the enums from `@plane/constants`, as in `module-list-item-action.tsx`.
  - `handleCreateModule(name)` calls `createModule(workspaceSlug, projectId, { name })` and returns `res.id`. On error, it calls `setToast({ type: TOAST_TYPE.ERROR, title: t("common.error.label"), message: err?.error ?? err?.detail ?? t("module.create_failed") })` and returns `undefined`. `common.error.label` already exists ("Error!").
  - Pass `onCreateModule={canCreate ? handleCreateModule : undefined}` to the base.
- `ModuleDropdownBase` wraps the prop for `ModuleOptions`: `async (name) => { const id = await onCreateModule(name); if (!id) return; onChange(mergeCreatedModuleValue(value, id, multiple)); if (!multiple) handleClose(); }`. Cast `onChange` the same way `dropdownOnChange` already does.
- The store's `createModule` already adds the module to `moduleMap`, so it appears in `getProjectModuleIds` right away.

- [ ] **Step 1: Implement the props and wiring above**

- [ ] **Step 2: Type-check and lint**

Run: `pnpm turbo run check:types check:lint --filter=web`
Expected: no errors.

- [ ] **Step 3: Run the web tests**

Run: `pnpm --filter=web test`
Expected: all PASS.

- [ ] **Step 4: Manual check in the running app** (`pnpm dev`, web on :3000, with the `run` skill if useful)

As a project MEMBER:
- (a) In the issue detail sidebar, type `KARA31 test` in Modules and click the add row. The module is created and checked, and the dropdown stays open.
- (b) Type `kara31 TEST`. No add row is shown.
- (c) Archive that module, then type `KARA31 test` again and press Enter. An error toast says "Module with this name already exists", and nothing is selected.
- (d) In the create-work-item modal, add a new module the same way. It shows on the created work item.
- (e) In list layout properties, add one from the module property.

As a project GUEST, the add row never appears.

- [ ] **Step 5: Full check and commit**

```bash
pnpm check
git add apps/web/core/components/dropdowns/module/base.tsx apps/web/core/components/dropdowns/module/dropdown.tsx
git commit -m "KARA-31 feat(web): create a module from the module dropdown"
```
