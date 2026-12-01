/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EPageAccess, EUserPermissions } from "@plane/constants";
import type { TPage } from "@plane/types";

const SLUG = "acme";
const ME = "user-me";

// The store used by the mocked `usePageStore` / `usePage` hooks, swapped per test.
const storeRef = vi.hoisted(() => ({ current: undefined as any }));
const routerPush = vi.hoisted(() => vi.fn());
const service = vi.hoisted(() => ({ fetchAll: vi.fn(), create: vi.fn() }));

vi.mock("@/services/page", () => ({
  WorkspacePageService: vi.fn(function WorkspacePageService() {
    return service;
  }),
  ProjectPageService: vi.fn(function ProjectPageService() {
    return {};
  }),
}));

vi.mock("@/hooks/store", () => {
  enum EPageStoreType {
    PROJECT = "PROJECT_PAGE",
    WORKSPACE = "WORKSPACE_PAGE",
  }
  return {
    EPageStoreType,
    usePageStore: () => storeRef.current,
    usePage: ({ pageId }: { pageId: string }) => storeRef.current.getPageById(pageId),
  };
});

vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceSlug: SLUG }),
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => `/${SLUG}/pages/`,
}));

vi.mock("@plane/i18n", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

// Row actions pull in members, favorites and menus; they aren't under test here.
vi.mock("@/components/pages/list/block-item-action", () => ({
  BlockItemAction: () => null,
}));

import { WorkspacePagesListHeader } from "@/app/(all)/[workspaceSlug]/(projects)/pages/(list)/header";
import { PagesListRoot } from "@/components/pages/list/root";
import { PageTabNavigation } from "@/components/pages/list/tab-navigation";
import { getWorkspacePageConnectionParams } from "@/components/pages/workspace-page-helpers";
import { EPageStoreType } from "@/hooks/store";
import { WorkspacePageStore } from "@/store/pages/workspace-page.store";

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

const makeStore = async (role: EUserPermissions | undefined) => {
  service.fetchAll.mockResolvedValue([
    makePage({ id: "page-1", name: "Roadmap" }),
    makePage({ id: "page-2", name: "Release notes" }),
  ]);
  const store = new WorkspacePageStore(makeRootStore(role));
  await store.fetchPagesList(SLUG);
  return store;
};

const renderWithRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("workspace pages UI", () => {
  afterEach(() => {
    cleanup();
    routerPush.mockReset();
  });

  it("shows the create button and links rows to /<slug>/pages/<id> for a member", async () => {
    storeRef.current = await makeStore(EUserPermissions.MEMBER);

    renderWithRouter(
      <>
        <WorkspacePagesListHeader />
        <PagesListRoot pageType="public" storeType={EPageStoreType.WORKSPACE} />
      </>
    );

    expect(screen.getByRole("button", { name: "workspace_pages.add_page" })).toBeTruthy();
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toContain(`/${SLUG}/pages/page-1`);
    expect(hrefs).toContain(`/${SLUG}/pages/page-2`);
  });

  it("hides the create button for a guest", async () => {
    storeRef.current = await makeStore(EUserPermissions.GUEST);

    renderWithRouter(
      <>
        <WorkspacePagesListHeader />
        <PagesListRoot pageType="public" storeType={EPageStoreType.WORKSPACE} />
      </>
    );

    expect(screen.queryByRole("button", { name: "workspace_pages.add_page" })).toBeNull();
    // the guest still sees the list
    expect(screen.getByText("Roadmap")).toBeTruthy();
  });

  it("links the list tabs to the workspace pages route when there is no project", () => {
    renderWithRouter(<PageTabNavigation workspaceSlug={SLUG} pageType="public" />);

    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      `/${SLUG}/pages/?type=public`,
      `/${SLUG}/pages/?type=private`,
      `/${SLUG}/pages/?type=archived`,
    ]);
  });

  it("keeps the project tab links for project pages", () => {
    renderWithRouter(<PageTabNavigation workspaceSlug={SLUG} projectId="proj-1" pageType="public" />);

    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs[0]).toBe(`/${SLUG}/projects/proj-1/pages/?type=public`);
  });

  it("builds workspace page editor connection params without a project id", () => {
    const params = getWorkspacePageConnectionParams(SLUG);

    expect(params).toEqual({ documentType: "workspace_page", workspaceSlug: SLUG });
    expect(params).not.toHaveProperty("projectId");
  });
});
