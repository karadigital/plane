/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import type { TRealtimeNotificationEvent } from "@plane/types";
import {
  DESKTOP_TAG,
  createDeliveryState,
  flushOnVisible,
  queueHiddenEvent,
} from "@/components/workspace-notifications/realtime/delivery";

const buildEvent = (id: string) =>
  ({
    receiver_id: "user-1",
    workspace_id: "ws-1",
    kind: "mention",
    notification: { id },
  }) as unknown as TRealtimeNotificationEvent;

const queueAll = (ids: string[]) => {
  let state = createDeliveryState();
  let last: ReturnType<typeof queueHiddenEvent> | undefined;
  for (const id of ids) {
    last = queueHiddenEvent(state, buildEvent(id));
    state = last.state;
  }
  return { state, last: last! };
};

describe("delivery", () => {
  it("uses a single shared desktop tag", () => {
    expect(DESKTOP_TAG).toBe("plane-realtime");
  });

  it("shows the first hidden event on its own", () => {
    const { last } = queueAll(["a"]);
    expect(last.desktop.mode).toBe("single");
  });

  it("summarises the second hidden event with the latest one", () => {
    const second = buildEvent("b");
    const first = queueHiddenEvent(createDeliveryState(), buildEvent("a"));
    const { desktop } = queueHiddenEvent(first.state, second);
    expect(desktop).toEqual({ mode: "summary", count: 2, latest: second });
  });

  it("counts five queued events", () => {
    const { last } = queueAll(["a", "b", "c", "d", "e"]);
    expect(last.desktop).toMatchObject({ mode: "summary", count: 5 });
  });

  it("does not count an id twice", () => {
    const { last, state } = queueAll(["a", "a"]);
    expect(state.pending).toHaveLength(1);
    expect(last.desktop.mode).toBe("single");
  });

  it("does not mutate the previous state", () => {
    const initial = createDeliveryState();
    queueHiddenEvent(initial, buildEvent("a"));
    expect(initial.pending).toEqual([]);
  });

  it("flushes one unread event as a single toast", () => {
    const { state } = queueAll(["a"]);
    const result = flushOnVisible(state, () => true);
    expect(result.toast).toMatchObject({ mode: "single" });
    expect(result.state.pending).toEqual([]);
  });

  it("flushes several unread events as a summary", () => {
    const { state } = queueAll(["a", "b", "c"]);
    const result = flushOnVisible(state, () => true);
    expect(result.toast).toEqual({ mode: "summary", count: 3 });
    expect(result.state.pending).toEqual([]);
  });

  it("shows nothing when everything was read meanwhile", () => {
    const { state } = queueAll(["a", "b"]);
    const result = flushOnVisible(state, () => false);
    expect(result.toast).toBeNull();
    expect(result.state.pending).toEqual([]);
  });

  it("counts only the still-unread events", () => {
    const { state } = queueAll(["a", "b", "c"]);
    const result = flushOnVisible(state, (id) => id === "c");
    expect(result.toast).toMatchObject({ mode: "single" });
  });

  it("returns null for an empty queue", () => {
    expect(flushOnVisible(createDeliveryState(), () => true).toast).toBeNull();
  });
});
