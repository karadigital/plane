/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IModule } from "@plane/types";
import { ModuleDropdownBase } from "@/components/dropdowns/module/base";

vi.mock("@plane/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, params?: { name?: string }) => (params?.name ? `${key}:${params.name}` : key),
  }),
}));

const MODULES: Record<string, IModule> = {
  m1: { id: "m1", name: "Sprint 1" } as IModule,
};

const getModuleById = (id: string) => MODULES[id] ?? null;

const openAndCreate = (name: string) => {
  fireEvent.click(screen.getByText("open"));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: name } });
  fireEvent.click(screen.getByText(`module.create_option:${name}`, { exact: false }));
};

describe("ModuleDropdownBase create flow", () => {
  afterEach(() => cleanup());

  it("appends the created module to the selection when multiple", async () => {
    const onChange = vi.fn();
    const onCreateModule = vi.fn().mockResolvedValue("m2");
    render(
      <ModuleDropdownBase
        button={<span>open</span>}
        buttonVariant="border-with-text"
        getModuleById={getModuleById}
        moduleIds={["m1"]}
        multiple
        onChange={onChange}
        onCreateModule={onCreateModule}
        projectId="p1"
        value={["m1"]}
      />
    );
    openAndCreate("Sprint 2");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(["m1", "m2"]));
    expect(onCreateModule).toHaveBeenCalledWith("Sprint 2");
  });

  it("replaces the value when single", async () => {
    const onChange = vi.fn();
    render(
      <ModuleDropdownBase
        button={<span>open</span>}
        buttonVariant="border-with-text"
        getModuleById={getModuleById}
        moduleIds={["m1"]}
        multiple={false}
        onChange={onChange}
        onCreateModule={vi.fn().mockResolvedValue("m2")}
        projectId="p1"
        value={null}
      />
    );
    openAndCreate("Sprint 2");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("m2"));
  });

  it("keeps a module selected while the create request was in flight", async () => {
    const onChange = vi.fn();
    let resolveCreate!: (id: string) => void;
    const onCreateModule = vi.fn(() => new Promise<string | undefined>((r) => (resolveCreate = r)));
    const props = {
      button: <span>open</span>,
      buttonVariant: "border-with-text" as const,
      getModuleById,
      moduleIds: ["m1", "m3"],
      multiple: true as const,
      onChange,
      onCreateModule,
      projectId: "p1",
    };
    const { rerender } = render(<ModuleDropdownBase {...props} value={["m1"]} />);
    openAndCreate("Sprint 2");
    // the parent applies another selection before the create request returns
    rerender(<ModuleDropdownBase {...props} value={["m1", "m3"]} />);
    resolveCreate("m2");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(["m1", "m3", "m2"]));
  });

  it("does not change the selection when creation fails", async () => {
    const onChange = vi.fn();
    const onCreateModule = vi.fn().mockResolvedValue(undefined);
    render(
      <ModuleDropdownBase
        button={<span>open</span>}
        buttonVariant="border-with-text"
        getModuleById={getModuleById}
        moduleIds={["m1"]}
        multiple
        onChange={onChange}
        onCreateModule={onCreateModule}
        projectId="p1"
        value={["m1"]}
      />
    );
    openAndCreate("Sprint 2");
    await waitFor(() => expect(onCreateModule).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });
});
