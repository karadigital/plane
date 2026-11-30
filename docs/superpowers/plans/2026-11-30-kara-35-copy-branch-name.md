# KARA-35: Copy a Git Branch Name for a Work Item — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a work item, a user can copy a git branch name that matches the ticket, or the full `git checkout -b <name>` command. This works like Jira's "create branch" helper.

**Architecture:**

- **Frontend only.** No API or model changes.
- **Pure helper** `getWorkItemBranchName` builds `feature/<PROJECT_IDENTIFIER>-<sequence>-<slug-of-title>`. `getGitCheckoutCommand` wraps that name in `git checkout -b`.
- **New component** `WorkItemBranchMenu` is an icon button with a two-item menu (`CustomMenu` from `@plane/ui`). It sits right after the existing "Copy link" button in two places:
  - the work item detail header (`issue-detail-quick-actions.tsx`)
  - the peek overview header (`peek-overview/header.tsx`)

**Tech Stack:** React + MobX (`observer`), `@plane/ui` `CustomMenu`, `@plane/propel` `IconButton`/`Tooltip`/toast, `lucide-react` `GitBranch` icon, `copyTextToClipboard` from `@plane/utils`, `@plane/i18n`, Vitest (jsdom) + `@testing-library/react` in `apps/web`.

**Spec:** Plane work item KARA-35, "[Plane] Create new branch". The ticket says: "We want the branch name to align with the ticket name. In Jira, there's a handy feature that allows you to copy the command to create a new branch that aligns with the ticket name. I haven't found this feature in Plane yet." Decisions from the user (2026-11-30):

- **Format:** `feature/KARA-35-<slug>`. The prefix is always `feature/`, and the identifier stays uppercase. This matches this repo's branches, e.g. `feature/KARA-107-auto-report`.
- **What to copy:** both options, through a small menu: "Copy branch name" and "Copy git checkout command".

**Branch:** `feature/KARA-35-copy-branch-name`, from `master` (`49ef7dd0af`). This feature does not depend on KARA-31 or KARA-33.

## Global Constraints

- **Branch name:** `feature/${projectIdentifier}-${sequenceId}-${slug}`. When the slug is empty, it is `feature/${projectIdentifier}-${sequenceId}`.
- **Slug rules, in order:**
  1. NFKD-normalize and drop combining marks (`é` becomes `e`).
  2. Lowercase.
  3. Replace every run of characters outside `[a-z0-9]` with one `-`.
  4. Trim `-` from both ends.
  5. If longer than **50** characters, cut at the last `-` at or before 50, or hard-cut at 50 if there is no `-`. Trim `-` again.
- The project identifier and sequence id are used as stored, e.g. `KARA` and `35`.
- **Command:** exactly `git checkout -b <branchName>`. The name only contains `[A-Za-z0-9/-]`, so no shell quoting is needed.
- The menu shows only once the project identifier and the sequence id are known. Otherwise nothing renders, so a half-built name like `feature/undefined-35` is never copied.
- Use the same toasts as "Copy link": a SUCCESS toast after copying, an ERROR toast (`toast.error`) if the clipboard write fails.
- New UI text goes through i18n keys in `packages/i18n/src/locales/*/work-item.json` under `issue.branch`, for all 19 locales. Use the `translate` skill. `git checkout -b` is a code token and is never translated.
- New files start with the repo's AGPL copyright header.
- **Tooling:**
  - `pnpm` may not be on PATH; use `corepack pnpm`, or a shim (`exec corepack pnpm "$@"`) so the pre-commit hook runs. Never use `--no-verify`.
  - In a fresh worktree, run `corepack pnpm install` and `corepack pnpm turbo run build --filter='web^...'` before vitest.
  - Vitest on `master` has no `next/navigation` alias, but this feature doesn't need one.
- The pre-commit hook runs `oxlint --fix --deny-warnings`, and the fix can rewrite code. For example, it rewrites `.sort` to `.toSorted`, which `web`'s TypeScript lib rejects. Re-run types after each commit.

## Review Focus

1. **Title with only non-Latin characters or emoji** (e.g. `修复登录`, `🚀`). The slug is empty and the name is `feature/KARA-35`. There must be no trailing `-` and no `--` (Task 1 test).
2. **Long title.** The slug is cut to 50 characters or fewer at a word boundary, and never ends with `-` (Task 1 test).
3. **Accents and punctuation** (`Café: "login" / SSO — v2.0`). The result is `cafe-login-sso-v2-0`. A git-invalid character (`~^:?*[\` or space) never ends up in the name (Task 1 test).
4. **Clipboard blocked** (insecure context or denied permission). An error toast shows, there is no success toast, and nothing crashes (Task 2 test).
5. **Project identifier not loaded yet** (peek opened from a workspace view before the projects load). The menu does not render (Task 2 test).

---

### Task 1: Branch name helpers

**Files:**

- Create: `apps/web/core/components/issues/branch-name/helpers.ts`
- Test: `apps/web/tests/components/issues/branch-name/helpers.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export const BRANCH_PREFIX = "feature/";
  export const BRANCH_SLUG_MAX_LENGTH = 50;
  export const slugifyBranchTitle = (title: string): string;
  export const getWorkItemBranchName = (args: { projectIdentifier: string; sequenceId: number; name: string }): string;
  export const getGitCheckoutCommand = (branchName: string): string;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it("builds feature/<ID>-<seq>-<slug> from the title", () =>
  expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "[Plane] Create new branch" })).toBe(
    "feature/KARA-35-plane-create-new-branch"
  ));
it("removes accents and punctuation", () =>
  expect(slugifyBranchTitle('Café: "login" / SSO — v2.0')).toBe("cafe-login-sso-v2-0"));
it("drops the slug for titles without latin letters or digits", () => {
  expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "修复登录" })).toBe(
    "feature/KARA-35"
  );
  expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 35, name: "🚀 !!" })).toBe("feature/KARA-35");
});
it("cuts long titles at a word boundary within 50 characters", () => {
  const slug = slugifyBranchTitle("Allow users to bulk move many work items between cycles and modules quickly");
  expect(slug).toBe("allow-users-to-bulk-move-many-work-items-between");
  expect(slug.length).toBeLessThanOrEqual(50);
});
it("hard-cuts a single long word", () => expect(slugifyBranchTitle("a".repeat(60))).toBe("a".repeat(50)));
it("only produces characters git allows", () =>
  expect(getWorkItemBranchName({ projectIdentifier: "KARA", sequenceId: 1, name: "a~b^c:d?e*f[g\\h i..j" })).toMatch(
    /^feature\/KARA-1-[a-z0-9]+(-[a-z0-9]+)*$/
  ));
it("builds the git command", () =>
  expect(getGitCheckoutCommand("feature/KARA-35-x")).toBe("git checkout -b feature/KARA-35-x"));
```

- [ ] **Step 2: Run and check they fail**

Run: `corepack pnpm --filter=web exec vitest run tests/components/issues/branch-name/helpers.test.ts`
Expected: FAIL. `@/components/issues/branch-name/helpers` cannot be resolved.

- [ ] **Step 3: Implement the helpers** following the slug rules in Global Constraints. Use `normalize("NFKD").replace(/\p{M}/gu, "")` for the accents.

- [ ] **Step 4: Run and check they pass.** Expected: PASS (7 tests).

- [ ] **Step 5: Commit** `KARA-35 feat(web): build a git branch name from a work item`

---

### Task 2: `WorkItemBranchMenu`, i18n, wire into both headers

**Files:**

- Create: `apps/web/core/components/issues/branch-name/branch-menu.tsx`
- Create: `apps/web/core/components/issues/branch-name/index.ts` (`export * from "./branch-menu";`)
- Modify: `apps/web/core/components/issues/issue-detail/issue-detail-quick-actions.tsx` (render after the Copy link `Tooltip`)
- Modify: `apps/web/core/components/issues/peek-overview/header.tsx` (render after the Copy link `Tooltip`)
- Modify: `packages/i18n/src/locales/*/work-item.json` (all 19 locales)
- Test: `apps/web/tests/components/issues/branch-name/branch-menu.test.tsx`

**Interfaces:**

- Consumes: `getWorkItemBranchName` and `getGitCheckoutCommand` from Task 1.
- Produces:
  ```ts
  type Props = { projectIdentifier: string | undefined; sequenceId: number | undefined; name: string | undefined };
  export const WorkItemBranchMenu: (props: Props) => JSX.Element | null; // observer not needed (pure props)
  ```
- The callers pass these values:
  - Detail header: `projectIdentifier={projectIdentifier}`, `sequenceId={issue.sequence_id}`, `name={issue.name}`.
  - Peek header: `projectIdentifier={projectIdentifier}`, `sequenceId={issueDetails?.sequence_id}`, `name={issueDetails?.name}`.
- New i18n keys in `work-item.json` → `issue.branch`:
  - `"label": "Create branch"` (button tooltip and `ariaLabel`)
  - `"copy_name": "Copy branch name"`
  - `"copy_command": "Copy git checkout command"`
  - `"name_copied": "Branch name copied"`
  - `"command_copied": "Git command copied"`
  - Indonesian (`id`): `"Buat branch"`, `"Salin nama branch"`, `"Salin perintah git checkout"`, `"Nama branch disalin"`, `"Perintah git disalin"`.
  - Other locales: use the `translate` skill. "git checkout" is a code token, so keep it as is.

**Behavior:**

- If `!projectIdentifier`, or `sequenceId` is null/undefined, or `name` is undefined, return `null`.
- The button is `CustomMenu` with:
  - `customButton={<IconButton variant="secondary" size="lg" icon={GitBranch} />}` inside `Tooltip tooltipContent={t("issue.branch.label")}`
  - `placement="bottom-end"`, `closeOnSelect`, `ariaLabel={t("issue.branch.label")}`
- **Item 1, "Copy branch name":** copies `branchName`, then toasts SUCCESS with title `issue.branch.name_copied` and message `common.copied_to_clipboard`.
- **Item 2, "Copy git checkout command":** copies `getGitCheckoutCommand(branchName)`, then toasts SUCCESS with title `issue.branch.command_copied`.
- Under each item, show its value in small monospace text (`font-code text-11 text-tertiary truncate max-w-72`), so the user sees what they are copying.
- **On a copy error:** toast ERROR with title `t("toast.error")`.
- The click handlers call `e.stopPropagation()`. The peek header sits inside a clickable overlay, which is why `handleCopyText` there already does this.

- [ ] **Step 1: Write the failing render tests**

Mock these modules with `vi.mock`:

- `@plane/i18n` (`t` returns the key)
- `@plane/propel/toast` (`setToast: vi.fn()`, `TOAST_TYPE`)
- `@plane/utils`: keep the real module and override `copyTextToClipboard: vi.fn()`, i.e. `vi.importActual` plus the override

Open the menu by clicking the button with `getByRole("button", { name: "issue.branch.label" })`. If `CustomMenu`'s `ariaLabel` does not land on the button, open it via the first button instead.

```tsx
it("copies the branch name", async () => {
  /* open, click "issue.branch.copy_name" -> copyTextToClipboard("feature/KARA-35-plane-create-new-branch"); setToast SUCCESS title "issue.branch.name_copied" */
});
it("copies the git checkout command", async () => {
  /* -> copyTextToClipboard("git checkout -b feature/KARA-35-plane-create-new-branch") */
});
it("shows the values in the menu", async () => {
  /* open -> getByText("feature/KARA-35-plane-create-new-branch") */
});
it("shows an error toast when the clipboard is blocked", async () => {
  /* copyTextToClipboard rejects -> setToast ERROR; no SUCCESS */
});
it("renders nothing until the project identifier is known", () => {
  /* projectIdentifier undefined -> container empty */
});
```

Fixture: `projectIdentifier="KARA"`, `sequenceId={35}`, `name="[Plane] Create new branch"`.

- [ ] **Step 2: Run and check they fail**

Run: `corepack pnpm --filter=web exec vitest run tests/components/issues/branch-name/branch-menu.test.tsx`
Expected: FAIL, because `branch-menu` cannot be resolved.

- [ ] **Step 3: Implement `branch-menu.tsx` and `index.ts`, and add the menu to both headers**

- [ ] **Step 4: Add the i18n keys to all 19 `work-item.json` files** (load the `translate` skill first). Check that every new string parses with `intl-messageformat`, then run `corepack pnpm --filter @plane/i18n run sync:check`. Expected: no missing `issue.branch.*` keys. The pre-existing auto_report gaps are out of scope.

- [ ] **Step 5: Run the whole web suite, types and lint**

Run:

- `corepack pnpm --filter=web exec vitest run`
- `corepack pnpm turbo run check:types --filter=web`
- `corepack pnpm exec oxlint --deny-warnings` on the changed files

Expected: everything passes, and lint reports 0 warnings.

- [ ] **Step 6: Manual check** (`pnpm dev` + API, if available; otherwise record it as not run)
- (a) Open KARA-35 full page. The branch icon sits next to Copy link, and "Copy branch name" pastes `feature/KARA-35-plane-create-new-branch`.
- (b) Peek view: "Copy git checkout command" pastes `git checkout -b feature/KARA-35-plane-create-new-branch`. The peek stays open.
- (c) Run the pasted command in a scratch repo. Git accepts it.

- [ ] **Step 7: Commit** `KARA-35 feat(web): copy a git branch name or checkout command from a work item`
