# KARA-224 Phase 2: Plane → Time (solidtime) Member Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Whoever becomes a member of a project in the synced Plane workspace is automatically invited to the Time (solidtime) organization, so nobody is left unable to track time because "we forgot to add them in Time".

**Architecture:** solidtime lets an organization `employee` track time on any **public** project, and every project Plane creates there is public (`client.create_project(..., is_public=True)`). So the only missing step is organization membership, which solidtime grants only through an emailed invitation (`POST /organizations/{org}/invitations {email, role}` → 204; 400 with `key` `user_is_already_member_of_organization` / `invitation_for_the_email_already_exists`). A new `ensure_member()` invites a Plane user unless already a member or already invited. A Celery task runs it for given users; it is enqueued (a) by a `ProjectMember` `post_save` signal and (b) explicitly from the bulk "add members" endpoint (bulk_create fires no signals), and (c) the existing daily `reconcile_solidtime` gets a members pass as the safety net for every other path (invite-accept, auto-join, seeding).

**Tech Stack:** Django, Celery, requests, pytest (`mocker`, `django_capture_on_commit_callbacks`).

**Spec:** Plane work item KARA-224, Expectation bullet 3 ("Add user automatically from Plane to Time and otherwise"); Phase 1 is PR #14. Source of solidtime API behaviour: `solidtime-io/solidtime` `routes/api.php`, `InvitationController::store`, `InvitationService::inviteUser`, `ApiException::render`.

## Global Constraints

- Direction **Plane → Time only**. Time → Plane ("and otherwise") is out of scope: solidtime has no webhooks, and creating Plane workspace/project members from Time needs role/project mapping nobody specified. Recorded as a ruling for the user.
- Gated exactly like the existing sync: nothing happens unless `sync_enabled()` (`SOLIDTIME_SYNC_ENABLED` + `SOLIDTIME_SYNC_WORKSPACE_SLUG`); only projects in that workspace count.
- Invitation role: `"employee"` (constant `INVITE_ROLE`). Never owner/admin.
- Skip users with `is_bot=True`, `is_active=False`, or empty email. Emails are compared lower-cased and stripped.
- Already a member, or already invited → no-op, never an error. Placeholder members (`is_placeholder`) do not count as members (same rule as `find_member`).
- solidtime unavailable → Celery retry with the existing `_handle_error` back-off; other errors logged once.
- No DB migration, no new setting, no frontend change.

## Review Focus

1. A user added to several projects at once (bulk add of 10 members, or one user to many projects) → one invitation per email, never duplicate POSTs in one run. (Task 2/3 tests dedupe user ids)
2. Email case differs between Plane and solidtime (`Akmal@X.co` vs `akmal@x.co`) → treated as the same member. (Task 1 test)
3. Members cache is 60 s stale: a user who just accepted shows as non-member → the 400 `user_is_already_member_of_organization` is treated as success, not an error. (Task 1 test)
4. Member removed from a project (is_active False) or project archived / other workspace → no invitation. (Task 2 tests)
5. Reconcile dry-run must not POST anything. (Task 3 test)

---

### Task 1: solidtime client + `ensure_member`

**Files:**

- Modify: `apps/api/plane/utils/solidtime/client.py` (`SolidtimeError` gets `key`; `_request` fills it from the 400 body; new `create_invitation`, `invalidate_members_cache`)
- Create: `apps/api/plane/utils/solidtime/members.py`
- Modify: `apps/api/plane/utils/solidtime/__init__.py` (export `ensure_member`)
- Test: `apps/api/plane/tests/unit/utils/test_solidtime_client.py`, `apps/api/plane/tests/unit/utils/test_solidtime_members.py`

**Interfaces:**

- Produces: `SolidtimeError(code: str, message: str, key: str | None = None)` with attribute `.key`.
- Produces: `SolidtimeClient.create_invitation(email: str, role: str) -> None` (`POST /invitations`), `SolidtimeClient.invalidate_members_cache() -> None`.
- Produces: `ensure_member(client: SolidtimeClient, email: str, *, dry_run: bool = False) -> str` returning one of `"member"`, `"invited"`, `"already_invited"`, `"would_invite"` (dry run), `"skipped"` (blank email). Constant `INVITE_ROLE = "employee"`.

- [ ] **Step 1: Failing tests**
  - client: `test_create_invitation_posts_email_and_role` (method POST, URL `BASE + "/invitations"`, json `{"email": "a@x.co", "role": "employee"}`, 204 with empty body OK); `test_error_key_is_kept_from_400_body` (400 `{"key": "invitation_for_the_email_already_exists", "message": "m"}` → `SolidtimeError` with `code == "invalid_request"`, `key == "invitation_for_the_email_already_exists"`).
  - members (`MagicMock(spec=SolidtimeClient)`): existing member (case/whitespace-insensitive) → `"member"`, no invite; placeholder with same email → invites; new email → `create_invitation("a@x.co", "employee")`, `"invited"`; 400 key `invitation_for_the_email_already_exists` → `"already_invited"`; key `user_is_already_member_of_organization` → `"member"` and `invalidate_members_cache` called; other `invalid_request` and `unavailable` re-raise; `dry_run=True` → `"would_invite"`, no POST; blank/None email → `"skipped"`.
- [ ] **Step 2: Run, expect FAIL** — `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/unit/utils/test_solidtime_client.py plane/tests/unit/utils/test_solidtime_members.py` → ImportError / AttributeError.
- [ ] **Step 3: Implement.** `create_invitation` lower-cases + strips the email before sending. `ensure_member` checks `client.list_members()` first (reuse `find_member` from `service.py`), then invites.
- [ ] **Step 4: Run, expect PASS** (same command; also the rest of `plane/tests/unit/utils/test_solidtime_*.py` stays green).
- [ ] **Step 5: Commit** `KARA-224 feat(api): invite Plane users to the Time organization`

---

### Task 2: Celery task + triggers (signal and bulk add endpoint)

**Files:**

- Modify: `apps/api/plane/bgtasks/solidtime_sync_task.py` (new task + query helper)
- Modify: `apps/api/plane/utils/solidtime/signals.py` (ProjectMember receiver)
- Modify: `apps/api/plane/app/views/project/member.py` (`ProjectMemberViewSet.create`, after the bulk create)
- Test: `apps/api/plane/tests/unit/bg_tasks/test_solidtime_member_sync.py`, `apps/api/plane/tests/unit/bg_tasks/test_solidtime_sync_signals.py`

**Interfaces:**

- Consumes: `ensure_member` (Task 1), `get_sync_client`, `_handle_error`, `sync_enabled`.
- Produces: `member_emails_for_sync(user_ids: Iterable | None = None) -> list[str]` — distinct lower-cased emails of users that are `is_active=True` `ProjectMember`s of non-archived, non-deleted projects in `SOLIDTIME_SYNC_WORKSPACE_SLUG`, excluding bots, inactive users and blank emails; `None` = all such users; ordered.
- Produces: Celery task `sync_members_to_solidtime(self, user_ids: list[str]) -> dict[str, str]` (email → `ensure_member` result).
- Produces: `enqueue_member_sync(user_ids: Iterable) -> None` in `signals.py` — no-op unless `sync_enabled()`; dedupes, stringifies, and dispatches `sync_members_to_solidtime.delay(ids)` via `transaction.on_commit`.

- [ ] **Step 1: Failing tests**
  - `member_emails_for_sync`: includes active member of synced-workspace project; excludes inactive ProjectMember, archived project, project in another workspace, bot user, `is_active=False` user; user in two projects appears once; `user_ids` filter works.
  - task: with `get_sync_client` patched to a mock client and `ensure_member` patched, returns `{email: result}` for eligible users only; `get_sync_client()` returning None → `None`; `SolidtimeError("unavailable", ...)` → `task.retry` path (assert `Retry` raised, like existing task tests).
  - signal (`django_capture_on_commit_callbacks(execute=True)`, `sync_on` fixture): `ProjectMember.objects.create(...)` → `sync_members_to_solidtime.delay([str(user.id)])`; sync off → not called.
  - endpoint: contract-style test in `test_solidtime_member_sync.py` posting `{"members": [{"member_id": ..., "role": 15}]}` to `/api/workspaces/{slug}/projects/{project_id}/members/` with sync on → `delay` called once with that user id (patched).
- [ ] **Step 2: Run, expect FAIL.** `pytest plane/tests/unit/bg_tasks/test_solidtime_member_sync.py plane/tests/unit/bg_tasks/test_solidtime_sync_signals.py`
- [ ] **Step 3: Implement.** Receiver `post_save` on `ProjectMember`, `dispatch_uid="solidtime_enqueue_member_sync"`, fires when `created` and `instance.is_active`. In `member.py` call `enqueue_member_sync([m["member_id"] for m in members])` right before the response.
- [ ] **Step 4: Run, expect PASS** plus the whole `plane/tests/unit/bg_tasks/test_solidtime_*` and `plane/tests/contract/app/test_project_app.py`.
- [ ] **Step 5: Commit** `KARA-224 feat(api): invite new project members to Time automatically`

---

### Task 3: Daily reconcile + management command members pass

**Files:**

- Modify: `apps/api/plane/bgtasks/solidtime_sync_task.py` (`reconcile_solidtime`)
- Modify: `apps/api/plane/db/management/commands/solidtime_reconcile.py`
- Test: `apps/api/plane/tests/unit/bg_tasks/test_solidtime_member_sync.py`, `apps/api/plane/tests/unit/bg_tasks/test_solidtime_reconcile_command.py`

**Interfaces:**

- Produces: `reconcile_members(client, *, dry_run: bool = False, pause_seconds: float = 0.0, sleep=time.sleep) -> dict` in `members.py`-adjacent task module, stats `{"member": n, "invited": n, "already_invited": n, "would_invite": n, "errors": n}`; `SolidtimeError` other than `unavailable` counts as an error and continues; `unavailable` raises.
- `reconcile_solidtime(...)` result gains key `"__members__"` (only when `project_identifier` is None and `rename_from` is None).
- Command prints `members: member=.. invited=.. already_invited=.. would_invite=.. errors=..` and gains `--skip-members`.

- [ ] **Step 1: Failing tests** — reconcile with two eligible users (one member, one new) → `{"member": 1, "invited": 1, ...}`; `dry_run=True` → `would_invite=1`, `create_invitation` never called; `reconcile_solidtime(project_identifier="X")` has no `"__members__"`; command output line present, and absent with `--skip-members`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** (pause after each real invitation, like `reconcile_project`).
- [ ] **Step 4: Run, expect PASS** plus full `plane/tests/unit/bg_tasks/test_solidtime_*` and `plane/tests/unit/utils/test_solidtime_*`.
- [ ] **Step 5: Commit** `KARA-224 feat(api): reconcile Time organization members daily`

---

## Deployment note (updated after final review)

Member sync is behind a new flag `SOLIDTIME_MEMBER_SYNC_ENABLED` (default off), on top of `SOLIDTIME_SYNC_ENABLED`. Only project members with role Member/Admin are invited (guests are excluded: a solidtime employee can see every public project and task name). The solidtime token must belong to an owner/admin (only they have `invitations:create`).

1. `python manage.py solidtime_reconcile --dry-run` — check the `members:` line (`would_invite=N`).
2. `python manage.py solidtime_reconcile` — backfill invitations (the command runs the members pass even while the flag is off; `--skip-members` to opt out).
3. Set `SOLIDTIME_MEMBER_SYNC_ENABLED=1` and restart API + worker + beat: new project members are invited immediately, and the daily reconcile catches the rest.

Invited users receive solidtime's invitation email and must open it (solidtime offers no API to add a member without consent).
