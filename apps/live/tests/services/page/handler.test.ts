/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, it, expect, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { getPageService } from "@/services/page/handler";
import { ProjectPageService } from "@/services/page/project-page.service";
import { WorkspacePageService } from "@/services/page/workspace-page.service";
import type { HocusPocusServerContext, TDocumentTypes } from "@/types";

const buildContext = (overrides: Partial<HocusPocusServerContext> = {}): HocusPocusServerContext => ({
  projectId: null,
  cookie: "session=abc",
  documentType: "workspace_page",
  workspaceSlug: "acme",
  userId: "user-1",
  ...overrides,
});

describe("getPageService", () => {
  it("returns a WorkspacePageService scoped to the workspace for workspace_page", () => {
    const service = getPageService("workspace_page", buildContext());
    expect(service).toBeInstanceOf(WorkspacePageService);
    expect((service as unknown as { basePath: string }).basePath).toBe("/api/workspaces/acme");
  });

  it("throws when workspaceSlug is missing for workspace_page", () => {
    expect(() => getPageService("workspace_page", buildContext({ workspaceSlug: null }))).toThrow(AppError);
    expect(() => getPageService("workspace_page", buildContext({ workspaceSlug: null }))).toThrow(
      "Missing required fields."
    );
  });

  it("throws when the cookie is missing for workspace_page", () => {
    expect(() => getPageService("workspace_page", buildContext({ cookie: "" }))).toThrow("Cookie is required.");
  });

  it("still returns a ProjectPageService for project_page", () => {
    const service = getPageService("project_page", buildContext({ documentType: "project_page", projectId: "proj-1" }));
    expect(service).toBeInstanceOf(ProjectPageService);
    expect((service as unknown as { basePath: string }).basePath).toBe("/api/workspaces/acme/projects/proj-1");
  });

  it("still throws for an unknown document type", () => {
    expect(() => getPageService("nope" as TDocumentTypes, buildContext())).toThrow("Invalid document type");
  });
});

const COOKIE = { Cookie: "session=abc" };

type THttpSeam = {
  get: (url: string, config?: unknown) => Promise<unknown>;
  patch: (url: string, data?: unknown, config?: unknown) => Promise<unknown>;
};

const spyHttp = (service: object) => {
  const seam = service as unknown as THttpSeam;
  const get = vi.spyOn(seam, "get").mockResolvedValue({ data: Buffer.from("x") });
  const patch = vi.spyOn(seam, "patch").mockResolvedValue({ data: {} });
  return { get, patch };
};

describe("page service request URLs", () => {
  const payload = { description_binary: "b64", description_html: "<p></p>", description_json: {} } as never;

  it("workspace service fetches the description binary from the workspace pages endpoint", async () => {
    const service = getPageService("workspace_page", buildContext());
    const { get } = spyHttp(service);
    await service.fetchDescriptionBinary("p1");
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toBe("/api/workspaces/acme/pages/p1/description/");
    expect((get.mock.calls[0][1] as { headers: object }).headers).toMatchObject(COOKIE);
  });

  it("workspace service patches the description binary on the workspace pages endpoint", async () => {
    const service = getPageService("workspace_page", buildContext());
    const { patch } = spyHttp(service);
    await service.updateDescriptionBinary("p1", payload);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch.mock.calls[0][0]).toBe("/api/workspaces/acme/pages/p1/description/");
    expect(patch.mock.calls[0][1]).toBe(payload);
    expect((patch.mock.calls[0][2] as { headers: object }).headers).toMatchObject(COOKIE);
  });

  it("workspace service fetches page details from the workspace pages endpoint", async () => {
    const service = getPageService("workspace_page", buildContext());
    const { get } = spyHttp(service);
    await service.fetchDetails("p1");
    expect(get.mock.calls[0][0]).toBe("/api/workspaces/acme/pages/p1/");
    expect((get.mock.calls[0][1] as { headers: object }).headers).toMatchObject(COOKIE);
  });

  it("project service fetches the description binary from the project pages endpoint", async () => {
    const service = getPageService("project_page", buildContext({ documentType: "project_page", projectId: "pr1" }));
    const { get } = spyHttp(service);
    await service.fetchDescriptionBinary("p1");
    expect(get.mock.calls[0][0]).toBe("/api/workspaces/acme/projects/pr1/pages/p1/description/");
    expect((get.mock.calls[0][1] as { headers: object }).headers).toMatchObject(COOKIE);
  });
});
