/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Combobox } from "@headlessui/react";
import type { IModule } from "@plane/types";
import { ModuleOptions } from "@/components/dropdowns/module/module-options";

vi.mock("@plane/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, params?: { name?: string }) => (params?.name ? `${key}:${params.name}` : key),
  }),
}));

const MODULES: Record<string, IModule> = {
  m1: { id: "m1", name: "Sprint 1" } as IModule,
};

const renderOptions = (onCreateModule?: (name: string) => Promise<void>) =>
  render(
    <Combobox value={[] as string[]} onChange={() => {}} multiple>
      <ModuleOptions
        getModuleById={(id) => MODULES[id] ?? null}
        isOpen
        moduleIds={["m1"]}
        multiple
        placement={undefined}
        referenceElement={null}
        value={[]}
        onCreateModule={onCreateModule}
      />
    </Combobox>
  );

const typeQuery = (value: string) => {
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value } });
  return input;
};

describe("ModuleOptions create row", () => {
  afterEach(() => cleanup());

  it("shows the create row for a new name and calls onCreateModule with the trimmed name", async () => {
    const onCreateModule = vi.fn().mockResolvedValue(undefined);
    renderOptions(onCreateModule);
    typeQuery(" Sprint 2 ");
    fireEvent.click(screen.getByText("module.create_option:Sprint 2", { exact: false }));
    await waitFor(() => expect(onCreateModule).toHaveBeenCalledWith("Sprint 2"));
  });

  it("hides the create row when the name already exists (case-insensitive)", () => {
    renderOptions(vi.fn().mockResolvedValue(undefined));
    typeQuery("sprint 1");
    expect(screen.queryByText("module.create_option", { exact: false })).toBeNull();
  });

  it("never shows the create row without onCreateModule", () => {
    renderOptions();
    typeQuery("New");
    expect(screen.queryByText("module.create_option", { exact: false })).toBeNull();
    expect(screen.getByText("common.search.no_matching_results")).toBeTruthy();
  });

  it("creates on Enter when no option matches, and only once while submitting", async () => {
    let resolve!: () => void;
    const onCreateModule = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    renderOptions(onCreateModule);
    const input = typeQuery("Brand new");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCreateModule).toHaveBeenCalledTimes(1);
    expect(onCreateModule).toHaveBeenCalledWith("Brand new");
    resolve();
    await waitFor(() => expect(screen.queryByText("module.create_option", { exact: false })).toBeNull());
  });
});
