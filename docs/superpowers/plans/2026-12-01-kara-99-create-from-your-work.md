# KARA-99: Add a Work Item from "Your work" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a member's "Your work" page (`/:workspaceSlug/profile/:userId/assigned` and `/created`), an "Add work item" button opens the normal create modal. On the Assigned tab the modal is pre-filled with the profile owner as assignee, and the new item shows in the list straight away when it belongs to that tab.

**Architecture:** Frontend only, in three small pieces:

1. A pure helper module decides whether a work item belongs on a profile tab, and which pre-filled assignees to keep for a chosen project.
2. **Store and form:**
   - The profile issue store only adds a created item to its list when the helper says it belongs. Today `BaseIssuesStore.createIssue` → `addIssue` → `updateIssueList(ADD)` adds it unconditionally.
   - The create form keeps the pre-filled assignee when the user picks a project, as long as that person is a member of it. Today `getUpdateFormDataForReset` drops every assignee on a project change, and the API rejects non-member assignees with 400.
3. **Entry points:**
   - The profile header gets an "Add work item" button, and the profile empty state gets the same call to action.
   - Both call `toggleCreateIssueModal(true, EIssuesStoreType.PROFILE)`.
   - The global modal (`components/modals/work-item-level.tsx` → `getCreateIssueModalData`) pre-fills `{ assignee_ids: [userId] }` when the route is a profile Assigned tab.

**Tech Stack:** React Router + MobX (`apps/web`), react-hook-form in the issue modal, `@plane/utils`, vitest + testing-library.

**Spec:** Plane work item KARA-99, "[Plane] Add new work item via your work > assigned to me" (no description). Decisions from the user (2026-12-01):

- **Entry points:** a header button plus the empty-state call to action. No inline quick-add rows, because these lists span all projects and would need a project picker.
- **Pages:** any member's Your work page, on the Assigned and Created tabs (not Subscribed).
- **Assignee:** on Assigned, the pre-filled assignee is the profile owner (you on your own page, the teammate on theirs).

**Branch:** `feature/KARA-99-create-from-your-work`, from `master` (`49ef7dd0af`).

## Global Constraints

- **Where the button shows:** the header button and the empty-state button appear only when all of these hold:
  - the route has a `userId`
  - `profileViewId` is `assigned` or `created`; it is hidden on `subscribed` and on the profile overview/activity pages
  - the current user is a workspace ADMIN or MEMBER: `allowPermissions([EUserPermissions.ADMIN, EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE)`, the same check as `issue-layouts/empty-states/global-view.tsx`
- **Label:** the existing i18n key `add_work_item` ("Add work item"). No new strings. Button style follows the project issues header's add button (`core/components/issues/header.tsx`): primary, `size="lg"`, with a plus icon if that header uses one.
- **Click action:** `toggleCreateIssueModal(true, EIssuesStoreType.PROFILE)`.
- **Pre-fill:** `getCreateIssueModalData()` in `core/components/modals/work-item-level.tsx`, in this order:
  1. `cycleId` → `{ cycle_id }`
  2. `moduleId` → `{ module_ids: [moduleId] }`
  3. `userId && profileViewId === "assigned"` → `{ assignee_ids: [userId] }`
  4. otherwise `undefined`

  Because this sits in the global modal, the sidebar "New work item" on an Assigned tab pre-fills the assignee too. That is intended.

- **Assignee kept on project change.** When the form resets for a project change, `assignee_ids` becomes `keepProjectMembers(data?.assignee_ids ?? [], projectMemberIds)`:
  - `data` is the modal's initial data.
  - `projectMemberIds` comes from `getProjectMemberIds(projectId, false)`.
  - If the member list isn't loaded yet (`null`), fetch it (`fetchProjectMembers(workspaceSlug, projectId)`) and apply the filter once it arrives.
  - The same filter applies to the **initial** project if the modal opens with one already selected.
  - Assignees the user picked by hand are still cleared on a project change, exactly as today. Only the pre-filled ones (from `data`) are re-applied.
- **Profile list membership:** `belongsToProfileView(issue, view, profileUserId)`.
  - `"assigned"`: `issue.assignee_ids?.includes(profileUserId)`
  - `"created"`: `issue.created_by === profileUserId`
  - `"subscribed"`: `false`
  - `ProfileIssues.createIssue` adds the item to the list only when this returns `true`. The item is always added to the global issue map, so peek and detail still work. Other stores are unchanged.
- **Tooling:**
  - `corepack pnpm` or the PATH shim, so the pre-commit hook runs. Never `--no-verify`.
  - Build `web^...` before web vitest.
  - Re-run types after commits, because `oxlint --fix` can rewrite code.
- **Pre-commit lint:** avoid `.sort` (autofix makes it `.toSorted`, which web's TS lib rejects), and hoist non-capturing inner functions.

## Review Focus

1. **Profile owner isn't a member of the project the user picks.** The pre-filled assignee disappears from the form and the item is created without them. No 400 "assignee is not a member" error (Task 2 test).
2. **The user picks a project the owner is a member of** after the initial reset. The owner stays assigned (Task 2 test).
3. **On another member's Created tab,** a new item created by me does not appear in their list. On my own Created tab it does (Task 1 test).
4. **On an Assigned tab,** an item created with the assignee removed from the form does not appear in that list (Task 1 test).
5. **Workspace guest,** or the Subscribed tab: no "Add work item" button and no empty-state call to action (Task 3 test).

---

### Task 1: Pure helpers + profile store list membership

**Files:**

- Create: `apps/web/core/components/profile/work-item-create-helpers.ts`
- Modify: `apps/web/core/store/issue/profile/issue.store.ts` (override `createIssue`)
- Test: `apps/web/tests/components/profile/work-item-create-helpers.test.ts`, `apps/web/tests/store/issue/profile-create.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export type TProfileViewId = "assigned" | "created" | "subscribed";
  export const belongsToProfileView = (issue: Pick<TIssue, "assignee_ids" | "created_by">, view: TProfileViewId | string | undefined, profileUserId: string | undefined): boolean;
  export const keepProjectMembers = (assigneeIds: string[], projectMemberIds: string[] | null | undefined): string[];  // null/undefined member list -> [] (unknown = keep nothing until loaded)
  export const getProfileCreateModalData = (params: { userId?: string; profileViewId?: string }): Partial<TIssue> | undefined;  // { assignee_ids: [userId] } on assigned, else undefined
  ```
- `ProfileIssues.createIssue(workspaceSlug, projectId, data, id?, shouldUpdateList = true)`:
  1. Call the base with `shouldUpdateList=false`.
  2. If `shouldUpdateList && belongsToProfileView(response, this.currentView, this.rootIssueStore.userId)`, call `this.updateIssueList(response, undefined, EIssueGroupedAction.ADD)`.
  3. Return `response`.

- [ ] **Step 1: Write the failing helper tests**

```ts
it("assigned: belongs when the profile user is an assignee", () =>
  expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "x" }, "assigned", "u1")).toBe(true));
it("assigned: not when the assignee was removed", () =>
  expect(belongsToProfileView({ assignee_ids: [], created_by: "u1" }, "assigned", "u1")).toBe(false));
it("created: belongs only for the creator's profile", () => {
  expect(belongsToProfileView({ assignee_ids: [], created_by: "me" }, "created", "me")).toBe(true);
  expect(belongsToProfileView({ assignee_ids: [], created_by: "me" }, "created", "teammate")).toBe(false);
});
it("subscribed or unknown view never adds", () => {
  expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "u1" }, "subscribed", "u1")).toBe(false);
  expect(belongsToProfileView({ assignee_ids: ["u1"], created_by: "u1" }, undefined, "u1")).toBe(false);
});
it("keepProjectMembers keeps only members", () => expect(keepProjectMembers(["a", "b"], ["b", "c"])).toEqual(["b"]));
it("keepProjectMembers keeps nothing while members are unknown", () =>
  expect(keepProjectMembers(["a"], null)).toEqual([]));
it("getProfileCreateModalData pre-fills the owner only on assigned", () => {
  expect(getProfileCreateModalData({ userId: "u1", profileViewId: "assigned" })).toEqual({ assignee_ids: ["u1"] });
  expect(getProfileCreateModalData({ userId: "u1", profileViewId: "created" })).toBeUndefined();
  expect(getProfileCreateModalData({})).toBeUndefined();
});
```

- [ ] **Step 2: Write the failing store test** (`profile-create.test.ts`)
  - Build a `ProfileIssues` with a stubbed root store (`userId`, `issues.addIssue`) and a mocked `issueService.createIssue`, or mock at the narrowest seam the class allows; read the class first.
  - Assert:
    - on `assigned` with response `assignee_ids: [profileUser]`, `updateIssueList` is called with ADD;
    - with `assignee_ids: []`, it is not called, but the item is still in the issue map.
- [ ] **Step 3: Run and check they fail.** Run `corepack pnpm --filter=web exec vitest run tests/components/profile tests/store/issue/profile-create.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement the helpers and the `createIssue` override.**
- [ ] **Step 5: Run** the same, then the full web suite and `corepack pnpm turbo run check:types --filter=web`. Expected: PASS.
- [ ] **Step 6: Commit** `KARA-99 feat(web): decide which Your work list a new work item belongs to`.

---

### Task 2: Pre-fill the owner and keep them across project changes

**Files:**

- Modify: `apps/web/core/components/modals/work-item-level.tsx` (`getCreateIssueModalData` uses `getProfileCreateModalData`)
- Modify: `apps/web/core/components/issues/issue-modal/form.tsx` (project-change reset re-applies the filtered pre-filled assignees; initial project filter)
- Test: `apps/web/tests/components/issues/issue-modal/prefilled-assignee.test.tsx`

**Interfaces:**

- Consumes: `getProfileCreateModalData` and `keepProjectMembers` (Task 1); `useMember().project.getProjectMemberIds(projectId, false)` and `fetchProjectMembers(workspaceSlug, projectId)` (read `core/store/member/project/base-project-member.store.ts` for the exact signatures).
- Pull the form logic into a small hook so it can be tested without rendering the whole modal:

  ```ts
  // apps/web/core/components/issues/issue-modal/use-prefilled-assignees.ts
  export const usePrefilledAssignees = (args: {
    workspaceSlug: string | undefined;
    projectId: string | null | undefined;
    prefilledAssigneeIds: string[] | undefined;    // from the modal's initial `data`
    setAssigneeIds: (ids: string[]) => void;       // wraps react-hook-form setValue("assignee_ids", ids)
  }) => void;
  ```

  - On every `projectId` change, including the first, and once that project's member list is loaded, it calls `setAssigneeIds(keepProjectMembers(prefilledAssigneeIds, memberIds))`.
  - It does nothing when `prefilledAssigneeIds` is empty or undefined, so modals without pre-fill behave exactly as today.
  - In `form.tsx`, run it after the existing project-change `reset(...)`, so the reset's cleared assignees are replaced by the filtered pre-fill.

- [ ] **Step 1: Write the failing tests.** Use `renderHook`, mocking `@/hooks/store/use-member` with a controllable member map and a `fetchProjectMembers` spy.
  - Pre-fill `["owner"]`, project P1 whose members include `owner` → `setAssigneeIds(["owner"])` (Review Focus 2).
  - Switch to P2 without `owner` → `setAssigneeIds([])` (Review Focus 1).
  - Members of P3 not loaded → `fetchProjectMembers` is called with `("acme", "P3")`. After the store updates, `setAssigneeIds` runs with the filtered list.
  - No pre-fill → `setAssigneeIds` is never called.
  - A `work-item-level` check: assert `getCreateIssueModalData` returns `{ assignee_ids: ["u1"] }` for params `{ userId: "u1", profileViewId: "assigned" }`, and `{ cycle_id }` still wins when `cycleId` is set. If the function is inline in the component, extract it as an exported pure function in the same file first and test that.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement the hook, wire it into `form.tsx`, and update `getCreateIssueModalData`.**
- [ ] **Step 4: Run** the full web suite, `corepack pnpm turbo run check:types --filter=web`, and `corepack pnpm exec oxlint --deny-warnings` on the changed files. Expected: all pass.
- [ ] **Step 5: Commit** `KARA-99 feat(web): pre-fill the profile owner as assignee and keep them for member projects`.

---

### Task 3: "Add work item" in the Your work header and empty state

**Files:**

- Modify: `apps/web/app/(all)/[workspaceSlug]/(projects)/profile/[userId]/header.tsx` (button in `Header.RightItem`, desktop and mobile)
- Modify: `apps/web/core/components/issues/issue-layouts/empty-states/profile-view.tsx` (primary call to action)
- Create: `apps/web/core/components/profile/add-work-item-button.tsx`, a small component used by both
- Test: `apps/web/tests/components/profile/add-work-item-button.test.tsx`

**Interfaces:**

- Produces: `ProfileAddWorkItemButton` (observer) with props `{ variant?: "header" | "empty-state" }`. It reads `userId` and `profileViewId` from `useParams()`, checks permissions via `useUserPermissions().allowPermissions`, and calls `useCommandPalette().toggleCreateIssueModal(true, EIssuesStoreType.PROFILE)`. It renders `null` when not allowed (Global Constraints).
- The empty state passes its call to action through `EmptyStateDetailed`'s existing actions prop (see how `global-view.tsx` passes `actions`). Only `assigned` and `created` get it.

- [ ] **Step 1: Write the failing tests.** Mock `next/navigation` (or the router hook the file uses), `@/hooks/store/user`, `@/hooks/store/use-command-palette` and `@plane/i18n`.
  - Member on `assigned` → the button is labelled `add_work_item`, and a click calls `toggleCreateIssueModal(true, "PROFILE")` (use the real enum value).
  - Member on `created` → the button is shown.
  - Member on `subscribed` → nothing renders.
  - Workspace guest → nothing renders.
  - No `userId` → nothing renders.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement the component and place it in the header and the empty state.**
- [ ] **Step 4: Run** the full web suite, types and oxlint on the changed files. Expected: pass.
- [ ] **Step 5: Manual check** (if a full stack is available; otherwise record it as not run):
  - (a) On my own Assigned tab, click Add work item and pick a project. I'm the assignee. Save, and the item appears in the list.
  - (b) On a teammate's Assigned tab, pick a project they're not in. The assignee is cleared, the save succeeds, and the item doesn't appear in their list.
  - (c) On a teammate's Created tab, create an item. It doesn't appear there.
  - (d) The Subscribed tab has no button.
  - (e) A workspace guest sees no button.
- [ ] **Step 6: Commit** `KARA-99 feat(web): add work items from Your work`.
