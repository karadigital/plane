# KARA-49 (Plan B): Workspace Pages in the Web App — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Workspace pages, which Plan A lets Claude create through the public API, are visible and editable in the web app. Members see a "Pages" entry in the workspace sidebar, can list, create, open, edit (live collaborative editor), lock, change access, archive, restore, delete and duplicate workspace pages, and see their version history.

**Architecture:** Workspace pages mirror project pages end to end:

1. **Internal session API** at `/api/workspaces/<slug>/pages/…`. It reuses Plan A's `PageScope` and the shared `create_page` / `update_page` / `archive_page` / `unarchive_page` / `delete_page` functions in `apps/api/plane/api/views/page.py`, and returns the same JSON shape the web app already gets for project pages.
2. **Live server document type `workspace_page`.** A `WorkspacePageService` points at those endpoints. The `TWebhookConnectionQueryParams` union in `@plane/types` already includes `"workspace_page"`.
3. **Web store type `EPageStoreType.WORKSPACE`.** It adds a `WorkspacePageStore`, a `WorkspacePage` model built on `BasePage`, and a `WorkspacePageService`. The existing page components already take a `storeType`.
4. **Routes** `/:workspaceSlug/pages` and `/:workspaceSlug/pages/:pageId`, plus a sidebar entry following the Stickies pattern.

**Tech Stack:** Django/DRF (session auth, `plane/app/views`), Hocuspocus live server (`apps/live`, vitest), React Router + MobX (`apps/web`, vitest + testing-library), `@plane/constants`, `@plane/i18n` (19 locales).

**Spec:** Plane work item KARA-49 plus user decisions (2026-12-01): "Page tingkat workspace juga harus bisa" (workspace-level pages must also work); the repo is an internal-use fork, so commercial-equivalent features are fine. Builds on Plan A (`docs/superpowers/plans/2026-12-01-kara-49-pages-public-api.md`, branch `feature/KARA-49-pages-public-api`, in PR #13). Plan A's rules for workspace pages are binding here too:

- `is_global=True`, no `ProjectPage`
- private = owner-only
- workspace guests read-only
- writes = workspace ADMIN/MEMBER
- archive and delete = owner or workspace admin
- delete only after archive
- parent inside the same scope

**Branch:** `feature/KARA-49-workspace-pages-ui`, from `feature/KARA-49-pages-public-api` (`8cd7936db4`).

## Global Constraints

- **Internal API paths** (session auth, under `/api/workspaces/<slug>/`, trailing slash). These mirror `apps/api/plane/app/urls/page.py` for project pages:

  | Path                                                             | Methods                                                           |
  | ---------------------------------------------------------------- | ----------------------------------------------------------------- |
  | `pages/`                                                         | GET list, POST create                                             |
  | `pages/<page_id>/`                                               | GET retrieve, PATCH partial_update, DELETE destroy                |
  | `pages/<page_id>/archive/`                                       | POST archive, DELETE unarchive                                    |
  | `pages/<page_id>/lock/`                                          | POST lock, DELETE unlock                                          |
  | `pages/<page_id>/access/`                                        | POST                                                              |
  | `pages/<page_id>/description/`                                   | GET (binary stream, as `PagesDescriptionViewSet.retrieve`), PATCH |
  | `pages/<page_id>/duplicate/`                                     | POST                                                              |
  | `pages/<page_id>/versions/` and `pages/<page_id>/versions/<pk>/` | GET                                                               |
  | `pages-summary/`                                                 | GET                                                               |

- **Same JSON as project pages.** Responses use the same serializers as the internal project page views (`PageSerializer` for list, `PageDetailSerializer` for detail, plus the `description` and `version` serializers), so the existing `TPage` type and components work unchanged. `project_ids` is `[]`. `is_favorite` is always `false` (favorites for workspace pages are out of scope). `label_ids` is `[]`.
- **List.** Root pages only (`parent__isnull=True`), as the project list. Archived pages are included, because the web app filters by tab (`public` / `private` / `archived`) the same way the project list does. Workspace guests without `guest_view_all_features` don't exist at workspace level: a guest sees public pages and their own pages, read-only.
- **Rules.** All access and role rules reuse `PageScope(request, slug, project_id=None)` and the shared functions from Plan A. Don't duplicate them. The internal `partial_update` accepts the same writable fields the web sends for project pages (`name`, `logo_props`, `view_props`, `access`, `parent` …). A locked page refuses edits, except unlock, which uses its own endpoint here.
- **Description.**
  - `PATCH description/` stores `description_binary`, `description_html` and `description_json` exactly as the project `PagesDescriptionViewSet.partial_update` does, including `page_transaction.delay` and `track_page_version.delay`.
  - The live server calls these endpoints with the user's cookie.
  - The Plan A 409 guard (API content rewrite of editor-opened pages) applies only to the public API. The internal PATCH is the editor itself.
- **Live server.**
  - `TDocumentTypes = "project_page" | "workspace_page"`.
  - `getPageService("workspace_page", ctx)` returns a `WorkspacePageService` with `basePath = /api/workspaces/${workspaceSlug}`. It requires `workspaceSlug` and a cookie, throwing `AppError("Missing required fields.")` and `"Cookie is required."` like `ProjectPageService`.
  - PDF export of workspace pages is out of scope: `pdf-export.service.ts` stays project-only.
- **Web.**
  - `EPageStoreType.WORKSPACE = "WORKSPACE_PAGE"`.
  - `usePageStore(EPageStoreType.WORKSPACE)` returns `rootStore.workspacePages`.
  - `WorkspacePage` permission computeds follow the backend rules above, using the user's **workspace** role (`useUserPermissions` / `allowPermissions` with `EUserPermissionsLevel.WORKSPACE`).
  - `canCurrentUserFavoritePage` and `canCurrentUserMovePage` are `false`.
  - Editor connection params: `{ documentType: "workspace_page", workspaceSlug }`, with no `projectId`.
  - Links: `/${workspaceSlug}/pages/${pageId}`.
- **Sidebar.** Add a `pages` item to `WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS` in `packages/constants/src/workspace.ts`: key `"pages"`, `labelTranslationKey: "sidebar.pages"`, `href: "/pages/"`, access ADMIN/MEMBER/GUEST, the same `highlight`. Wire it in `sidebar-menu-items.tsx`, `sidebar-item.tsx` and `helper.tsx` exactly like `stickies`, including the personal-preference toggle, enabled by default. Use the existing page icon used for project pages.
- **i18n.** Every new string goes in all 19 locales via the `translate` skill. "Page"/"Pages" use the glossary forms (zh-CN 页面, ja ページ, ru Страница/Страницы, …). Reuse existing project-page keys wherever the text is identical.
- **Out of scope:**
  - favorites
  - search results and recent visits for workspace pages
  - PDF export
  - moving pages between workspace and project
  - collections
  - page ↔ work item links
  - the Plan A follow-up (writing API content through the live server)
- **Tooling** (same as earlier plans):
  - Run `corepack pnpm` or the PATH shim so the pre-commit hook runs. Never `--no-verify`.
  - Backend tests run in Docker: `docker compose -f docker-compose-test.yml run --rm api-tests pytest <path>`.
  - Web and live tests: `corepack pnpm --filter=web exec vitest run`, `corepack pnpm --filter=live test`.
  - Build `web^...` before web vitest.
  - Re-run types after commits, because `oxlint --fix` can rewrite code (avoid `.sort` → `.toSorted`).

## Review Focus

1. **A workspace page created by Claude (Plan A) opens in the editor** with its HTML content: the live server `workspace_page` fetch converts it, then stores the binary back. Test (Task 2): the handler returns `WorkspacePageService`, whose `fetchDescriptionBinary` and `updateDescriptionBinary` hit `/api/workspaces/<slug>/pages/<id>/description/`.
2. **Workspace guest.** Sees the list and can open pages read-only (editor not editable). Create, archive, lock and access controls are hidden or disabled. The backend refuses writes (Task 1 test; Task 3 store test on the permission computeds).
3. **Private workspace page of another user.** Absent from the list and 404 on open (Task 1 test).
4. **Project pages never appear in the workspace list, and vice versa,** including archived tabs (Task 1 test).
5. **Live server with a malformed connection** (`documentType=workspace_page`, no `workspaceSlug`). It fails with `AppError("Missing required fields.")` and doesn't call the API (Task 2 test).

---

### Task 1: Internal session API for workspace pages

**Files:**

- Create: `apps/api/plane/app/views/page/workspace.py`
- Modify: `apps/api/plane/app/views/__init__.py`, `apps/api/plane/app/urls/page.py`
- Test: `apps/api/plane/tests/contract/app/test_workspace_pages_app.py`

**Interfaces:**

- Consumes (Plan A): `PageScope(request, slug, project_id=None)` with `.queryset()`, `.can_write()`, `.is_admin()`, `.can_manage(page)`, `.get_page(page_id)`, `.attach(page)`, `.set_archived_at(...)`, and `create_page`, `update_page`, `archive_page`, `unarchive_page`, `delete_page` from `apps/api/plane/api/views/page.py`. If the internal needs differ (response serializer, writable fields), add a small adapter in `workspace.py` rather than changing Plan A behaviour. Plan A's tests must stay green.
- Produces: the endpoints in Global Constraints. Response shapes are identical to the project endpoints (`PageSerializer` / `PageDetailSerializer`).

- [ ] **Step 1: Write the failing contract tests**, using `session_client` and `workspace`, with extra users for roles 15 and 5 and another workspace:
  ```python
  def test_create_and_retrieve_workspace_page(...): POST pages/ {"name": "Wiki"} -> 201; is_global True; no ProjectPage; GET detail -> project_ids == [] and is_favorite is False
  def test_list_returns_root_workspace_pages_only(...): child page absent, project page absent, archived page present with archived_at set
  def test_private_page_of_other_user_hidden(...): absent from list; retrieve 404
  def test_guest_reads_but_cannot_write(...): role 5 -> list 200; POST 403; PATCH 403; lock 403
  def test_patch_updates_name_and_refuses_locked(...)
  def test_lock_unlock_access_archive_unarchive_delete_flow(...): access change only by owner (400 otherwise, like project); delete before archive 400
  def test_description_get_returns_binary_and_patch_stores_it(...): PATCH {"description_binary": <base64 of b"\x01">, "description_html": "<p>x</p>"} -> 204/200 like project; GET returns the bytes; html stored
  def test_duplicate_creates_workspace_page(...): new page is_global True, no ProjectPage, name copied
  def test_versions_list_and_detail(...)
  def test_other_workspace_cannot_reach(...)
  ```
- [ ] **Step 2: Run and check they fail.** Run `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/app/test_workspace_pages_app.py -v`. Expected: FAIL with 404s.
- [ ] **Step 3: Implement `workspace.py` and the URLs.** Mirror `PageViewSet`, `PagesDescriptionViewSet`, `PageDuplicateEndpoint` and `PageVersionEndpoint` from `plane/app/views/page/` for the workspace scope.
  - Permission: `WorkspaceEntityPermission`, plus `PageScope` checks inside.
  - Description GET streams the binary exactly like the project version.
- [ ] **Step 4: Run** the new file, Plan A's page tests and `pytest plane/tests/contract -q`. Expected: all pass, except the known pre-existing `test_auto_report_app.py::TestAutoReportGroups::test_in_progress_matches_state_name_case_insensitive`.
- [ ] **Step 5: Commit** `KARA-49 feat(api): internal endpoints for workspace pages`.

---

### Task 2: Live server `workspace_page` documents

**Files:**

- Create: `apps/live/src/services/page/workspace-page.service.ts`
- Modify: `apps/live/src/types/index.ts` (`TDocumentTypes`), `apps/live/src/services/page/handler.ts`
- Test: `apps/live/tests/services/page/handler.test.ts` (follow the existing `apps/live/tests/services` layout)

**Interfaces:**

- Produces: `class WorkspacePageService extends PageService` with `constructor(params: { workspaceSlug: string | null; cookie: string | null; [key: string]: unknown })`. `getPageService("workspace_page", ctx)` returns it.

- [ ] **Step 1: Write the failing tests.**
  - `"workspace_page"` gives a `WorkspacePageService` whose `basePath` is `/api/workspaces/acme`.
  - A missing `workspaceSlug` throws `AppError` "Missing required fields.".
  - A missing cookie throws "Cookie is required.".
  - `"project_page"` still gives `ProjectPageService`.
  - An unknown type still throws "Invalid document type".
- [ ] **Step 2: Run** `corepack pnpm --filter=live test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Modelled on `project-page.service.ts`.
- [ ] **Step 4: Run** `corepack pnpm --filter=live test` and `corepack pnpm turbo run check:types --filter=live`. Expected: PASS.
- [ ] **Step 5: Commit** `KARA-49 feat(live): collaborate on workspace pages`.

---

### Task 3: Web service, model and store for workspace pages

**Files:**

- Create: `apps/web/core/services/page/workspace-page.service.ts`, `apps/web/core/services/page/workspace-page-version.service.ts`
- Create: `apps/web/core/store/pages/workspace-page.ts`, `apps/web/core/store/pages/workspace-page.store.ts`
- Modify: `apps/web/core/services/page/index.ts`, `apps/web/core/store/root.store.ts` (`workspacePages`, both in the constructor and in `resetOnSignOut`, like `projectPages`), `apps/web/core/hooks/store/use-page-store.ts` (`EPageStoreType.WORKSPACE`)
- Test: `apps/web/tests/store/pages/workspace-page.store.test.ts`

**Interfaces:**

- Consumes: Task 1 endpoints.
- Produces:
  - `WorkspacePageService`, with the same methods as `ProjectPageService` minus `fetchFavorites`/`addToFavorites`/`removeFromFavorites`/`move`, and no `projectId` parameter.
  - `IWorkspacePageStore`, the `IProjectPageStore` surface minus project arguments:
    - `fetchPagesList(workspaceSlug, pageType?)`
    - `fetchPageDetails(workspaceSlug, pageId, options?)`
    - `getCurrentWorkspacePageIdsByTab(tab)`
    - `getCurrentWorkspaceFilteredPageIdsByTab(tab)`
    - `getPageById`, `createPage`, `removePage`
    - `filters`, `updateFilters`, `clearAllFilters`
    - `canCurrentUserCreatePage` (workspace ADMIN/MEMBER), `isAnyPageAvailable`, `loader`, `data`, `error`
  - `WorkspacePage extends BasePage`, with permission computeds per Global Constraints.
  - Components call some store members by the project names. Keep those names working through `usePageStore(storeType)`, or add a small store-agnostic accessor. Decide in Task 4, and leave notes in the report about any name Task 4 must bridge.

- [ ] **Step 1: Write the failing tests.** Mock the services with `vi.mock`, and stub the root store with a workspace role.
  - `fetchPagesList` stores pages.
  - The `public`/`private`/`archived` tab id lists filter by `access` and `archived_at`, and the search query filters by name.
  - `createPage` calls `service.create(workspaceSlug, data)` and adds the page.
  - `removePage` calls `remove`.
  - A guest gets `canCurrentUserCreatePage === false`, a member gets `true`.
  - `WorkspacePage`:
    - a member who doesn't own the page can't change access;
    - the owner can archive;
    - a workspace admin can delete an archived page;
    - nobody can favourite or move.
- [ ] **Step 2: Run** `corepack pnpm --filter=web exec vitest run tests/store/pages`. Expected: FAIL.
- [ ] **Step 3: Implement.** Modelled on `project-page.store.ts`, `project-page.ts` and the project services.
- [ ] **Step 4: Run** the full web vitest suite and `corepack pnpm turbo run check:types --filter=web`. Expected: PASS.
- [ ] **Step 5: Commit** `KARA-49 feat(web): store and services for workspace pages`.

---

### Task 4: Routes, sidebar, components and i18n

**Files:**

- Create: `apps/web/app/(all)/[workspaceSlug]/(projects)/pages/(list)/{layout.tsx,header.tsx,page.tsx}` and `.../pages/(detail)/{layout.tsx,[pageId]/page.tsx}`, mirroring the project pages route files.
- Modify: `apps/web/app/routes/core.ts` (two routes in the same block as `stickies`)
- Modify: `packages/constants/src/workspace.ts` (`pages` sidebar item), `apps/web/core/components/workspace/sidebar/{sidebar-menu-items.tsx,sidebar-item.tsx,helper.tsx}`
- Modify: page components that are project-specific today, only where they break for `EPageStoreType.WORKSPACE`. For example `components/pages/modals/create-page-modal.tsx`, `components/pages/list/block.tsx` (links), `components/pages/header/*`, `components/pages/editor/page-root.tsx` (the connection params come from the route), `components/pages/version/*` (use the workspace version service), `hooks/use-favorite-item-details.tsx` (skip workspace pages).
- Modify: `packages/i18n/src/locales/*/…json` for new strings: `sidebar.pages`, an empty-state title and description for workspace pages if the project ones mention "project", and anything else genuinely new.
- Test: `apps/web/tests/components/pages/workspace-pages.test.tsx`

**Interfaces:**

- Consumes: Task 3 store and services (`EPageStoreType.WORKSPACE`, `usePageStore`), Task 2 document type, Task 1 endpoints.

- [ ] **Step 1: Write the failing component tests.** Mock the store hooks and render:
  - (a) the workspace pages list with a member: the create button is visible, and rows link to `/acme/pages/<id>`;
  - (b) the same as a guest: no create button;
  - (c) the detail route builds editor connection params `{ documentType: "workspace_page", workspaceSlug: "acme" }` with no `projectId`. If this is easier to assert via a small exported helper, extract `getWorkspacePageConnectionParams(workspaceSlug)` and test that.
- [ ] **Step 2: Run** them and watch them fail.
- [ ] **Step 3: Implement** the routes, the sidebar entry and the component adjustments, plus i18n with the `translate` skill.
- [ ] **Step 4: Run** the full web vitest suite, `corepack pnpm turbo run check:types --filter=web`, `corepack pnpm --filter @plane/i18n run sync:check` (no new missing keys), and `pnpm exec oxlint --deny-warnings` on the changed files.
- [ ] **Step 5: Manual check** (full stack: api, worker, live, web; if not available, record it as not run):
  - (a) The sidebar shows Pages. Create a workspace page, type in it, reload: the content persists. Open it in a second browser: the edits sync live.
  - (b) A page created through the MCP or public API (Plan A) opens with its HTML content.
  - (c) The guest view is read-only.
  - (d) Archive, restore and delete work.
  - (e) Version history lists versions.
  - (f) Project pages are unaffected.
- [ ] **Step 6: Commit** `KARA-49 feat(web): workspace pages in the web app`.
