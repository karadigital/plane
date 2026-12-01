# KARA-222: Edit Dates of Finished Cycles and Allow Backdating — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project admin or member can change the start/end dates of a cycle after it has finished. They can also pick dates in the past, both when creating or editing a cycle and when changing a finished one.

**Architecture:** The backend already supports both cases:

- `CycleViewSet.partial_update` lets a completed cycle change only `start_date`, `end_date` and `sort_order` (commit `3c60fdbf50`, tests in `apps/api/plane/tests/contract/app/test_completed_cycle_update.py`).
- `create` and `CycleWriteSerializer` accept past dates (they only check that start ≤ end and that both are set or both are null). `CycleDateCheckEndpoint` only checks for overlaps.

What blocks users today is the web app:

- **`minDate={new Date()}`** on the cycle date pickers, in `core/components/cycles/form.tsx:161` (create/edit modal) and `core/components/cycles/analytics-sidebar/sidebar-header.tsx:162` (detail sidebar).
- **`disabled={… || isCompleted}`** on the sidebar date picker (`sidebar-header.tsx:189`).

This plan pins the backend behaviour with tests and opens up the two pickers.

**Tech Stack:** Django/DRF (pytest in Docker), React + react-hook-form (`apps/web`, vitest + testing-library).

**Spec:** Plane work item KARA-222, "[Plane] Enable to edit cycle period date eventhough cycle is finished, enable backdate as well". It has no description. Read as two requirements:

- (a) the dates of a finished cycle are editable;
- (b) past dates can be chosen.

**Branch:** `feature/KARA-222-edit-cycle-dates`, from `master` (`49ef7dd0af`).

## Global Constraints

- **Finished cycles: dates only.**
  - Only the dates of a finished (`completed`) cycle become editable, and only in the detail sidebar's date range, which already sends just `{ start_date, end_date }`.
  - The "Edit" menu item stays hidden for completed cycles (`components/common/quick-actions-helper.tsx:76`). The backend rejects every other field on a completed cycle, and the modal sends the whole form.
- **Archived cycles stay read-only.** The backend returns 400 "Archived cycle cannot be updated".
- **Permission is unchanged:** editing needs project ADMIN/MEMBER (`isEditingAllowed`).
- **No `minDate` on the cycle date pickers** in `form.tsx` and `sidebar-header.tsx`. Users can pick any past or future date. The existing checks stay as they are:
  - start ≤ end, enforced by the date range picker and the serializer;
  - no overlap with other cycles, via `cycleDateCheck` (`/cycles/date-check/`), which the sidebar already calls before saving.
- **The cycle list row's date range** (`list/cycle-list-item-action.tsx:238`) is display-only (`disabled`). Remove its `minDate` too, for consistency, but leave it disabled.
- **Status follows the dates.** A cycle reopened by moving `end_date` into the future becomes current or upcoming again. That is computed server-side and is existing behaviour, so it needs no web change.
- **Tooling:**
  - Backend tests run in Docker: `docker compose -f docker-compose-test.yml run --rm api-tests pytest <path>`.
  - Web: `corepack pnpm --filter=web exec vitest run`.
  - Run `corepack pnpm` or the PATH shim so the pre-commit hook runs. Never `--no-verify`.
  - Re-run types after commits.

## Review Focus

1. **Moving a finished cycle's dates further into the past** (the end date stays in the past). The API returns 200, and the cycle stays completed (Task 1 test).
2. **Creating a cycle entirely in the past** returns 201. Creating one that overlaps another is still refused by the date check (Task 1 test).
3. **Changing a finished cycle's name together with its dates** is still 400, so only dates can change (already covered by `test_completed_cycle_update.py`; Task 1 re-runs it).
4. **Archived finished cycle:** the sidebar date picker stays disabled (Task 2 test).
5. **Guest or viewer** (`isEditingAllowed` false): the sidebar date picker stays disabled, even on an active cycle (Task 2 test).

---

### Task 1: Pin the backend behaviour

**Files:**

- Modify: `apps/api/plane/tests/contract/app/test_completed_cycle_update.py`, adding tests and reusing its fixtures (`completed_cycle`, `ENDPOINTS`, `_url`, `session_client`)
- Create: `apps/api/plane/tests/contract/app/test_cycle_backdate.py`, unless a cycle create test file already exists under `tests/contract/app`; if one does, add the tests there.

**Interfaces:** none (tests only).

- [ ] **Step 1: Write the tests.**

```python
# test_completed_cycle_update.py
@pytest.mark.parametrize("client_fixture,url_template", ENDPOINTS)
def test_can_move_dates_further_into_the_past(...):  # PATCH {start_date: today-30d, end_date: today-20d} -> 200; cycle.end_date < now

# test_cycle_backdate.py (session_client, project member admin)
def test_create_cycle_in_the_past(...):  # POST /api/workspaces/<slug>/projects/<id>/cycles/ {name, start_date: today-14d, end_date: today-7d} -> 201
def test_date_check_refuses_overlap_in_the_past(...):  # existing past cycle; POST .../cycles/date-check/ with overlapping past range -> 200 with body["status"] is False (the endpoint answers 200 either way)
def test_date_check_accepts_free_past_range(...):  # non-overlapping past range -> 200 {"status": True}
```

- [ ] **Step 2: Run** `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/app/test_completed_cycle_update.py plane/tests/contract/app/test_cycle_backdate.py -v`.
  - Expected: PASS, because these pin existing behaviour.
  - To prove they can fail, temporarily add `start_date >= today` validation to `CycleWriteSerializer.validate`, watch `test_create_cycle_in_the_past` fail, then revert. Record the check in the ledger.
  - If Docker is unavailable, record it as not run.
- [ ] **Step 3: Commit** `KARA-222 test(api): pin editing finished cycles and backdated cycles`.

---

### Task 2: Open the date pickers in the web app

**Files:**

- Create: `apps/web/core/components/cycles/cycle-date-rules.ts`
- Modify: `apps/web/core/components/cycles/analytics-sidebar/sidebar-header.tsx` (no `minDate`; `disabled={!canEditCycleDates({ isEditingAllowed, isArchived })}`)
- Modify: `apps/web/core/components/cycles/form.tsx` (no `minDate`)
- Modify: `apps/web/core/components/cycles/list/cycle-list-item-action.tsx` (no `minDate`; stays `disabled`)
- Test: `apps/web/tests/components/cycles/cycle-date-rules.test.ts`

**Interfaces:**

- Produces:

  ```ts
  /** Dates of any non-archived cycle, finished ones included, are editable by project admins/members. */
  export const canEditCycleDates = (args: { isEditingAllowed: boolean; isArchived: boolean }): boolean;
  ```

- [ ] **Step 1: Write the failing test.**

```ts
it("allows editing dates of a finished cycle", () =>
  expect(canEditCycleDates({ isEditingAllowed: true, isArchived: false })).toBe(true));
it("keeps archived cycles read-only", () =>
  expect(canEditCycleDates({ isEditingAllowed: true, isArchived: true })).toBe(false));
it("keeps dates read-only without edit permission", () =>
  expect(canEditCycleDates({ isEditingAllowed: false, isArchived: false })).toBe(false));
```

- [ ] **Step 2: Run** `corepack pnpm --filter=web exec vitest run tests/components/cycles`. Expected: FAIL, because the module is missing.
- [ ] **Step 3: Implement the helper and update the three components.** In `sidebar-header.tsx`, `isCompleted` is still used elsewhere in the file. Only remove it from the date picker's `disabled`.
- [ ] **Step 4: Run** the full web suite, `corepack pnpm turbo run check:types --filter=web`, and `corepack pnpm exec oxlint --deny-warnings` on the changed files. Expected: pass.
- [ ] **Step 5: Manual check** (if a full stack is available; otherwise record it as not run):
  - (a) Open a finished cycle's detail sidebar and change its dates to a later end date. The cycle becomes current again.
  - (b) Change the dates of a finished cycle to other past dates. It saves, and the cycle stays completed.
  - (c) Create a new cycle with past dates. It saves.
  - (d) Pick a range that overlaps another cycle. The existing "dates overlap" error shows.
  - (e) In an archived cycle, the date picker is disabled.
- [ ] **Step 6: Commit** `KARA-222 feat(web): edit finished cycle dates and allow past dates`.
