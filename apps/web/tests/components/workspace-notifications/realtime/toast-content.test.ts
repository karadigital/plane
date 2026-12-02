/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import type { TRealtimeNotificationEvent } from "@plane/types";
import { calculateTimeAgo } from "@plane/utils";
import { getRealtimeToastContent } from "@/components/workspace-notifications/realtime/toast-content";

const t = (key: string, params?: Record<string, unknown>) => (params?.actor ? `${key}:${params.actor}` : key);
const timeAgo = () => "2 minutes ago";
const throwingTimeAgo = (): string => {
  throw new RangeError("Invalid time value");
};

const buildEvent = (
  kind: "mention" | "assigned" = "mention",
  notification: Record<string, unknown> = {}
): TRealtimeNotificationEvent =>
  ({
    kind,
    notification: {
      id: "n1",
      created_at: "2026-11-30T10:00:00Z",
      data: { issue: { id: "i1", identifier: "KARA", sequence_id: 1, name: "Fix login" } },
      triggered_by_details: { display_name: "William" },
      ...notification,
    },
  }) as unknown as TRealtimeNotificationEvent;

describe("getRealtimeToastContent", () => {
  it("describes a mention with the work item and how long ago it happened", () => {
    expect(getRealtimeToastContent(buildEvent("mention"), t, timeAgo)).toEqual({
      title: "notification.realtime.mentioned_you:William",
      message: "KARA-1 Fix login • 2 minutes ago",
      kind: "mention",
    });
  });

  it("describes an assignment", () => {
    const content = getRealtimeToastContent(buildEvent("assigned"), t, timeAgo);
    expect(content.title).toBe("notification.realtime.assigned_you:William");
    expect(content.kind).toBe("assigned");
  });

  it("omits the time when the notification has no created_at", () => {
    const content = getRealtimeToastContent(buildEvent("mention", { created_at: undefined }), t, timeAgo);
    expect(content.message).toBe("KARA-1 Fix login");
  });

  it("omits the bullet when the time cannot be formatted", () => {
    const content = getRealtimeToastContent(buildEvent("mention"), t, () => "");
    expect(content.message).toBe("KARA-1 Fix login");
  });

  it("has no message when the notification has no work item", () => {
    const content = getRealtimeToastContent(buildEvent("mention", { data: {} }), t, timeAgo);
    expect(content.message).toBeUndefined();
  });

  it("falls back to the translated 'someone' when the actor has no name", () => {
    const content = getRealtimeToastContent(buildEvent("mention", { triggered_by_details: undefined }), t, timeAgo);
    expect(content.title).toBe("notification.realtime.mentioned_you:notification.realtime.someone");
  });

  it("keeps the message when the time formatter throws", () => {
    const content = getRealtimeToastContent(buildEvent("mention"), t, throwingTimeAgo);
    expect(content.message).toBe("KARA-1 Fix login");
  });

  it("keeps the message when created_at cannot be parsed by the real formatter", () => {
    const content = getRealtimeToastContent(buildEvent("mention", { created_at: "not-a-date" }), t, calculateTimeAgo);
    expect(content.message).toBe("KARA-1 Fix login");
  });
});
