# KARA-33: Bulk Move Work Items to a Cycle / Module — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user selects many work items in the List, Spreadsheet or Gantt layout. A bottom bar then lets them move all of them to a cycle or a module in one action, instead of one by one.

**Architecture:** Frontend only.

- **Selection already exists.** The selection checkboxes and the `MultipleSelectGroup`/`useMultipleSelectStore` selection already exist. They are switched off by `useBulkOperationStatus = () => false`, and the bar spot shows an "Upgrade to One" banner.
- **Change 1:** we turn selection on and replace the banner with our own `BulkMoveBar`.
- **Change 2:** the bar uses the existing issue-store actions, which already call the community-edition endpoints:
  - `addIssueToCycle`: `POST cycles/{id}/cycle-issues/`, many ids at once. The backend moves items out of their old cycle.
  - `removeCycleFromIssue`
  - `addIssuesToModule`: `POST modules/{id}/issues/`, many ids at once.
  - `removeIssuesFromModule`
- **Pure helpers decide what to change.** They work out which items need which call. Small executor functions run those calls against the store, so both can be unit-tested.
- **Not used:** the paid-edition `bulk-operation-issues` endpoint. It does not exist in this repo's API.

**Tech Stack:** React + MobX (`observer`), existing `CycleDropdown` / `ModuleDropdown` (single-select), `@plane/i18n`, `@plane/propel/toast`, Vitest (jsdom) + `@testing-library/react` in `apps/web`.

**Spec:** Plane work item KARA-33, "[Plane] Bulk moving work item to different cycle/module". The ticket says: "When I have many work items and need to move to different cycle/module, i have to move it 1 by 1." Decisions from the user (2026-11-30):

- **Module semantics:** "Add + move in module view".
  - Outside a module page, picking a module **adds** it to every selected item and keeps their other modules.
  - On a module page (`/modules/{moduleId}`), picking another module is a real **move**: add the target, remove the current module, and the items leave the list.
- **Layouts:** List + Spreadsheet + Gantt. These are the layouts that already have the hidden selection. Kanban and Calendar stay as they are.

**Branch:** `feature/KARA-33-bulk-move-cycle-module`, created from `feature/KARA-31-create-module-from-dropdown` (`a68a3eaf96`). So the KARA-31 "+ Add module" row works inside the bar too: a module created there is picked, and the move runs.

## Global Constraints

- Only project **ADMIN** and **MEMBER** can move. This matches `@allow_permission([ROLE.ADMIN, ROLE.MEMBER])` on the `CycleIssueViewSet.create`/`destroy` and `ModuleIssueViewSet` endpoints. Guests see the selection count, but the dropdowns are disabled.
- Cycles and modules belong to one project. If the selection spans more than one project (workspace views), the dropdowns are disabled and the bar shows the `bulk_operations.mixed_projects` text.
- Completed cycles cannot take new items: the backend returns 400 `{"error": "The Cycle has already been completed so no new issues can be added"}`. `CycleDropdown` already hides completed cycles. If it happens anyway, the error toast shows the backend `error` string.
- Picking "No cycle" removes the cycle from every selected item that has one. Picking "No module" removes **all** modules from every selected item. Items already in that state are skipped.
- No API call for items already in the target. A cycle move skips items whose `cycle_id === target`. A module add skips items that already have the target in `module_ids`.
- After a move succeeds: show a success toast with the moved count, then clear the selection. After a failure: show an error toast and keep the selection, so the user can try again.
- Epics keep selection off (the existing `isEpic` check stays).
- New UI text goes through i18n keys in `packages/i18n/src/locales/*/work-item.json` under `bulk_operations`, for all 19 locales. Use the `translate` skill.
- New files start with the repo's AGPL copyright header.
- The pre-commit hook runs `pnpm` (oxfmt + oxlint `--deny-warnings`) on every staged file. If `pnpm` is not on PATH, put a shim before it (`exec corepack pnpm "$@"`). Never use `--no-verify`.
- Before running vitest in a fresh worktree, run `corepack pnpm install` and `corepack pnpm turbo run build --filter='web^...'`. This lets `@plane/*` resolve.

## Review Focus

1. **Moving out of the current cycle page.** On `/cycles/A`, select items and pick cycle B. The items must leave the list. Cycle A's progress/stats must refresh, not only cycle B's. Today `addIssueToCycle` calls `fetchParentStats` only when the target is the current cycle. The executor fixes that (Task 2 test).
2. **Partial failure.** Picking "No cycle" or "No module" sends one request per item. If some fail, the successful ones stay done. The error toast says how many failed, and the selection stays. The executor uses `Promise.allSettled` (Task 2 test).
3. **Selection across projects** (a workspace/global view). The dropdowns are disabled with the mixed-projects hint, and no request is sent (Task 1 helper test + Task 3 render test).
4. **Target already set for every selected item.** No request is sent. An info toast says nothing changed, and the selection stays (Task 2 test: plan is empty, and the store is not called).
5. **Guest user.** The bar renders the count, but both dropdowns are disabled, so no move can start (Task 3 render test).

---

### Task 1: Pure planning helpers

**Files:**

- Create: `apps/web/core/components/issues/bulk-operations/helpers.ts`
- Test: `apps/web/tests/components/issues/bulk-operations/helpers.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type TBulkMoveIssue = { id: string; project_id: string | null; cycle_id: string | null; module_ids: string[] | null };

  export const getSelectionProjectId = (issues: TBulkMoveIssue[]): string | null;
  // the one project id shared by all issues; null when empty or mixed

  export type TCyclePlan = { addTo: { cycleId: string; issueIds: string[] } | null; removeIssueIds: string[] };
  export const planCycleMove = (issues: TBulkMoveIssue[], targetCycleId: string | null): TCyclePlan;
  // target set   -> addTo = items whose cycle_id !== target (null when none), removeIssueIds = []
  // target null  -> addTo = null, removeIssueIds = items with a cycle_id

  export type TModulePlan = { addTo: { moduleId: string; issueIds: string[] } | null; removeFrom: { moduleId: string; issueIds: string[] }[] };
  export const planModuleMove = (issues: TBulkMoveIssue[], targetModuleId: string | null, currentModuleId?: string): TModulePlan;
  // target set, no currentModuleId      -> addTo = items without target; removeFrom = []
  // target set, currentModuleId !== tgt -> addTo as above; removeFrom = [{ currentModuleId, items that have it }]
  // target === currentModuleId          -> empty plan
  // target null                         -> addTo = null; removeFrom = one entry per module id found, listing the items in it (sorted by moduleId)

  export const isEmptyPlan = (plan: TCyclePlan | TModulePlan): boolean;
  export const countPlannedIssues = (plan: TCyclePlan | TModulePlan): number; // unique issue ids touched
  ```

- [ ] **Step 1: Write the failing tests** (fixtures: `a` {project p1, cycle c1, modules [m1]}, `b` {p1, cycle null, modules [m1, m2]}, `c` {p1, cycle c2, modules []})

```ts
it("getSelectionProjectId returns the shared project", () => expect(getSelectionProjectId([a, b])).toBe("p1"));
it("getSelectionProjectId returns null for mixed projects or empty", () => {
  expect(getSelectionProjectId([a, { ...c, project_id: "p2" }])).toBeNull();
  expect(getSelectionProjectId([])).toBeNull();
});
it("planCycleMove skips items already in the target", () =>
  expect(planCycleMove([a, b, c], "c1")).toEqual({
    addTo: { cycleId: "c1", issueIds: ["b", "c"] },
    removeIssueIds: [],
  }));
it("planCycleMove with null removes only items that have a cycle", () =>
  expect(planCycleMove([a, b, c], null)).toEqual({ addTo: null, removeIssueIds: ["a", "c"] }));
it("planCycleMove is empty when all items are already in the target", () =>
  expect(isEmptyPlan(planCycleMove([a], "c1"))).toBe(true));
it("planModuleMove adds without removing outside a module page", () =>
  expect(planModuleMove([a, b, c], "m2")).toEqual({ addTo: { moduleId: "m2", issueIds: ["a", "c"] }, removeFrom: [] }));
it("planModuleMove moves out of the current module on a module page", () =>
  expect(planModuleMove([a, b], "m3", "m1")).toEqual({
    addTo: { moduleId: "m3", issueIds: ["a", "b"] },
    removeFrom: [{ moduleId: "m1", issueIds: ["a", "b"] }],
  }));
it("planModuleMove to the current module is empty", () =>
  expect(isEmptyPlan(planModuleMove([a], "m1", "m1"))).toBe(true));
it("planModuleMove with null removes every module", () =>
  expect(planModuleMove([a, b, c], null)).toEqual({
    addTo: null,
    removeFrom: [
      { moduleId: "m1", issueIds: ["a", "b"] },
      { moduleId: "m2", issueIds: ["b"] },
    ],
  }));
it("countPlannedIssues counts unique items", () =>
  expect(countPlannedIssues(planModuleMove([a, b], "m3", "m1"))).toBe(2));
```

- [ ] **Step 2: Run and check they fail**

Run: `corepack pnpm --filter=web exec vitest run tests/components/issues/bulk-operations/helpers.test.ts`
Expected: FAIL. `@/components/issues/bulk-operations/helpers` cannot be resolved.

- [ ] **Step 3: Implement the helpers in `helpers.ts`**

- [ ] **Step 4: Run and check they pass**

Same command. Expected: PASS (10 tests).

- [ ] **Step 5: Commit** `KARA-33 feat(web): add planning helpers for bulk cycle/module moves`

---

### Task 2: Executors that run a plan against the issue store

**Files:**

- Create: `apps/web/core/components/issues/bulk-operations/bulk-move.ts`
- Test: `apps/web/tests/components/issues/bulk-operations/bulk-move.test.ts`

**Interfaces:**

- Consumes: the `TCyclePlan`, `TModulePlan` and `countPlannedIssues` from Task 1. Also these methods of `IBaseIssuesStore` (`apps/web/core/store/issue/helpers/base-issues.store.ts`): `addIssueToCycle(ws, projectId, cycleId, issueIds, fetchAddedIssues?)`, `removeCycleFromIssue(ws, projectId, issueId)`, `addIssuesToModule(ws, projectId, moduleId, issueIds, fetchAddedIssues?)`, `removeIssuesFromModule(ws, projectId, moduleId, issueIds)`, and `fetchParentStats(ws, projectId, id?)`.
- Produces:
  ```ts
  export type TBulkMoveStore = Pick<IBaseIssuesStore, "addIssueToCycle" | "removeCycleFromIssue" | "addIssuesToModule" | "removeIssuesFromModule"> & {
    fetchParentStats: (workspaceSlug: string, projectId?: string, id?: string) => void;
  };
  export type TBulkMoveResult = { moved: number; failed: number; error?: string };
  export const runCycleMove = (store: TBulkMoveStore, ws: string, projectId: string, plan: TCyclePlan, currentCycleId?: string): Promise<TBulkMoveResult>;
  export const runModuleMove = (store: TBulkMoveStore, ws: string, projectId: string, plan: TModulePlan): Promise<TBulkMoveResult>;
  ```

**Behavior:**

- `runCycleMove`:
  - When `addTo` is set, make one `addIssueToCycle(ws, projectId, cycleId, issueIds, false)` call. `moved` is the number of ids.
  - Then, if `currentCycleId` is set and is not the target, call `fetchParentStats(ws, projectId, currentCycleId)`. This refreshes the cycle the items left (Review Focus 1).
  - `removeIssueIds` runs through `Promise.allSettled` over `removeCycleFromIssue`.
- `runModuleMove`:
  - `addTo` is one `addIssuesToModule(..., false)` call, made first. If it throws, return `{ moved: 0, failed: n, error }` without removing anything. Do not take items out of the current module when the add failed.
  - Then each `removeFrom` entry is one `removeIssuesFromModule` call, run through `Promise.allSettled`.
- Counting and errors:
  - `failed` counts unique issue ids in rejected calls. `moved` is `countPlannedIssues(plan) - failed`.
  - `error` is the first rejection's `error ?? detail ?? undefined`.
  - A rejected single `addTo` call means every id in it failed.
- `fetchAddedIssues` is `false` because the items are already loaded in the store, so there is no need to fetch them again.

- [ ] **Step 1: Write the failing tests** with a fake store (`vi.fn()` for each method, resolving by default):

```ts
it("moves to a cycle in one call and refreshes the cycle the items left", async () => {
  const r = await runCycleMove(
    store,
    "ws",
    "p1",
    { addTo: { cycleId: "c2", issueIds: ["a", "b"] }, removeIssueIds: [] },
    "c1"
  );
  expect(store.addIssueToCycle).toHaveBeenCalledWith("ws", "p1", "c2", ["a", "b"], false);
  expect(store.fetchParentStats).toHaveBeenCalledWith("ws", "p1", "c1");
  expect(r).toEqual({ moved: 2, failed: 0 });
});
it("removes cycles one by one and reports partial failure", async () => {
  store.removeCycleFromIssue.mockImplementation((_w, _p, id) =>
    id === "b" ? Promise.reject({ error: "nope" }) : Promise.resolve()
  );
  const r = await runCycleMove(store, "ws", "p1", { addTo: null, removeIssueIds: ["a", "b"] });
  expect(r).toEqual({ moved: 1, failed: 1, error: "nope" });
});
it("reports the backend error when the target cycle is completed", async () => {
  store.addIssueToCycle.mockRejectedValue({
    error: "The Cycle has already been completed so no new issues can be added",
  });
  const r = await runCycleMove(store, "ws", "p1", { addTo: { cycleId: "c9", issueIds: ["a"] }, removeIssueIds: [] });
  expect(r).toEqual({
    moved: 0,
    failed: 1,
    error: "The Cycle has already been completed so no new issues can be added",
  });
});
it("adds to the target module before removing from the current one", async () => {
  const order: string[] = [];
  store.addIssuesToModule.mockImplementation(async () => void order.push("add"));
  store.removeIssuesFromModule.mockImplementation(async () => void order.push("remove"));
  await runModuleMove(store, "ws", "p1", {
    addTo: { moduleId: "m3", issueIds: ["a"] },
    removeFrom: [{ moduleId: "m1", issueIds: ["a"] }],
  });
  expect(order).toEqual(["add", "remove"]);
  expect(store.addIssuesToModule).toHaveBeenCalledWith("ws", "p1", "m3", ["a"], false);
});
it("does not remove from the current module when adding fails", async () => {
  store.addIssuesToModule.mockRejectedValue({ detail: "x" });
  const r = await runModuleMove(store, "ws", "p1", {
    addTo: { moduleId: "m3", issueIds: ["a"] },
    removeFrom: [{ moduleId: "m1", issueIds: ["a"] }],
  });
  expect(store.removeIssuesFromModule).not.toHaveBeenCalled();
  expect(r).toEqual({ moved: 0, failed: 1, error: "x" });
});
it("does nothing for an empty plan", async () => {
  const r = await runModuleMove(store, "ws", "p1", { addTo: null, removeFrom: [] });
  expect(r).toEqual({ moved: 0, failed: 0 });
  expect(store.addIssuesToModule).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run and check they fail**

Run: `corepack pnpm --filter=web exec vitest run tests/components/issues/bulk-operations/bulk-move.test.ts`
Expected: FAIL, because the module cannot be resolved.

- [ ] **Step 3: Implement `runCycleMove` and `runModuleMove`**

- [ ] **Step 4: Run and check they pass**

Expected: PASS (6 tests).

- [ ] **Step 5: Commit** `KARA-33 feat(web): run bulk cycle/module moves against the issue store`

---

### Task 3: `BulkMoveBar` UI, switch selection on, i18n

**Files:**

- Create: `apps/web/core/components/issues/bulk-operations/bulk-move-bar.tsx`
- Modify: `apps/web/core/components/issues/bulk-operations/root.tsx` (render `BulkMoveBar` instead of `BulkOperationsUpgradeBanner`)
- Delete: `apps/web/core/components/issues/bulk-operations/upgrade-banner.tsx` (nothing else imports it; check with grep)
- Modify: `apps/web/core/hooks/use-bulk-operation-status.ts` (`() => true`)
- Modify: `packages/i18n/src/locales/*/work-item.json` (all 19 locales)
- Test: `apps/web/tests/components/issues/bulk-operations/bulk-move-bar.test.tsx`

**Interfaces:**

- Consumes: Task 1 (`TBulkMoveIssue`, `getSelectionProjectId`, `planCycleMove`, `planModuleMove`, `isEmptyPlan`) and Task 2 (`runCycleMove`, `runModuleMove`, `TBulkMoveStore`).
- Produces: `BulkMoveBar` (observer) with these props:
  ```ts
  type Props = {
    className?: string;
    selectedIssueIds: string[];
    onClearSelection: () => void;
  };
  ```
  Inside, it reads:
  - `workspaceSlug`, `cycleId`, `moduleId` from `useParams()`
  - `storeType` from `useIssueStoreType()`
  - `{ issues, issueMap }` from `useIssues(storeType)`. Cast `issues` to `TBulkMoveStore`.
  - `allowPermissions` from `useUserPermissions()`
- `root.tsx` passes `selectedIssueIds={selectedEntityIds}` and `onClearSelection={selectionHelpers.handleClearSelection}`. It keeps the existing `isSelectionActive` / `isSelectionDisabled` early return.
- New i18n keys in `work-item.json` → `bulk_operations`:
  - `"selected": "{count, plural, one {# work item selected} other {# work items selected}}"`
  - `"clear": "Clear selection"`
  - `"move_to_cycle": "Move to cycle"`
  - `"move_to_module": "Move to module"`
  - `"mixed_projects": "Select work items from one project to move them"`
  - `"no_changes": "The selected work items are already there"`
  - `"move_success": "{count, plural, one {# work item moved} other {# work items moved}}"`
  - `"move_failed": "{count, plural, one {# work item could not be moved} other {# work items could not be moved}}"`
  - Indonesian (`id`), for example: `"{count, plural, one {# item kerja dipilih} other {# item kerja dipilih}}"`.
  - Translate the other locales with the `translate` skill. Follow the CLDR plural forms (ru/ua/pl/cs/sk use four forms, fr/it/pt-BR use `one, many, other`, ro uses `one, few, other`).

**Behavior:**

- Layout: the same sticky footer spot as the banner (`sticky bottom-0 left-0 z-[2]`). From left to right:
  - the `bulk_operations.selected` count
  - `CycleDropdown` with `value={null}`, `buttonVariant="border-with-text"`, `placeholder={t("bulk_operations.move_to_cycle")}`, `projectId={selectionProjectId}`, and `canRemoveCycle`, so "No cycle" is offered
  - `ModuleDropdown` with `multiple={false}`, `value={null}`, the same variant, and `placeholder={t("bulk_operations.move_to_module")}`
  - a "Clear selection" text button that calls `onClearSelection`
- `issues` = `selectedIssueIds.map(id => issueMap[id]).filter(Boolean)`, mapped to `TBulkMoveIssue`. `selectionProjectId = getSelectionProjectId(issues)`.
- The dropdowns are disabled when:
  - `!selectionProjectId`. Show `mixed_projects` text in place of the dropdowns when the selection is not empty.
  - or the user is not ADMIN/MEMBER on that project, checked with `allowPermissions([EUserPermissions.ADMIN, EUserPermissions.MEMBER], EUserPermissionsLevel.PROJECT, workspaceSlug, selectionProjectId)`.
  - or a move is running (`isMoving` state).
- On a cycle change (`val: string | null`):
  1. `plan = planCycleMove(issues, val)`.
  2. If the plan is empty, show an INFO toast (`no_changes`) and return.
  3. `result = await runCycleMove(store, ws, projectId, plan, cycleId?.toString())`.
- On a module change: the same with `planModuleMove(issues, val, moduleId?.toString())` and `runModuleMove`.
- Toasts after a run:
  - `failed === 0`: SUCCESS toast `move_success` with `count: moved`, then call `onClearSelection()`.
  - Otherwise: ERROR toast. Title is `move_failed` with `count: failed`. Message is `result.error ?? t("common.error.message")`. Keep the selection.

- [ ] **Step 1: Write the failing render tests**

Mock these modules with `vi.mock`:

- `next/navigation` (`useParams` → `{ workspaceSlug: "ws" }`)
- `@/hooks/use-issue-layout-store` (`useIssueStoreType` → `"PROJECT"`)
- `@/hooks/store/use-issues` (`useIssues` → `{ issues: fakeStore, issueMap }`)
- `@/hooks/store/user` (`useUserPermissions` → `{ allowPermissions: () => allowed }`)
- `@plane/i18n`, using the same `t` stub as the KARA-31 tests, extended to render `count`
- `@plane/propel/toast` (`setToast: vi.fn()`, `TOAST_TYPE` with `SUCCESS`, `ERROR` and `INFO`)
- `@/components/dropdowns/cycle`: a stub that renders `<button disabled={disabled} onClick={() => onChange("c2")}>cycle</button>`
- `@/components/dropdowns/module/dropdown`: the same with `"m3"`

```tsx
it("shows the selected count", ...);                    // "bulk_operations.selected:2" (count rendered by the t stub)
it("moves the selection to a cycle and clears it", ...) // click "cycle" -> fakeStore.addIssueToCycle called with ("ws","p1","c2",[ids not in c2],false); setToast SUCCESS; onClearSelection called
it("disables moving for a selection across projects", ...) // issueMap items in p1 and p2 -> both stub buttons disabled, "bulk_operations.mixed_projects" visible
it("disables moving for a guest", ...)                  // allowed=false -> both buttons disabled
it("keeps the selection when the move fails", ...)      // addIssueToCycle rejects {error:"boom"} -> setToast ERROR with message "boom"; onClearSelection not called
```

- [ ] **Step 2: Run and check they fail**

Run: `corepack pnpm --filter=web exec vitest run tests/components/issues/bulk-operations/bulk-move-bar.test.tsx`
Expected: FAIL, because `bulk-move-bar` cannot be resolved.

- [ ] **Step 3: Implement `bulk-move-bar.tsx`, update `root.tsx`, delete `upgrade-banner.tsx`, switch `useBulkOperationStatus` to `true`**

- [ ] **Step 4: Add the i18n keys to all 19 `work-item.json` files** (load the `translate` skill first)

Then run `corepack pnpm --filter @plane/i18n run sync:check`. Expected: no missing `bulk_operations.*` keys. The pre-existing auto_report gaps from KARA-107 are out of scope.

- [ ] **Step 5: Run the folder and the whole web suite**

Run: `corepack pnpm --filter=web exec vitest run`
Expected: all PASS, including the KARA-31 module dropdown tests.

- [ ] **Step 6: Types and lint**

Run: `corepack pnpm turbo run check:types --filter=web` and `corepack pnpm exec oxlint --deny-warnings apps/web/core/components/issues/bulk-operations apps/web/core/hooks/use-bulk-operation-status.ts apps/web/tests/components/issues`
Expected: no errors, 0 warnings.

- [ ] **Step 7: Manual check** (`pnpm dev` + API stack, if available; otherwise record it as not run)

As a project MEMBER:

- (a) Project list layout: tick 3 items and pick a cycle. All 3 show the cycle, and the selection clears.
- (b) On cycle A's page: tick 2 and pick cycle B. They leave the list, and A's progress updates.
- (c) On module M1's page: tick 2 and pick M2. They leave M1 and appear in M2.
- (d) Project spreadsheet: tick 2 and pick "No module". Their modules are cleared.
- (e) Workspace view: tick items from 2 projects. The dropdowns are disabled and the hint shows.
- (f) In the bar's module dropdown, type a new name and click "+ Add". The module is created (KARA-31), and the items move into it.

As a GUEST: the dropdowns are disabled.

- [ ] **Step 8: Commit** `KARA-33 feat(web): bulk move selected work items to a cycle or module`
