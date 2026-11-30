# KARA-37: Realtime Notifications (toast + desktop) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When someone mentions a user or assigns them a work item, the user sees it within seconds:

- **Tab visible:** an in-app toast.
- **Tab hidden:** a native desktop notification, plus a toast waiting for them when they come back.

**Architecture:** Most of this already exists on Alvin's branch `origin/KARA-37-display-notification-in-home`. It is three commits on an old `v1.3.1` base:

- `a354d4f524` feat: realtime push
- `8ae5ff5a80` test setup for web/propel
- `665b90e00e` docs/CORS

The pipeline is `notification_task` → `publish_realtime_notifications` → Redis pub/sub channel `plane:realtime:notifications` → `apps/live` SSE endpoint `/live/notifications/stream` → `useNotificationStream` in web → propel toast (with a "+N more" badge) or the native `Notification` API.

We port those three commits onto `master` (authorship kept with `cherry-pick -x`) and resolve the conflicts. Then we add the three pieces of the ticket the branch lacks:

1. A pure "delivery" module that decides toast vs. desktop vs. queued vs. summary. The hook calls it.
2. A toast icon and relative time, through a new optional `icon` prop on the propel toast.
3. A backend unit test for the publish task, which the branch never had.

**Tech Stack:**

- Django + Celery + Redis (`plane.settings.redis.redis_instance`)
- `apps/live`: Express, SSE, Redis subscriber, vitest
- React + MobX web app (`useNotificationStream`, `@plane/propel/toast` on base-ui)
- Native `Notification` API
- `@plane/i18n` (JSON per namespace), `calculateTimeAgo` from `@plane/utils`
- vitest (web, propel, live) and pytest in Docker (api)

**Spec:** Plane work item KARA-37, "[Plane] Display notification in Home page". The user story, scope, de-duplication logic and acceptance criteria AC1–AC10 are in the ticket description. The "Home page widget", sound, and per-event preferences are explicitly out of scope. Decisions from the user (2026-11-30):

- Port Alvin's branch onto `master` and fill the gaps. Skip the branch's unrelated fork chores (workflows, CODEOWNERS, CONTRIBUTING, DEVELOPMENT.md).
- Add all three gaps:
  - **Hidden-tab fallback + refocus toast:** a toast is queued while the tab is hidden and shown on return if still unread. This also covers users without desktop permission, who today see nothing.
  - **Toast timestamp + type icon** (AC2).
  - **Collapse desktop bursts** into one "N new notifications".

**Branch:** `feature/KARA-37-realtime-notifications`, from `master` (`49ef7dd0af`).

## Global Constraints

- **Only two events push:** a mention, and an assignment where the receiver is the new assignee. Alvin's `get_realtime_kind` defines this, and it stays unchanged. The backend never notifies the actor: `notification_task` excludes `actor_id`, and `mention_id != actor_id`. That covers AC9.
- **Delivery is at-most-once.** Postgres and the tray remain the source of truth. The badge resyncs on every stream `open`.
- **Toast:**
  - Auto-dismiss is `NOTIFICATION_TOAST_TIMEOUT = 8_000` ms. The ticket asks for 5–8 s; Alvin used 10 s, and this plan changes it to 8 s.
  - At most 3 toasts are visible, and the rest show as "+N more". Both come from Alvin's propel change.
  - Clicking a toast opens the work item and marks it read (Alvin's `openWorkItem`).
- **Toast content** (AC2):
  - title: `notification.realtime.mentioned_you` / `assigned_you`
  - message: `"<IDENT>-<seq> <name> • <calculateTimeAgo(created_at)>"`
  - icon: `AtSign` (lucide) for `mention`, `UserPlus` for `assigned`
- **Hidden tab:**
  - Every event goes into a pending queue.
  - With permission `granted`, a native notification shows. The first one uses tag `plane-realtime` and the event's text.
  - Every later event in the same hidden period replaces it, using the same tag, with title `notification.realtime.summary_title` ("{count} new notifications") and body set to the latest event's text.
  - Clicking a single notification opens the work item. Clicking the summary opens `/${workspaceSlug}/notifications/`.
- **On becoming visible:**
  - Close the desktop notifications (Alvin's refocus listener).
  - Then drop queued events that are no longer unread, i.e. `notifications[id]?.read_at` is set.
  - With 1 left, show the normal toast. With 2 or more, show one summary toast (`summary_title`, no icon override) that opens `/${workspaceSlug}/notifications/`. With 0, show nothing.
  - Reset the queue.
- **Desktop permission** is still requested only from the user's click in the tray menu (Alvin's menu items). The ticket allows "or via Settings". The per-device on/off switch stays in localStorage `plane_realtime_notifications_enabled`.
- **i18n:** Alvin's keys move from `en/translations.ts` to `packages/i18n/src/locales/*/notification.json` under `notification.realtime`, in all 19 locales (`translate` skill). Add `summary_title` with the plural forms each locale needs.
- **Deploy config:** `apps/live` needs `CORS_ALLOWED_ORIGINS` and Redis env. Keep Alvin's `.env.example` and `x-live-env` compose additions. Alvin's DEVELOPMENT.md troubleshooting section goes into `docs/realtime-notifications.md`, because `DEVELOPMENT.md` does not exist on `master`.
- **Tooling** (same as KARA-31/33/35):
  - Run `corepack pnpm`, or a PATH shim, so the pre-commit hook runs. Never use `--no-verify`.
  - Build `web^...` before vitest.
  - Re-run types after each commit, because `oxlint --fix` can rewrite code.
  - Backend tests run in Docker: `docker compose -f docker-compose-test.yml run --rm api-tests pytest <path>`.

## Review Focus

1. **Tab hidden and desktop permission not granted** (the default for most users). Nothing native shows, and on return exactly one toast appears for 1 event, or one summary for several. Today they see nothing (Task 4 test).
2. **Read in another tab while hidden.** On return, the queued toast must not appear for a notification already marked read, because the store's `read_at` is set (Task 4 test).
3. **Burst of 5 events while hidden.** One native notification is visible at the end (same tag), with title "5 new notifications". Its click opens the notifications page, not the last work item (Task 4 test).
4. **Event with no `created_at` or an unparseable one.** The message has no `•` suffix and doesn't crash (Task 3 test).
5. **The port does not regress Alvin's behaviour.** His 11 hook tests, 7 toast tests and the live tests all still pass after the merge with `master` (Task 1 verification).

---

### Task 1: Port Alvin's realtime notifications onto master

**Files (from the cherry-picks; conflicts listed):**

- `a354d4f524`:
  - Conflicts in `apps/web/app/(all)/[workspaceSlug]/layout.tsx`: keep `master` and add the `NotificationRealtimeListener` import and mount exactly as Alvin did.
  - Conflicts in `packages/i18n/src/locales/en/translations.ts`: drop that hunk (the file is gone on `master`), and add the 7 keys to `packages/i18n/src/locales/*/notification.json` under `notification.realtime`.
- `8ae5ff5a80`:
  - Conflicts in `package.json`, `apps/web/package.json`, `packages/propel/package.json`, `pnpm-lock.yaml`.
  - Keep `master`'s web vitest setup (its `vitest.config.ts` already matches Alvin's).
  - Take Alvin's propel `test` script and devDeps, plus `packages/propel/vitest.config.ts`, `tsconfig.json`, `tests/`.
  - Take the root `test` script.
  - Regenerate the lockfile with `corepack pnpm install`. Never hand-merge it.
- `665b90e00e`:
  - Keep the compose `CORS_ALLOWED_ORIGINS` line in `x-live-env`.
  - Move the DEVELOPMENT.md section into the new `docs/realtime-notifications.md`.

**Interfaces:**

- Produces (used later):
  - `useNotificationStream()` in `apps/web/core/hooks/use-notification-stream.ts`
  - `showDesktopNotification({ title, body?, icon?, tag?, onClick? })` and `closeAllDesktopNotifications()` in `apps/web/core/lib/desktop-notification.ts`
  - `setToast({ type, title, message?, timeout?, onClick?, actionItems? })` in `@plane/propel/toast`
  - `TRealtimeNotificationEvent { receiver_id; workspace_id; kind: "mention" | "assigned"; notification: TNotification }` in `@plane/types`

- [ ] **Step 1: Cherry-pick in order with `git cherry-pick -x a354d4f524 8ae5ff5a80 665b90e00e`, resolving the conflicts above.** Commit each with Alvin's original message, which `-x` keeps. Add a `Conflicts resolved:` line to each commit body.
- [ ] **Step 2: Add `notification.realtime.*` to all 19 `notification.json` files** (`translate` skill), then check that every string parses with `intl-messageformat`. Fold this into the first cherry-pick's commit, or make it a follow-up commit `KARA-37 chore(i18n): translate realtime notification strings`.
- [ ] **Step 3: Verify the port**
  - Run `corepack pnpm --filter=web exec vitest run` → all pass, including `tests/hooks/use-notification-stream.test.ts` (11).
  - Run `corepack pnpm --filter=@plane/propel test` → 7 pass.
  - Run `corepack pnpm --filter=live test` → all pass.
  - Run `corepack pnpm turbo run check:types --filter=web --filter=live --filter=@plane/propel` → no errors.

---

### Task 2: Backend unit tests for the publish task

**Files:**

- Test: `apps/api/plane/tests/unit/bg_tasks/test_realtime_notification_task.py`

**Interfaces:**

- Consumes (from Task 1): `get_realtime_kind(notification) -> "mention" | "assigned" | None` and `publish_realtime_notifications(notifications)` in `plane/bgtasks/realtime_notification_task.py`.

- [ ] **Step 1: Write the tests.** Use `SimpleNamespace` stand-ins, so no DB is needed. Mark them `@pytest.mark.unit`.

```python
def test_mention_is_pushed(): assert get_realtime_kind(n(sender="in_app:issue_activities:mentioned")) == "mention"
def test_assignment_to_receiver_is_pushed(): assert get_realtime_kind(n(activity={"field": "assignees", "verb": "updated", "new_identifier": RECEIVER})) == "assigned"
def test_assignee_removal_is_not_pushed(): assert get_realtime_kind(n(activity={"field": "assignees", "verb": "updated", "old_identifier": RECEIVER})) is None
def test_assignment_of_someone_else_is_not_pushed(): ...new_identifier=OTHER... is None
def test_other_field_change_is_not_pushed(): ...field="priority"... is None
def test_publish_survives_redis_errors(monkeypatch):  # redis_instance().publish raises -> no exception escapes, log_exception called
```

- [ ] **Step 2: Run** `docker compose -f docker-compose-test.yml run --rm api-tests pytest plane/tests/unit/bg_tasks/test_realtime_notification_task.py -v`
  - Expected: PASS. These pin existing behaviour, so a pass is the goal.
  - To prove the tests can fail, temporarily flip `new_identifier`→`old_identifier` in `get_realtime_kind` and watch `test_assignment_to_receiver_is_pushed` fail. Revert, and record the check in the ledger.
  - If Docker is unavailable, record it as not run, plus the reason.
- [ ] **Step 3: Commit** `KARA-37 test(api): cover which notifications are pushed in realtime`

---

### Task 3: Toast icon + relative time (AC2)

**Files:**

- Modify: `packages/propel/src/toast/toast.tsx`. Add an optional `icon?: React.ReactNode` to the non-loading `SetToastProps`. When it is set, it replaces the type icon inside the same icon bubble.
- Modify: `packages/propel/tests/toast.test.tsx`
- Create: `apps/web/core/components/workspace-notifications/realtime/toast-content.ts`
- Modify: `apps/web/core/hooks/use-notification-stream.ts` (use it; timeout → 8 000)
- Test: `apps/web/tests/components/workspace-notifications/realtime/toast-content.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export type TRealtimeToastContent = { title: string; message?: string; kind: "mention" | "assigned" };
  export const getRealtimeToastContent = (
    event: TRealtimeNotificationEvent,
    t: (key: string, params?: Record<string, unknown>) => string,
    timeAgo: (time: string) => string
  ): TRealtimeToastContent;
  // title: t("notification.realtime.mentioned_you"|"assigned_you", { actor }) (actor falls back to "Someone" as today)
  // message: "<IDENT>-<seq> <name>" + (created_at && timeAgo(created_at) ? ` • ${timeAgo(created_at)}` : ""); undefined when no issue
  ```
- The hook passes `icon={kind === "mention" ? <AtSign …/> : <UserPlus …/>}` (12×12, `text-on-color`) to `setToast`.

- [ ] **Step 1: Failing tests**
  - Propel: `it("shows a custom icon instead of the type icon")` renders `setToast({ type: INFO, title: "t", icon: <span data-testid="custom" /> })` and expects `getByTestId("custom")`.
  - Web:
    - mention → title key `notification.realtime.mentioned_you`, message `"KARA-1 Fix login • 2 minutes ago"`, with a `timeAgo` stub returning `"2 minutes ago"`.
    - assigned → `assigned_you`.
    - no `created_at` → `"KARA-1 Fix login"`.
    - `timeAgo` returns `""` → no bullet.
    - no issue → `message` undefined.
- [ ] **Step 2: Run both and check they fail.** Run `corepack pnpm --filter=@plane/propel test` and `corepack pnpm --filter=web exec vitest run tests/components/workspace-notifications`.
- [ ] **Step 3: Implement.** Add the propel `icon` prop, `getRealtimeToastContent`, and wire it into the hook with `calculateTimeAgo`. Update Alvin's hook test mock of `@plane/utils` to also export `calculateTimeAgo: () => "just now"`.
- [ ] **Step 4: Run propel, the whole web suite and types.** Expect all of them to pass.
- [ ] **Step 5: Commit** `KARA-37 feat: show the notification type and time in realtime toasts`

---

### Task 4: Hidden-tab queue, refocus toast, desktop burst summary

**Files:**

- Create: `apps/web/core/components/workspace-notifications/realtime/delivery.ts` (pure)
- Modify: `apps/web/core/hooks/use-notification-stream.ts`
- Modify: `packages/i18n/src/locales/*/notification.json` to add `notification.realtime.summary_title`:
  - `en`: `"{count, plural, one {# new notification} other {# new notifications}}"`
  - `id`: `"{count, plural, one {# notifikasi baru} other {# notifikasi baru}}"`
  - others via the `translate` skill, with CLDR forms
- Test: `apps/web/tests/components/workspace-notifications/realtime/delivery.test.ts`
- Test: extend `apps/web/tests/hooks/use-notification-stream.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export type TPendingEvent = { id: string; event: TRealtimeNotificationEvent };
  export type TDeliveryState = { pending: TPendingEvent[] };
  export const createDeliveryState = (): TDeliveryState;
  /** Tab hidden: queue it and say what the single native notification should show now. */
  export const queueHiddenEvent = (state: TDeliveryState, event: TRealtimeNotificationEvent)
    : { state: TDeliveryState; desktop: { mode: "single"; event: TRealtimeNotificationEvent } | { mode: "summary"; count: number; latest: TRealtimeNotificationEvent } };
  /** Tab visible again: what toast to show, given which ids are still unread. Always returns an empty queue. */
  export const flushOnVisible = (state: TDeliveryState, isUnread: (id: string) => boolean)
    : { state: TDeliveryState; toast: null | { mode: "single"; event: TRealtimeNotificationEvent } | { mode: "summary"; count: number } };
  export const DESKTOP_TAG = "plane-realtime";
  ```
- Hook changes, using Task 3's `getRealtimeToastContent`:
  - **Hidden branch:** call `queueHiddenEvent`.
    - For `single`, call `showDesktopNotification({ title, body: message, tag: DESKTOP_TAG, onClick: openWorkItem })`.
    - For `summary`, call `showDesktopNotification({ title: t("notification.realtime.summary_title", { count }), body: latest message, tag: DESKTOP_TAG, onClick: openNotificationsPage })`.
  - **Visible:** a `visibilitychange` listener, registered in the same effect and removed on cleanup, runs on `visible`.
    - It calls `flushOnVisible(state, id => !handlersRef.current.notifications[id]?.read_at)`.
    - For `single`, show the normal toast. For `summary`, show `setToast({ type: INFO, title: summary_title(count), timeout: 8000, onClick: openNotificationsPage })`.
  - `openNotificationsPage = () => navigate(`/${workspaceSlug}/notifications/`)`.

- [ ] **Step 1: Failing pure tests** (`delivery.test.ts`)
  - first hidden event → `single`; second → `summary` with count 2 and latest = second; fifth → count 5
  - flush with 1 unread → `single`; with 3 unread → `summary` 3
  - flush where all were read → `null`
  - flush always returns `pending: []`
  - an event whose id is already queued is not counted twice
- [ ] **Step 2: Failing hook tests** (extend Alvin's file; set `document.visibilityState` with `Object.defineProperty(document, "visibilityState", { value, configurable: true })` and fire `visibilitychange`)
  - "queues a toast while hidden and shows it on return": hidden, 1 event, then visible. `setToast` is called once, and before the return it was not called.
  - "shows one summary toast on return after several events": 3 events → `setToast` with title `notification.realtime.summary_title`.
  - "skips the toast on return when the notification was read meanwhile": the store mock's `notifications[id].read_at = "2026-…"` → no `setToast`.
  - "replaces the desktop notification with a summary during a burst": the 2nd call of `showDesktopNotification` has tag `plane-realtime` and the summary title.
- [ ] **Step 3: Run and check the new tests fail.**
- [ ] **Step 4: Implement `delivery.ts` and the hook changes. Add `summary_title` to the 19 locales** and check it with `intl-messageformat` for counts 1, 2, 5 and 1.5.
- [ ] **Step 5: Run the whole web suite, propel, live, types, and lint on the changed files.** Expect everything to pass, with 0 warnings.
- [ ] **Step 6: Manual check** (full stack: api + worker + redis + live + web, if available; otherwise record it as not run). Use two users, A and B, in the same project.
  - (a) B mentions A in a comment. A's visible tab shows a toast within 3 s, with the @ icon, "KARA-n …" and "• less than a minute ago". Clicking it opens the work item, and the tray item is read.
  - (b) A's tab is hidden and A has no desktop permission. B assigns A. When A returns, a toast is waiting.
  - (c) A has granted permission and the tab is hidden. B mentions A 3 times. A single native notification says "3 new notifications", and clicking it opens Notifications.
  - (d) A reads the item in another tab before returning. No toast appears.
- [ ] **Step 7: Commit** `KARA-37 feat(web): queue realtime toasts while the tab is hidden and collapse desktop bursts`
