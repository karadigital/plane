/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_TTL_MS,
  TAB_SYNC_CHANNEL,
  createTabSync,
  isSiblingVisible,
} from "@/components/workspace-notifications/realtime/tab-sync";
import { FakeBroadcastChannel } from "../../../utils/fake-broadcast-channel";

const NOW = 1_000_000;

describe("isSiblingVisible", () => {
  it("counts a fresh visible sibling of the same workspace", () => {
    expect(isSiblingVisible({ visible: true, workspaceId: "ws-1", at: NOW - 1_000 }, "ws-1", NOW)).toBe(true);
  });

  it("ignores a sibling that last said it was hidden", () => {
    expect(isSiblingVisible({ visible: false, workspaceId: "ws-1", at: NOW }, "ws-1", NOW)).toBe(false);
  });

  it("ignores a sibling that has gone quiet for longer than the TTL", () => {
    expect(isSiblingVisible({ visible: true, workspaceId: "ws-1", at: NOW - PRESENCE_TTL_MS - 1 }, "ws-1", NOW)).toBe(
      false
    );
  });

  it("ignores a sibling showing another workspace", () => {
    expect(isSiblingVisible({ visible: true, workspaceId: "ws-2", at: NOW }, "ws-1", NOW)).toBe(false);
  });

  it("outlives two missed heartbeats only just", () => {
    expect(PRESENCE_TTL_MS).toBe(2 * PRESENCE_HEARTBEAT_MS);
  });
});

describe("createTabSync", () => {
  let visible = true;
  let now = NOW;
  const onHandled = vi.fn();

  const start = (workspaceId = "ws-1") =>
    createTabSync({ workspaceId, isVisible: () => visible, onHandled, now: () => now });

  /** The other tab, as seen through the channel. */
  const sibling = () => new FakeBroadcastChannel(TAB_SYNC_CHANNEL);

  beforeEach(() => {
    vi.clearAllMocks();
    FakeBroadcastChannel.install();
    visible = true;
    now = NOW;
  });

  afterEach(() => {
    FakeBroadcastChannel.restore();
    vi.useRealTimers();
  });

  it("announces its presence when it starts", () => {
    const other = sibling();
    const sync = start();

    expect(other.received).toEqual([
      expect.objectContaining({ type: "presence", workspaceId: "ws-1", visible: true, at: NOW }),
    ]);
    sync.close();
  });

  it("sees a visible sibling of the same workspace", () => {
    const sync = start();
    sibling().send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: true, at: NOW });

    expect(sync.hasVisibleSibling()).toBe(true);
    sync.close();
  });

  it("stops counting a sibling once it says it is hidden", () => {
    const sync = start();
    const other = sibling();
    other.send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: true, at: NOW });
    other.send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: false, at: NOW });

    expect(sync.hasVisibleSibling()).toBe(false);
    sync.close();
  });

  it("stops counting a sibling that went quiet", () => {
    const sync = start();
    sibling().send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: true, at: NOW });
    now = NOW + PRESENCE_TTL_MS + 1;

    expect(sync.hasVisibleSibling()).toBe(false);
    sync.close();
  });

  it("forgets a sibling that said goodbye", () => {
    const sync = start();
    const other = sibling();
    other.send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: true, at: NOW });
    other.send({ type: "bye", tabId: "other" });

    expect(sync.hasVisibleSibling()).toBe(false);
    sync.close();
  });

  it("ignores a visible sibling of another workspace", () => {
    const sync = start();
    sibling().send({ type: "presence", tabId: "other", workspaceId: "ws-2", visible: true, at: NOW });

    expect(sync.hasVisibleSibling()).toBe(false);
    sync.close();
  });

  it("answers a new tab once with its own presence", () => {
    const sync = start();
    const other = sibling();
    other.send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: false, at: NOW });
    other.send({ type: "presence", tabId: "other", workspaceId: "ws-1", visible: false, at: NOW });

    expect(other.received.filter((message) => (message as { type: string }).type === "presence")).toHaveLength(1);
    sync.close();
  });

  it("re-announces on every visibility change", () => {
    const sync = start();
    const other = sibling();
    visible = false;
    document.dispatchEvent(new Event("visibilitychange"));

    expect(other.received.at(-1)).toMatchObject({ type: "presence", visible: false });
    sync.close();
  });

  it("sends a heartbeat only while visible", () => {
    vi.useFakeTimers();
    const sync = start();
    const other = sibling();

    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS);
    expect(other.received).toHaveLength(1);

    visible = false;
    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS);
    expect(other.received).toHaveLength(1);
    sync.close();
  });

  it("shares handled ids and remembers the ones it hears about", () => {
    const sync = start();
    const other = sibling();

    sync.announceHandled(["mine"]);
    other.send({ type: "handled", ids: ["theirs"] });

    expect(other.received.at(-1)).toEqual({ type: "handled", ids: ["mine"] });
    expect(onHandled).toHaveBeenCalledWith(["theirs"]);
    expect(sync.wasHandledElsewhere("theirs")).toBe(true);
    expect(sync.wasHandledElsewhere("mine")).toBe(false);
    sync.close();
  });

  it("says goodbye, stops the heartbeat and closes the channel on close", () => {
    vi.useFakeTimers();
    const sync = start();
    const other = sibling();
    const own = FakeBroadcastChannel.instances[0];

    sync.close();
    vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS * 3);

    expect(other.received).toEqual([expect.objectContaining({ type: "bye" })]);
    expect(own.closed).toBe(true);
  });

  it("degrades to a lone tab without BroadcastChannel", () => {
    FakeBroadcastChannel.uninstall();
    const sync = start();

    expect(sync.hasVisibleSibling()).toBe(false);
    expect(sync.wasHandledElsewhere("anything")).toBe(false);
    expect(() => sync.announceHandled(["a"])).not.toThrow();
    expect(() => sync.close()).not.toThrow();
  });
});
