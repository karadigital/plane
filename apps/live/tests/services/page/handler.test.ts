/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, it, expect } from "vitest";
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
