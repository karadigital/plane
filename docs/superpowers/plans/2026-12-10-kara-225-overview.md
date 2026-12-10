# KARA-225 — Timeline layout on "Your work" (overview)

Ticket: https://plane.shrwt.id/kara-digital/projects/7b56f8ba-f99d-45cb-bdea-70094c8cbc8b/issues/cbe623ce-a071-4c12-a04a-fbd26c9f38d2
Ask: add a Timeline (Gantt) layout to "Your work" so users see the nearest due work and overlapping work.

This file holds the requirements, decisions and edge cases for ALL phases.
Each phase has its own plan file. A phase file points here and must not repeat or change these decisions.

| Phase                                | Plan file                        | Status                                      |
| ------------------------------------ | -------------------------------- | ------------------------------------------- |
| 1 — Read-only timeline on all 3 tabs | `2026-12-10-kara-225-phase-1.md` | implemented, awaiting merge                 |
| 2 — Drag to change dates             | `2026-12-10-kara-225-phase-2.md` | not written (write after phase 1 is merged) |

## Requirements

- R1 — "Your work" (`/[workspaceSlug]/profile/[userId]/{assigned,created,subscribed}`) offers a Timeline layout next to List and Board, on desktop and mobile headers.
- R2 — The timeline shows each work item as a bar from `start_date` to `target_date`. Items without dates stay in the sidebar list (existing `showAllBlocks` behavior).
- R3 — Users can drag and resize bars to change dates, with the same rules as the project timeline: allowed only when the user is Admin or Member **of that work item's project**.
- R4 — A failed date update rolls back and shows the existing error toast.
- R5 — Unit tests in `apps/web/tests/` (vitest, already set up on master) for every new logic branch.

## Out of scope

- Backend changes. `WorkspaceUserProfileIssuesEndpoint` (`apps/api/plane/app/views/workspace/user.py:135`) already returns an ungrouped paginated list, and `/projects/<id>/issue-dates/` already exists.
- Spreadsheet and calendar layouts on this page.
- The modules timeline and the generic `components/base-layouts/gantt/layout.tsx`.
- Changing the behavior of project / cycle / module / project-view timelines (they share `BaseGanttRoot`; they must work exactly as before).

## Decisions

- Timeline is draggable, like the other timelines → user decision 2026-12-10. Rejected: read-only only.
- Show on all three tabs (Assigned, Created, Subscribed) → user decision. The layout is saved once per profile `userId` (`store/issue/profile/filter.store.ts:141`), so hiding it per tab would fight the store. Rejected: Assigned only.
- Show it also when viewing another member's profile → same component; permission is per item anyway. (Not discussed with the user; safe default.)
- Split into 2 phases, one plan file per phase plus this overview → keeps each session under the context budget; `/implementation` builds everything in the file it gets. Rejected: one big plan file.
- Phase 1 ships read-only (`isAllowed` false on this page) → a usable state on its own; drag comes in phase 2.
- Reuse `BaseGanttRoot` (add `EIssuesStoreType.PROFILE` to `GanttStoreType`) → no new timeline component. Rejected: a separate profile Gantt root.
- Per-item permission via the function form already supported by `GanttChartRoot` (`enableBlockMove?: boolean | ((blockId) => boolean)`, `gantt-chart/root.tsx:27-29`) and `allowPermissions(..., projectId)` (`store/user/base-permissions.store.ts:197`) → no Gantt internals change.
- Date updates on the profile page are grouped by `project_id`, one `updateIssueDates` call per project → the endpoint is project-scoped (`services/issue/issue.service.ts:247`).
- To settle when writing phase 2 (proposed defaults): reorder (sort_order) OFF on this page (sort_order only means something inside one project); quick add OFF (no project to add to; the page already has "add work item"); bulk select ON only if bulk actions work across projects — check first.

## Impact analysis

- `BaseGanttRoot` is used by project, cycle, module and project-view layouts (`issue-layouts/roots/*-layout-root.tsx`). Any change there must keep the route-`projectId` path unchanged for them.
- `ISSUE_DISPLAY_FILTERS_BY_PAGE.profile_issues` (`packages/constants/src/issue/filter.ts:113`) is read by `handleIssueQueryParamsByLayout` (`packages/utils/src/work-item/base.ts:119`). A layout with no entry there crashes, so the `gantt_chart` entry is required.
- Profile layout is stored in localStorage per `userId`. A user who picks Timeline sees it on all three tabs; after a downgrade an unknown layout would render nothing (`profile-issues.tsx:67-71` returns `null`).

## Files touched (both phases; exact steps live in the phase files)

- `packages/constants/src/issue/filter.ts` — add `gantt_chart` to `profile_issues.layoutOptions` (copy the `issues` entry at `:267`).
- `apps/web/core/components/profile/profile-issues-filter.tsx:67` — add `EIssueLayoutTypes.GANTT`.
- `apps/web/app/(all)/[workspaceSlug]/(projects)/profile/[userId]/mobile-header.tsx` — stop skipping `gantt_chart` in the layout menu.
- `apps/web/core/components/profile/profile-issues.tsx:67-71` — render the Gantt layout.
- `apps/web/core/components/issues/issue-layouts/gantt/base-gantt-root.tsx` — accept `PROFILE`; no `projectId.toString()` on a missing route project; (phase 2) per-item permission.
- `apps/web/core/store/issue/profile/issue.store.ts` (phase 2) — date updates grouped by project, with rollback.
- Tests under `apps/web/tests/` (store/, components/profile/).

## Edge cases & trust boundaries

- No `projectId` in the route (profile page) → no crash on render, drag, or error path.
- Project / cycle / module / view timelines → behave exactly as before (regression test or manual check).
- Switching layout list → timeline → list → each layout loads its own data shape (grouped vs ungrouped); no empty or stale list. Note: the profile filter store always refetches with existing pagination and never clears on layout change (`profile/filter.store.ts:231`), unlike the project store (`project/filter.store.ts:238-245`). Check this first in phase 1.
- Switching tabs (assigned → created) while on timeline → list refetches for the new tab.
- Item with no start date and no due date → listed in the sidebar, no bar.
- Item with only one of the two dates → same as the project timeline.
- Empty list → existing empty state, no crash.
- More than 100 items → "load more" pagination works (`perPageCount: 100`).
- Viewer opens another member's profile → only items from projects the viewer is a member of (backend filter `project__project_projectmember__member=request.user`).
- (phase 2) User is Guest/Viewer in the item's project → that bar cannot be dragged or resized; other bars still can.
- (phase 2) One drag that updates items from two projects (dependency shift) → one call per project; if one fails, roll back only that project's items and show the error toast.
- (phase 2) Double drag before the first save ends → last write wins; no stuck state.
- (phase 2) Dates sent as `YYYY-MM-DD` (`renderFormattedPayloadDate`), no timezone shift.

## Repo rules to follow

- Branch: `feature/KARA-225-your-work-timeline` from `master` (matches `feature/KARA-222-edit-cycle-dates`).
- Commits: `KARA-225 type(scope): summary` (project memory overrides the global no-prefix rule). Commit only when the user asks.
- Types: `pnpm turbo run check:types --filter=web` (never bare `tsc`). Tests: `pnpm --filter web test`. Lint budget per package: fix warnings, never raise `--max-warnings`.
- PR body: `.github/PULL_REQUEST_TEMPLATE.md`; screenshots required (UI change). Run text through `humanize` first.
