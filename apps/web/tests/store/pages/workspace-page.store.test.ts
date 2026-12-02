/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
import { observable, runInAction } from "mobx";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EPageAccess, EUserPermissions } from "@plane/constants";
import type { TPage } from "@plane/types";

const service = vi.hoisted(() => ({
  fetchAll: vi.fn(),
  fetchById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateAccess: vi.fn(),
  remove: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  lock: vi.fn(),
  unlock: vi.fn(),
  updateDescription: vi.fn(),
  duplicate: vi.fn(),
}));

vi.mock("@/services/page", () => ({
  WorkspacePageService: vi.fn(function WorkspacePageService() {
    return service;
  }),
  ProjectPageService: vi.fn(function ProjectPageService() {
    return {};
  }),
}));

import { WorkspacePage } from "@/store/pages/workspace-page";
import { WorkspacePageStore } from "@/store/pages/workspace-page.store";

const SLUG = "acme";
const ME = "user-me";
const OTHER = "user-other";

const makeRootStore = (role: EUserPermissions | undefined) => {
  const getWorkspaceRoleByWorkspaceSlug = (slug: string) => (slug === SLUG ? role : undefined);
  return {
    router: { workspaceSlug: SLUG, projectId: undefined },
    user: {
      data: { id: ME },
      permission: {
        getWorkspaceRoleByWorkspaceSlug,
        allowPermissions: (allowed: EUserPermissions[], _level: string, workspaceSlug?: string) => {
          const current = workspaceSlug ? getWorkspaceRoleByWorkspaceSlug(workspaceSlug) : undefined;
          return !!current && allowed.includes(current);
        },
      },
    },
    favorite: { entityMap: {}, removeFavoriteFromStore: vi.fn() },
  } as any;
};

const makePage = (overrides: Partial<TPage>): TPage =>
  ({
    id: "p",
    name: "Page",
    access: EPageAccess.PUBLIC,
    archived_at: null,
    owned_by: ME,
    project_ids: [],
    label_ids: [],
    is_favorite: false,
    is_locked: false,
    workspace: "ws-1",
    ...overrides,
  }) as TPage;

const PAGES: TPage[] = [
  makePage({ id: "pub-1", name: "Roadmap", access: EPageAccess.PUBLIC }),
  makePage({ id: "pub-2", name: "Release notes", access: EPageAccess.PUBLIC }),
  makePage({ id: "priv-1", name: "My roadmap draft", access: EPageAccess.PRIVATE }),
  makePage({ id: "arch-1", name: "Old roadmap", access: EPageAccess.PUBLIC, archived_at: "2026-11-01" }),
];

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe("WorkspacePageStore", () => {
  beforeEach(() => {
    Object.values(service).forEach((fn) => fn.mockReset());
  });

  it("fetchPagesList stores the fetched pages", async () => {
    service.fetchAll.mockResolvedValue(PAGES);
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));

    const result = await store.fetchPagesList(SLUG, "public");

    expect(service.fetchAll).toHaveBeenCalledWith(SLUG);
    expect(result).toEqual(PAGES);
    expect(sortBy(Object.keys(store.data))).toEqual(["arch-1", "priv-1", "pub-1", "pub-2"]);
    expect(store.getPageById("pub-1")?.name).toBe("Roadmap");
    expect(store.getPageById("pub-1")).toBeInstanceOf(WorkspacePage);
    expect(store.loader).toBeUndefined();
    expect(store.isAnyPageAvailable).toBe(true);
  });

  it("fetchPagesList records an error and rethrows on failure", async () => {
    service.fetchAll.mockRejectedValue({ error: "boom" });
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));

    await expect(store.fetchPagesList(SLUG)).rejects.toEqual({ error: "boom" });
    expect(store.error).toBeDefined();
    expect(store.loader).toBeUndefined();
  });

  it("fetchPageDetails fetches one page and stores it", async () => {
    service.fetchById.mockResolvedValue(makePage({ id: "pub-9", name: "Detail" }));
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));

    const page = await store.fetchPageDetails(SLUG, "pub-9");

    expect(service.fetchById).toHaveBeenCalledWith(SLUG, "pub-9", true);
    expect(page?.id).toBe("pub-9");
    expect(store.getPageById("pub-9")?.name).toBe("Detail");
  });

  it("filters page ids by tab using access and archived_at", async () => {
    service.fetchAll.mockResolvedValue(PAGES);
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));
    await store.fetchPagesList(SLUG);

    expect(sortBy(store.getCurrentWorkspacePageIdsByTab("public"))).toEqual(["pub-1", "pub-2"]);
    expect(store.getCurrentWorkspacePageIdsByTab("private")).toEqual(["priv-1"]);
    expect(store.getCurrentWorkspacePageIdsByTab("archived")).toEqual(["arch-1"]);
    expect(sortBy(store.getCurrentWorkspaceFilteredPageIdsByTab("public"))).toEqual(["pub-1", "pub-2"]);
  });

  it("filters page ids by the search query", async () => {
    service.fetchAll.mockResolvedValue(PAGES);
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));
    await store.fetchPagesList(SLUG);

    store.updateFilters("searchQuery", "ROADMAP");

    expect(store.getCurrentWorkspaceFilteredPageIdsByTab("public")).toEqual(["pub-1"]);
    expect(store.getCurrentWorkspaceFilteredPageIdsByTab("private")).toEqual(["priv-1"]);
    expect(store.getCurrentWorkspaceFilteredPageIdsByTab("archived")).toEqual(["arch-1"]);
    // the unfiltered list ignores the search query
    expect(sortBy(store.getCurrentWorkspacePageIdsByTab("public"))).toEqual(["pub-1", "pub-2"]);
  });

  it("exposes the project-named id helpers as aliases for store-agnostic components", async () => {
    service.fetchAll.mockResolvedValue(PAGES);
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));
    await store.fetchPagesList(SLUG);
    store.updateFilters("searchQuery", "release");

    expect(sortBy(store.getCurrentProjectPageIdsByTab("public"))).toEqual(["pub-1", "pub-2"]);
    expect(store.getCurrentProjectFilteredPageIdsByTab("public")).toEqual(["pub-2"]);
  });

  it("createPage calls service.create(workspaceSlug, data) and adds the page", async () => {
    service.create.mockResolvedValue(makePage({ id: "new-1", name: "New page" }));
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));

    const created = await store.createPage({ name: "New page", access: EPageAccess.PUBLIC });

    expect(service.create).toHaveBeenCalledWith(SLUG, { name: "New page", access: EPageAccess.PUBLIC });
    expect(created?.id).toBe("new-1");
    expect(store.getPageById("new-1")?.name).toBe("New page");
  });

  it("removePage calls service.remove and drops the page", async () => {
    service.fetchAll.mockResolvedValue(PAGES);
    service.remove.mockResolvedValue(undefined);
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.ADMIN));
    await store.fetchPagesList(SLUG);

    await store.removePage({ pageId: "arch-1" });

    expect(service.remove).toHaveBeenCalledWith(SLUG, "arch-1");
    expect(store.getPageById("arch-1")).toBeUndefined();
  });

  describe("when the workspace changes while a fetch is in flight", () => {
    const makeSwitchingRootStore = () => {
      const root = makeRootStore(EUserPermissions.MEMBER);
      root.router = observable({ workspaceSlug: "a", projectId: undefined });
      return root;
    };

    it("drops a page list that resolves for the previous workspace", async () => {
      const pending = deferred<TPage[]>();
      service.fetchAll.mockReturnValue(pending.promise);
      const root = makeSwitchingRootStore();
      const store = new WorkspacePageStore(root);

      const fetching = store.fetchPagesList("a");
      runInAction(() => {
        root.router.workspaceSlug = "b";
      });
      pending.resolve([makePage({ id: "from-a" })]);
      await fetching;

      expect(store.data).toEqual({});
      expect(store.getPageById("from-a")).toBeUndefined();
      expect(store.loader).toBeUndefined();
    });

    it("drops page details that resolve for the previous workspace", async () => {
      const pending = deferred<TPage>();
      service.fetchById.mockReturnValue(pending.promise);
      const root = makeSwitchingRootStore();
      const store = new WorkspacePageStore(root);

      const fetching = store.fetchPageDetails("a", "from-a");
      runInAction(() => {
        root.router.workspaceSlug = "b";
      });
      pending.resolve(makePage({ id: "from-a" }));
      await fetching;

      expect(store.getPageById("from-a")).toBeUndefined();
      expect(store.loader).toBeUndefined();
    });
  });

  it("clearAllFilters resets the filter set", () => {
    const store = new WorkspacePageStore(makeRootStore(EUserPermissions.MEMBER));
    store.updateFilters("filters", { favorites: true });
    store.clearAllFilters();
    expect(store.filters.filters).toEqual({});
  });

  it.each([
    [EUserPermissions.GUEST, false],
    [EUserPermissions.MEMBER, true],
    [EUserPermissions.ADMIN, true],
    [undefined, false],
  ])("canCurrentUserCreatePage for workspace role %s is %s", (role, expected) => {
    const store = new WorkspacePageStore(makeRootStore(role));
    expect(store.canCurrentUserCreatePage).toBe(expected);
  });
});

describe("WorkspacePage permissions", () => {
  const build = (role: EUserPermissions | undefined, overrides: Partial<TPage> = {}) =>
    new WorkspacePage(makeRootStore(role), makePage({ id: "x", ...overrides }));

  it("a member who doesn't own the page can't change access", () => {
    const page = build(EUserPermissions.MEMBER, { owned_by: OTHER });
    expect(page.canCurrentUserChangeAccess).toBe(false);
    expect(page.canCurrentUserArchivePage).toBe(false);
    // but can lock it (any workspace writer can, as in the API) and edit a public page
    expect(page.canCurrentUserLockPage).toBe(true);
    expect(page.canCurrentUserEditPage).toBe(true);
    expect(page.isContentEditable).toBe(true);
  });

  it("the owner can change access and archive", () => {
    const page = build(EUserPermissions.MEMBER, { owned_by: ME });
    expect(page.canCurrentUserChangeAccess).toBe(true);
    expect(page.canCurrentUserArchivePage).toBe(true);
  });

  it("a workspace admin can delete an archived page they don't own", () => {
    const page = build(EUserPermissions.ADMIN, { owned_by: OTHER, archived_at: "2026-11-01" });
    expect(page.canCurrentUserDeletePage).toBe(true);
    expect(page.canCurrentUserArchivePage).toBe(true);
    // access stays owner-only, as the API refuses anyone else
    expect(page.canCurrentUserChangeAccess).toBe(false);
  });

  it("a page can't be deleted before it is archived", () => {
    const page = build(EUserPermissions.ADMIN, { owned_by: ME, archived_at: null });
    expect(page.canCurrentUserDeletePage).toBe(false);
  });

  it("a member who doesn't own an archived page can't delete it", () => {
    const page = build(EUserPermissions.MEMBER, { owned_by: OTHER, archived_at: "2026-11-01" });
    expect(page.canCurrentUserDeletePage).toBe(false);
  });

  it("a guest is read-only", () => {
    const page = build(EUserPermissions.GUEST, { owned_by: OTHER });
    expect(page.canCurrentUserAccessPage).toBe(true);
    expect(page.canCurrentUserEditPage).toBe(false);
    expect(page.isContentEditable).toBe(false);
    expect(page.canCurrentUserDuplicatePage).toBe(false);
    expect(page.canCurrentUserLockPage).toBe(false);
    expect(page.canCurrentUserArchivePage).toBe(false);
    expect(page.canCurrentUserChangeAccess).toBe(false);
  });

  it("archived or locked pages are not content-editable", () => {
    expect(build(EUserPermissions.ADMIN, { archived_at: "2026-11-01" }).isContentEditable).toBe(false);
    expect(build(EUserPermissions.ADMIN, { is_locked: true }).isContentEditable).toBe(false);
  });

  it.each([EUserPermissions.ADMIN, EUserPermissions.MEMBER, EUserPermissions.GUEST])(
    "nobody can favourite or move (role %s)",
    (role) => {
      const page = build(role, { owned_by: ME });
      expect(page.canCurrentUserFavoritePage).toBe(false);
      expect(page.canCurrentUserMovePage).toBe(false);
    }
  );

  it("links to the workspace page route", () => {
    expect(build(EUserPermissions.MEMBER, { id: "abc" }).getRedirectionLink()).toBe("/acme/pages/abc");
  });

  it("routes model actions through the workspace service without a project id", async () => {
    service.archive.mockResolvedValue({ archived_at: "2026-12-01" });
    service.updateAccess.mockResolvedValue(undefined);
    const page = build(EUserPermissions.MEMBER, { id: "abc", owned_by: ME });

    await page.archive({});
    await page.makePrivate({});

    expect(service.archive).toHaveBeenCalledWith(SLUG, "abc");
    expect(service.updateAccess).toHaveBeenCalledWith(SLUG, "abc", { access: EPageAccess.PRIVATE });
    expect(page.archived_at).toBe("2026-12-01");
  });
});
