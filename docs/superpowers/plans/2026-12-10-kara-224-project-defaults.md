# KARA-224 Phase 1: Project Defaults (Features + States) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A newly created project starts with Cycles, Modules, Views and Pages switched on, and with a copy of a template project's states (the KARA project) instead of Plane's hard-coded five states.

**Architecture:** Features: the web create form sends `cycle_view`, `module_view`, `issue_views_view`, `page_view` = `true` in the create payload; the existing post-create "feature selection" step (`ProjectFeatureUpdate`) then shows them already on, so the user can still switch any off. States: a new backend helper `build_initial_project_states()` reads the template project id from the `PROJECT_STATE_TEMPLATE_ID` env setting, copies that project's states (snapshot at creation time), and falls back to `DEFAULT_STATES` when the setting is empty or the template is unusable. Both create endpoints (app `/api/workspaces/<slug>/projects/` and public `/api/v1/workspaces/<slug>/projects/`) call the helper instead of iterating `DEFAULT_STATES`.

**Tech Stack:** Django/DRF + pytest (apps/api), React + react-hook-form + vitest (apps/web).

**Spec:** Plane work item KARA-224 ("[Plane] Ease the process of initiating new project(s)"), Expectation bullets 1–2. Bullet 3 (Plane ↔ Time member sync) is Phase 2 and out of scope.

## Global Constraints

- Default-on features: Cycles (`cycle_view`), Modules (`module_view`), Views (`issue_views_view`), Pages (`page_view`). Intake (`inbox_view`/`intake_view`) stays **off** (not in the ticket's list).
- States are copied "at current time": a snapshot at creation; later edits to the template never touch existing projects, and each project's states stay individually editable (no FK/link to the template).
- Copy per state: `name`, `description`, `color`, `group`, `sequence`, `default`, `is_triage`. Do not copy `external_source`/`external_id`/`slug`; slug = `slugify(name)`.
- Template project id is configuration, not hard-coded: env `PROJECT_STATE_TEMPLATE_ID` (empty by default → upstream `DEFAULT_STATES` behaviour unchanged).
- Template must be in the **same workspace** as the new project and not soft-deleted; otherwise fall back to `DEFAULT_STATES`.
- No DB migration. No new i18n strings.
- Backend tests run via `docker compose -f docker-compose-test.yml run --rm api-tests pytest <path>`; web tests via `pnpm --filter=web test`.

## Review Focus

1. Template project lives in a different workspace (multi-workspace instance) → must fall back to `DEFAULT_STATES`, never leak another workspace's states. (Task 1 test)
2. Template has no state with `default=True`, or several → the new project must end up with exactly one default state (the first in `sequence` order). (Task 1 test)
3. Template's Triage state is hidden by `State.objects` (it excludes `group="triage"`) → read with `State.all_state_objects` so Triage is copied too; soft-deleted template states must not be copied. (Task 1 test)
4. `PROJECT_STATE_TEMPLATE_ID` set to a malformed UUID or a deleted project → no 500; fallback to `DEFAULT_STATES`. (Task 1 test)
5. Existing create flows that already pass feature flags (e.g. `data` prop / templates into `CreateProjectModal`) must win over the new defaults. (Task 3 test)

---

### Task 1: Backend helper that builds a new project's initial states

**Files:**

- Create: `apps/api/plane/utils/project_states.py`
- Modify: `apps/api/plane/settings/common.py` (add setting next to the solidtime block, ~line 372)
- Modify: `apps/api/.env.example` (document `PROJECT_STATE_TEMPLATE_ID=`)
- Test: `apps/api/plane/tests/unit/utils/test_project_states.py`

**Interfaces:**

- Produces: `build_initial_project_states(project: Project, created_by: User) -> list[State]` — unsaved `State` instances for `project`, ready for `State.objects.bulk_create(...)`.
- Produces: setting `settings.PROJECT_STATE_TEMPLATE_ID: str` (`os.environ.get("PROJECT_STATE_TEMPLATE_ID", "")`).

- [ ] **Step 1: Write the failing tests** (`@pytest.mark.unit`, `@pytest.mark.django_db`; use the `workspace` fixture, create projects with `Project.objects.create(name=..., identifier=..., workspace=workspace)` and set the setting with pytest-django's `settings` fixture)

```python
def test_no_template_setting_uses_default_states(settings, workspace, create_user):
    settings.PROJECT_STATE_TEMPLATE_ID = ""
    states = build_initial_project_states(new_project, create_user)
    assert [s.name for s in states] == [d["name"] for d in DEFAULT_STATES]
    assert sum(s.default for s in states) == 1

def test_copies_template_states(settings, workspace, create_user):
    # template: "Backlog"(backlog, default, seq 15000), "In Review"(started, desc "Being checked", #fb923c, seq 43750),
    #           "Triage"(triage, is_triage=True, seq 65000)
    # Create template states with State.all_state_objects.bulk_create([...]) — State.save() overwrites
    # `sequence` with max+15000 on insert, which would break the sequence assertions.
    settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)
    states = build_initial_project_states(new_project, create_user)
    assert [(s.name, s.group, s.color, s.sequence) for s in states] == [
        ("Backlog", "backlog", ..., 15000), ("In Review", "started", "#fb923c", 43750), ("Triage", "triage", ..., 65000)]
    in_review = states[1]
    assert in_review.description == "Being checked"
    assert in_review.project_id == new_project.id and in_review.workspace_id == workspace.id
    assert in_review.created_by == create_user and in_review.slug == "in-review"
    assert in_review.pk is None or not State.all_state_objects.filter(pk=in_review.pk).exists()
    assert [s.is_triage for s in states] == [False, False, True]

def test_skips_soft_deleted_template_states(...):
    # template state deleted via .delete() (soft delete) → not in result

def test_template_in_other_workspace_falls_back(...):
    # template in a second Workspace → names == DEFAULT_STATES names

def test_template_without_states_falls_back(...)

def test_invalid_or_missing_template_id_falls_back(settings, ...):
    for value in ("not-a-uuid", str(uuid4())):
        settings.PROJECT_STATE_TEMPLATE_ID = value
        assert [s.name for s in build_initial_project_states(new_project, create_user)] == [d["name"] for d in DEFAULT_STATES]

def test_exactly_one_default_when_template_has_none_or_many(...):
    # template states all default=False → first by sequence becomes default; two default=True → only the first stays
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/unit/utils/test_project_states.py -v`
Expected: FAIL — `ModuleNotFoundError: plane.utils.project_states`.

- [ ] **Step 3: Add the setting and implement `build_initial_project_states`**

Setting in `common.py` with a one-line comment ("Project whose states are copied into every new project in the same workspace; empty = Plane defaults."). Helper: look up the template with `Project.objects.filter(pk=..., workspace_id=project.workspace_id).first()` inside `try/except (ValueError, ValidationError)` for a malformed id; read states with `State.all_state_objects.filter(project=template, deleted_at__isnull=True).order_by("sequence")`; fall back to `DEFAULT_STATES` (same field mapping the views use today) when there is no setting / template / state. Normalise `default` so exactly one state is default (keep the first `default=True` by sequence, else mark the first state). Never raise.

- [ ] **Step 4: Run tests to verify they pass**

Run: same command as Step 2. Expected: all PASS.

- [ ] **Step 5: Document in `.env.example` and commit**

Add after the solidtime block:

```
# Project whose states are copied into new projects of the same workspace (e.g. KARA). Empty = Plane defaults.
PROJECT_STATE_TEMPLATE_ID=
```

```bash
git add apps/api/plane/utils/project_states.py apps/api/plane/settings/common.py apps/api/.env.example apps/api/plane/tests/unit/utils/test_project_states.py
git commit -m "KARA-224 feat(api): build new project states from a template project"
```

---

### Task 2: Use the helper in both project-create endpoints

**Files:**

- Modify: `apps/api/plane/app/views/project/base.py:281-296` (`ProjectViewSet.create`)
- Modify: `apps/api/plane/api/views/project.py:262-275` (public API create)
- Remove now-unused `DEFAULT_STATES` imports in both files (`base.py:38`, `api/views/project.py:32`) if nothing else uses them.
- Test: `apps/api/plane/tests/contract/app/test_project_app.py` (class `TestProjectAPIPost`), `apps/api/plane/tests/contract/api/test_projects.py` (class `TestProjectListCreateAPIEndpoint`)

**Interfaces:**

- Consumes: `build_initial_project_states(project, created_by) -> list[State]` from Task 1.

- [ ] **Step 1: Write the failing contract tests**

In both test classes add (app uses `session_client` + `/api/workspaces/{slug}/projects/`; public uses `api_key_client` + `/api/v1/...`):

```python
@pytest.mark.django_db
def test_create_project_copies_template_states(self, <client>, workspace, create_user, settings):
    template = Project.objects.create(name="Template", identifier="TPL", workspace=workspace)
    State.objects.bulk_create([  # bulk_create: State.save() would rewrite sequence
        State(project=template, workspace=workspace, name="Backlog", color="#60646C", group="backlog", default=True, sequence=15000),
        State(project=template, workspace=workspace, name="In Review", color="#fb923c", group="started", sequence=43750, description="Being checked"),
    ])
    settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)
    response = <client>.post(url, {"name": "Fresh", "identifier": "FRSH"}, format="json")
    assert response.status_code == 201
    names = list(State.all_state_objects.filter(project_id=response.data["id"]).order_by("sequence").values_list("name", flat=True))
    assert names == ["Backlog", "In Review"]
    # template untouched
    assert State.objects.filter(project=template).count() == 2
```

Plus, in the app class only: `test_create_project_without_template_keeps_default_states` with `settings.PROJECT_STATE_TEMPLATE_ID = ""` asserting the created names equal `[d["name"] for d in DEFAULT_STATES]` (pins today's behaviour).

- [ ] **Step 2: Run to verify the template test fails**

Run: `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/app/test_project_app.py plane/tests/contract/api/test_projects.py -k "template" -v`
Expected: `test_create_project_copies_template_states` FAILS (names are Plane defaults).

- [ ] **Step 3: Replace the `DEFAULT_STATES` list comprehension in both views with `State.objects.bulk_create(build_initial_project_states(serializer.instance, request.user))`**

- [ ] **Step 4: Run the full project contract suites**

Run: `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/contract/app/test_project_app.py plane/tests/contract/api/test_projects.py -v`
Expected: all PASS (existing tests included).

- [ ] **Step 5: Commit**

```bash
git add apps/api/plane/app/views/project/base.py apps/api/plane/api/views/project.py apps/api/plane/tests/contract/app/test_project_app.py apps/api/plane/tests/contract/api/test_projects.py
git commit -m "KARA-224 feat(api): seed new projects with template project states"
```

---

### Task 3: Web create form turns Cycles, Modules, Views, Pages on by default

**Files:**

- Modify: `apps/web/core/components/projects/create/utils.ts` (`getProjectFormValues`)
- Test: `apps/web/tests/components/projects/project-form-values.test.ts`

**Interfaces:**

- Produces: `getProjectFormValues(): Partial<IProject>` now also returns `cycle_view: true, module_view: true, issue_views_view: true, page_view: true`. `root.tsx` already spreads `{ ...getProjectFormValues(), ...data }` into `defaultValues` and submits all form values, so no change there; `data` keeps precedence (Review Focus 5).

- [ ] **Step 1: Write the failing test**

```ts
describe("getProjectFormValues", () => {
  it("enables cycles, modules, views and pages by default", () => {
    expect(getProjectFormValues()).toMatchObject({
      cycle_view: true,
      module_view: true,
      issue_views_view: true,
      page_view: true,
    });
  });
  it("leaves intake off", () => {
    expect(getProjectFormValues()).not.toHaveProperty("inbox_view");
  });
});
```

(If importing `utils.ts` pulls in `getRandomCoverImage` assets that vitest can't resolve, `vi.mock("@/helpers/cover-image.helper", () => ({ getRandomCoverImage: () => "cover" }))`.)

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter=web test -- tests/components/projects/project-form-values.test.ts`
Expected: FAIL on `toMatchObject`.

- [ ] **Step 3: Add the four `true` flags to `getProjectFormValues`**

- [ ] **Step 4: Run test, types and lint**

Run: `pnpm --filter=web test -- tests/components/projects/project-form-values.test.ts && pnpm turbo run check:types check:lint --filter=web`
Expected: PASS, no type or lint errors.

- [ ] **Step 5: Manual check in the app**

`pnpm dev`, create a project from the sidebar: the feature step after "Create project" shows Cycles/Modules/Views/Pages switched on and Intake off; the sidebar shows those four tabs immediately. With `PROJECT_STATE_TEMPLATE_ID` set to the KARA project id in `apps/api/.env`, the new project's Settings → States match KARA's 12 states (+ Triage).

- [ ] **Step 6: Commit**

```bash
git add apps/web/core/components/projects/create/utils.ts apps/web/tests/components/projects/project-form-values.test.ts
git commit -m "KARA-224 feat(web): enable cycles, modules, views and pages on new projects"
```

---

## Deployment note

After merge, set `PROJECT_STATE_TEMPLATE_ID=7b56f8ba-f99d-45cb-bdea-70094c8cbc8b` (KARA) in the production API env and restart the API. Without it, behaviour is identical to today for states.
