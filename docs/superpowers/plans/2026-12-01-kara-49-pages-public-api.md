# KARA-49 (Plan A): Pages in the Public API — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude, through the Plane MCP server (`plane-mcp-server` 0.3.7 / `plane-sdk` 0.3.3, API key auth), can list, create, read, update, archive, unarchive and delete **project pages and workspace pages** on our instance. Today every `page` action returns 404.

**Architecture:**

- **New endpoints.** Add page endpoints to the public API (`apps/api/plane/api/`, mounted at `/api/v1/`) at the exact paths and methods the SDK calls.
- **Scope.** A _project page_ is a `Page` linked to a project through `ProjectPage`, as today. A _workspace page_ is a `Page` with `is_global=True` and no `ProjectPage` rows, so it never appears in project page lists.
- **Shared rules.** One serializer and one small scope helper hold the rules for both scopes. Two thin view modules handle the URLs.
- **Out of this plan.** Workspace pages get no web UI here; that is **Plan B** (internal API, live-server `workspace_page` document, web store/routes/sidebar).

**Tech Stack:** Django 4 + DRF; public API base classes in `plane/api/views/base.py` (`BaseAPIView`, `self.paginate`); API-key auth; pytest contract tests with `api_key_client` (Docker).

**Spec:** Plane work item KARA-49, "[Plane] Claude code cannot create plane 'Pages'". The ticket says: "The Plane Pages API doesn't work on your instance, so a local docs file is the fallback." Decisions from the user (2026-12-01):

- Workspace-level pages must work too.
- The repo is an internal-use fork, so building the commercial-edition features we need is fine.
- Contract source of truth is the installed SDK: `~/.cache/uv/archive-v0/*/lib/python3.13/site-packages/plane/api/pages.py`, `plane/models/pages.py` and `plane_mcp/tools/page.py`.

**Branch:** `feature/KARA-49-pages-public-api`, from `master` (`49ef7dd0af`).

## Global Constraints

- **Paths** (all under `/api/v1/workspaces/<slug>/`, always with a trailing slash, because the SDK appends `/`):

  | Method | Path                       | Behaviour             | Response       |
  | ------ | -------------------------- | --------------------- | -------------- |
  | GET    | `pages/`                   | list workspace pages  | 200, paginated |
  | POST   | `pages/`                   | create workspace page | 201, Page      |
  | GET    | `pages/<page_id>/`         | retrieve              | 200, Page      |
  | PUT    | `pages/<page_id>/`         | partial update        | 200, Page      |
  | DELETE | `pages/<page_id>/`         | delete                | 204            |
  | POST   | `pages/<page_id>/archive/` | archive               | 204            |
  | DELETE | `pages/<page_id>/archive/` | unarchive             | 204            |

  The same seven routes exist under `projects/<project_id>/pages/…` for project pages.

- **Update is `PUT` with partial semantics.** Only the fields sent change, because the SDK sends `UpdatePage` with unset fields dropped.
- **Page response fields:**
  - `id, name, description_html, description_stripped, created_at, updated_at, owned_by, workspace, projects (list of project ids; [] for workspace pages), access, is_locked, archived_at, parent_id, color, logo_props, view_props, sort_order, external_id, external_source`
  - `collection_id` and `page_collection_id` are always `null`.
  - `description_binary` is never returned.
- **List response.** Uses `self.paginate(...)`, the same cursor envelope as other public list endpoints (`results`, `next_cursor`, …). It excludes archived pages and includes nested pages, with `parent_id` filled in. Order is `-created_at`, then `id`.
- **Writable fields on create:**
  - `name` and `description_html` are required.
  - Optional: `access` (0 public, 1 private; default 0), `color`, `is_locked`, `parent_id`, `logo_props`, `view_props`, `external_id`, `external_source`.
  - `collection_id` → 400 `{"error": "Collections are not supported"}`.
  - Unknown fields are ignored.
- **Writable fields on update:** the same as create except `parent_id`, which is fixed after creation. Fields come from the SDK's `UpdatePage`.
- **HTML:**
  - Sanitize `description_html` with `plane.utils.content_validator.validate_html_content`, which returns `(is_valid, error, clean_html)`. Store `clean_html`, and return 400 only when `is_valid` is false, as `StickySerializer` does.
  - When an update changes `description_html`, also set `description_binary=None` and `description_json={}`. The live server then rebuilds the editor document from the HTML on the next open (`apps/live/src/extensions/database.ts`, the `fetchDocument` "binary empty → convert HTML" branch).
  - Call `page_transaction.delay(new_description_html=..., old_description_html=..., page_id=...)` on create and on HTML change, as the internal page view does.
- **Who can see what:**
  - **Project scope.** Only active project members can see project pages; others get 404 or 403 per `ProjectEntityPermission`. Private pages (`access=1`) are visible only to `owned_by`; anyone else gets **404**. A guest (role 5) sees only their own pages unless `project.guest_view_all_features`.
  - **Workspace scope.** Any active workspace member can read public workspace pages. Private ones are owner-only (404 otherwise). Guests (role 5) can read only.
- **Who can change what:**
  - **Writes** (create, update, archive, unarchive, delete) need role ADMIN or MEMBER in the scope: the project for project pages, the workspace for workspace pages.
  - **Locked pages.** Update on a locked page → 400 `{"error": "Page is locked"}`. Archive on a locked page is allowed.
  - **Archive and unarchive.** Only the owner or a scope admin (role 20) can do these; anyone else → 403. Both act on the page **and its descendants**, reusing `unarchive_archive_page_and_descendants` from `plane/app/views/page/base.py`. Archiving also deletes `UserFavorite` rows for the page, as internal archive does. An archived page cannot be updated → 400 `{"error": "Archived page cannot be updated"}`.
  - **Delete.** Allowed only when archived; otherwise 400 `{"error": "The page should be archived before deleting"}`. Only the owner or a scope admin can delete; anyone else → 403. Children get `parent=None` first, as internal destroy does.
- **Parent.** `parent_id` must name a page of the **same scope**: same project for project pages, `is_global=True` for workspace pages. Otherwise → 400 `{"error": "Parent page not found"}`.
- **`external_id` + `external_source`.** If both are given and a page with the same pair exists in the same workspace, create returns **409** `{"error": "Page with the same external id and external source already exists", "id": "<existing id>"}`. This is the convention of other public endpoints (see `ModuleListCreateAPIEndpoint.post`).
- **Docs.** Add both route groups to the OpenAPI schema the same way other public views do: `@extend_schema`/decorators used in `plane/api/views/module.py`, `tags=["Pages"]`. Mirror only what the neighbours use; don't invent new schema helpers.
- **Tests.** Contract tests use `api_key_client` (`apps/api/plane/tests/conftest.py`). Run with `docker compose -f docker-compose-test.yml run --rm api-tests pytest <path> -v`. Run `./setup.sh` first if `apps/api/.env` is missing.
- **Tooling.** Run `corepack pnpm` (or the PATH shim) so the git pre-commit hook (lint-staged) runs. Never `--no-verify`. New files carry the AGPL header used across `apps/api`.

## Review Focus

1. **Page created through the API, then opened in the web editor.** It shows the HTML content, because the binary is empty and the live server converts it. After a later API update of `description_html`, the editor shows the new content. Test (Task 1): after PUT with new HTML, `description_binary is None` and `description_json == {}`.
2. **Private page of another user.** Retrieve, update, archive and delete all answer 404, and the page doesn't appear in the list (Tasks 1 and 2 tests).
3. **Workspace pages never leak into project page lists**, and project pages never appear in the workspace list. This holds for both the new public lists and the existing internal project list (`GET /api/workspaces/<slug>/projects/<id>/pages/`) (Task 2 test).
4. **Repeated MCP create with the same `external_id`/`external_source`** → 409 carrying the existing id, not a duplicate (Task 1 test).
5. **Guest member tries to create** → 403. A guest without `guest_view_all_features` lists only their own project pages (Task 1 test). A workspace guest can read public workspace pages but not create them (Task 2 test).

---

### Task 1: Project pages in the public API

**Files:**

- Create: `apps/api/plane/api/serializers/page.py`
- Create: `apps/api/plane/api/views/page.py`
- Create: `apps/api/plane/api/urls/page.py`
- Modify: `apps/api/plane/api/serializers/__init__.py`, `apps/api/plane/api/views/__init__.py`, `apps/api/plane/api/urls/__init__.py` (add `page_patterns`)
- Test: `apps/api/plane/tests/contract/api/test_pages.py`

**Interfaces:**

- Produces (Task 2 reuses):

  ```python
  # serializers/page.py
  class PageAPISerializer(BaseSerializer):  # response + create/update validation (fields per Global Constraints)
      collection_id = SerializerMethodField  # always None
      page_collection_id = SerializerMethodField  # always None
      projects = SerializerMethodField  # list[str] of project ids
      parent_id = UUIDField(source="parent_id", required=False, allow_null=True)
  # views/page.py
  class PageScope:  # resolves and enforces one scope
      def __init__(self, request, slug: str, project_id: UUID | None)
      def queryset(self) -> QuerySet[Page]          # visible, non-deleted pages of the scope (privacy + guest rules applied)
      def can_write(self) -> bool                   # ADMIN/MEMBER in scope
      def is_admin(self) -> bool                    # role 20 in scope
      def attach(self, page: Page) -> None          # project: create ProjectPage; workspace: set is_global=True
  class ProjectPageListCreateAPIEndpoint(BaseAPIView)       # GET, POST  projects/<project_id>/pages/
  class ProjectPageDetailAPIEndpoint(BaseAPIView)           # GET, PUT, DELETE  .../pages/<page_id>/
  class ProjectPageArchiveAPIEndpoint(BaseAPIView)          # POST, DELETE  .../pages/<page_id>/archive/
  ```

  Put the shared create, update, archive and delete logic in `PageScope` methods or module-level functions taking a `PageScope`, so Task 2's workspace views stay a few lines each.

- [ ] **Step 1: Write the failing contract tests** in `test_pages.py`. Fixtures: `project` (as in `test_labels.py`, user is admin), `other_user`, `private_page_of_other_user`, `guest` membership. Base URL `f"/api/v1/workspaces/{workspace.slug}/projects/{project.id}/pages/"`.

```python
def test_create_project_page_returns_page(api_key_client, workspace, project):
    r = api_key_client.post(url, {"name": "Spec", "description_html": "<p>Hello</p>"}, format="json")
    assert r.status_code == 201
    body = r.json()
    assert body["name"] == "Spec" and body["description_html"] == "<p>Hello</p>"
    assert body["projects"] == [str(project.id)] and body["collection_id"] is None and body["parent_id"] is None
    assert ProjectPage.objects.filter(page_id=body["id"], project=project).exists()
    assert Page.objects.get(pk=body["id"]).is_global is False

def test_create_requires_name_and_description_html(...): 400 when either is missing
def test_create_with_collection_id_is_rejected(...): 400 {"error": "Collections are not supported"}
def test_create_with_parent_from_other_project_is_rejected(...): 400 {"error": "Parent page not found"}
def test_create_duplicate_external_id_returns_409(...): second POST with same external_id/external_source -> 409, body["id"] == first id
def test_list_excludes_archived_and_other_users_private_pages(...): results ids == {own_private, public}; archived and other's private absent
def test_list_includes_nested_pages_with_parent_id(...)
def test_guest_lists_only_own_pages_without_guest_view_all_features(...)
def test_guest_cannot_create(...): 403
def test_retrieve_private_page_of_other_user_is_404(...)
def test_update_with_put_changes_only_sent_fields(...): PUT {"name": "New"} -> description_html unchanged
def test_update_html_resets_binary(...): page with description_binary=b"x", PUT new html -> binary None, json {}
def test_update_locked_page_is_400(...)
def test_update_archived_page_is_400(...)
def test_archive_then_unarchive_includes_descendants(...): POST archive -> 204, page + child archived_at set; DELETE archive -> both None
def test_archive_by_non_owner_member_is_403(...)
def test_delete_requires_archive(...): DELETE unarchived -> 400; archive; DELETE -> 204; child.parent is None
def test_script_is_stripped_from_html(...): description_html '<p>a</p><script>x()</script>' is stored without the <script> (nh3 sanitizing via validate_html_content)
```

- [ ] **Step 2: Run and check they fail.** Run `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/api/test_pages.py -v`. Expected: FAIL with 404 on every route, because the URLs don't exist.
- [ ] **Step 3: Implement the serializer, `PageScope` (project branch), the three project endpoints and the URL module.** Use `ProjectEntityPermission`, as `module.py` does, for the coarse check. Apply privacy, guest, owner and admin rules in `PageScope`. Wrap multi-row writes (create plus ProjectPage) in `transaction.atomic()`.
- [ ] **Step 4: Run and check they pass.** Same command. Expected: PASS (18 tests). Also run `pytest plane/tests/contract/api -q`. Expected: no regressions.
- [ ] **Step 5: Commit** `KARA-49 feat(api): project pages in the public API`.

---

### Task 2: Workspace pages in the public API

**Files:**

- Modify: `apps/api/plane/api/views/page.py` (workspace branch of `PageScope` + 3 endpoints)
- Modify: `apps/api/plane/api/urls/page.py`
- Test: `apps/api/plane/tests/contract/api/test_workspace_pages.py`

**Interfaces:**

- Consumes: `PageAPISerializer` and `PageScope` from Task 1.
- Produces: `WorkspacePageListCreateAPIEndpoint` (GET, POST `pages/`), `WorkspacePageDetailAPIEndpoint` (GET, PUT, DELETE), `WorkspacePageArchiveAPIEndpoint` (POST, DELETE `.../archive/`).
- Workspace scope rules:
  - **Queryset:** `Page.objects.filter(workspace__slug=slug, is_global=True, projects__isnull=True)` plus the privacy filter.
  - **`can_write`:** workspace role in [20, 15].
  - **`is_admin`:** workspace role 20.
  - **Coarse permission:** `WorkspaceEntityPermission`, which allows reads for members and writes for ADMIN/MEMBER.

- [ ] **Step 1: Write the failing contract tests** (base URL `f"/api/v1/workspaces/{workspace.slug}/pages/"`)

```python
def test_create_workspace_page(api_key_client, workspace):
    r = api_key_client.post(url, {"name": "Handbook", "description_html": "<p>Hi</p>"}, format="json")
    assert r.status_code == 201
    page = Page.objects.get(pk=r.json()["id"])
    assert page.is_global is True and not ProjectPage.objects.filter(page=page).exists()
    assert r.json()["projects"] == []

def test_workspace_list_excludes_project_pages(...)
def test_project_lists_exclude_workspace_pages(...): both the new public list AND the internal session list GET /api/workspaces/<slug>/projects/<id>/pages/ (session_client) exclude the workspace page
def test_workspace_parent_must_be_workspace_page(...): parent_id of a project page -> 400 {"error": "Parent page not found"}
def test_workspace_guest_reads_public_pages_but_cannot_create(...): role 5 -> list 200 with public page; POST 403
def test_workspace_private_page_hidden_from_others(...): retrieve 404, absent from list
def test_workspace_archive_unarchive_delete_flow(...): archive 204 -> delete 204; delete before archive 400
def test_workspace_archive_by_non_owner_member_is_403(...)
def test_non_member_gets_403_or_404(...): user from another workspace -> no access (assert status in {403, 404} and page not leaked)
```

- [ ] **Step 2: Run and check they fail.** Run `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/api/test_workspace_pages.py -v`. Expected: FAIL with 404.
- [ ] **Step 3: Implement the workspace branch of `PageScope`, the three endpoints and the URLs.**
- [ ] **Step 4: Run** both page test files plus `pytest plane/tests/contract -q`. Expected: all PASS.
- [ ] **Step 5: Commit** `KARA-49 feat(api): workspace pages in the public API`.

---

### Task 3: End-to-end check with the real MCP client + docs

**Files:**

- Create: `apps/api/plane/tests/contract/api/test_pages_sdk_contract.py`
- Create: `docs/pages-api.md` (short: endpoints, scopes, rules, MCP usage, the Plan B note).

**Interfaces:**

- Consumes: the routes from Tasks 1 and 2.

- [ ] **Step 1: Write an SDK-shape contract test.** It must not depend on the SDK package being installed in the test image. Assert that every create, retrieve, list and update response validates against field names and types copied from `plane/models/pages.py` (`Page`, `PaginatedPageResponse`), written as a plain dict schema in the test file, plus a list call that follows `next_cursor` once. Include `test_trailing_slash_routes_exist` that resolves the 6 SDK URLs with `django.urls.resolve` (list, detail and archive per scope).
- [ ] **Step 2: Run** `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/api/test_pages_sdk_contract.py -v`. Expected: PASS. If a field mismatch shows up, fix the serializer and re-run Tasks 1 and 2 tests.
- [ ] **Step 3: Manual MCP check against a local stack** (if available; otherwise record it as not run). Start the API locally, create an API key in the UI, and run the MCP with `PLANE_BASE_URL=http://localhost:8000`. Then:
  - `page create` with `project_id` → page visible in the project's Pages UI, with the content rendered in the editor
  - `page update` with new `description_html` → editor shows the new content after reopening
  - `page create` without `project_id` → 201, and the page shows in `page list` without `project_id`
  - `page archive` → `page delete` → 204
- [ ] **Step 4: Write `docs/pages-api.md`** covering: endpoints, scope rules, why `PUT` is a partial update, the binary reset on HTML change, the unsupported collections / work-item page links, and "workspace pages have no web UI until Plan B".
- [ ] **Step 5: Commit** `KARA-49 test(api): pin the pages API to the MCP SDK contract`.

---

## Not in this plan

- **Plan B, workspace pages UI:**
  - internal session API for workspace pages, including `description/` GET/PATCH for the live server
  - `workspace_page` document type in `apps/live`
  - `EPageStoreType.WORKSPACE` store and service in web
  - routes `/:workspaceSlug/pages` and `/:workspaceSlug/pages/:pageId`, and a sidebar entry
  - search results for workspace pages
- **Collections** (`set_collection`, `collection_id`) and **work-item ↔ page links** (`list_workitem_pages`, `attach_to_workitem`, `detach_from_workitem`). These stay 404 or 400; separate tickets if needed.
- **Force-closing an open editor session when the API rewrites `description_html`.** If someone has the page open at that moment, their next autosave can overwrite the API change. This is documented in `docs/pages-api.md`.
- **Write page content through the live server into the existing Y.Doc so API content updates work on pages already opened in the editor (removes the 409 guard).**
