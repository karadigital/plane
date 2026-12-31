# KARA-232: Timeline and Board layouts on workspace Views (overview)

Ticket: https://plane.shrwt.id/kara-digital/projects/7b56f8ba-f99d-45cb-bdea-70094c8cbc8b/issues/bdbdd38c-bb8b-436a-922d-265b207db808
Ask: add Timeline and Board layouts to workspace Views (`/[workspaceSlug]/workspace-views/[globalViewId]`), so users can see the nearest due work and overlapping work.

This file holds the decisions for all phases. Each phase has its own plan file, branch and PR.

| Phase       | Plan file                        | Status                      |
| ----------- | -------------------------------- | --------------------------- |
| 1: Timeline | `2026-12-31-kara-232-phase-1.md` | implemented, awaiting merge |
| 2: Board    | not written yet                  | not started                 |

## User decisions (2026-12-31)

- One PR per phase. Phase 1 uses the current branch, `feature/KARA-232-views-timeline-board`. Phase 2 gets a new branch.
- Timeline dates are draggable per item, when the user is Admin or Member of that item's project (KARA-225 rule).
- The timeline's Order by offers "Due date". The default stays `-created_at`.
- The create/edit view popup gets no layout picker.
- Phase 2 board: group by state group (default), priority, project or labels.

## Decisions

- One PR per phase, timeline first -> frontend-only, ships sooner. Rejected: one PR for both.
- Per-item drag permission (Admin/Member of the item's project) -> same rule as KARA-225. Rejected: read-only timeline.
- Offer "Due date" in Order by, default stays `-created_at` -> order is shared with the spreadsheet. Rejected: default to due date; leave sorting alone.
- No layout picker in the create/edit view popup -> "Update view" already saves the layout. Rejected: add a picker.
- `AllIssueLayoutRoot` owns the fetch; `BaseGanttRoot` skips its own for GLOBAL -> avoids an aborted request and SWR retry. Rejected: Gantt root fetches.
- Per-project date grouping moves to `BaseIssuesStore` -> two pages need it. Rejected: copy it into `WorkspaceIssues`.
- `workspace/filter.store.ts` is not changed -> both layouts have the same params, locked by a test. Rejected: use the active layout now (phase 2 does it).
- Switcher hidden on locked views -> same as project views. Rejected: always show it.
- Switcher hidden below `md` -> it pushed Display off screen at 375px, and the chart does not fit there. Rejected: a mobile switcher.
- The filter toggle opens the row for any saveable change, layout included -> "Update view" was unreachable on views with no filters. It is shared, so project views get it too. Rejected: opening the row by itself.

## Phase 2 notes (not built in phase 1)

- `WorkspaceViewIssuesViewSet.list` ignores `group_by` (`apps/api/plane/app/views/view/base.py`). Copy the pattern in `views/workspace/user.py:167-251` and keep the ungrouped response unchanged.
- Apply `_get_project_permission_filters` to grouped results and to counts.
- `issue_group_values` (`utils/grouper.py`) returns every project and label in the workspace. Check that groups do not expose ones the user cannot access.
- `workspace/filter.store.ts`: line 103 must use the active layout, and the kanban fallback must be `state_detail.group`, not `state`, for null and undefined.
- The board needs grouped fetches, so revisit who owns the fetch in `AllIssueLayoutRoot`.
