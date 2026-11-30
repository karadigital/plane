/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TRealtimeNotificationEvent } from "@plane/types";

export type TRealtimeToastContent = { title: string; message?: string; kind: "mention" | "assigned" };

/** Builds the text shared by the in-app toast and the desktop notification. */
export const getRealtimeToastContent = (
  event: TRealtimeNotificationEvent,
  t: (key: string, params?: Record<string, unknown>) => string,
  timeAgo: (time: string) => string
): TRealtimeToastContent => {
  const { notification } = event;
  const actor = notification.triggered_by_details?.display_name ?? t("notification.realtime.someone");
  const kind = event.kind === "mention" ? "mention" : "assigned";
  const title = t(kind === "mention" ? "notification.realtime.mentioned_you" : "notification.realtime.assigned_you", {
    actor,
  });

  const issue = notification.data?.issue;
  if (!issue) return { title, kind };

  const base = `${issue.identifier}-${issue.sequence_id} ${issue.name ?? ""}`.trim();
  let ago = "";
  if (notification.created_at) {
    // An unparseable timestamp makes the formatter throw. The toast must still show without it.
    try {
      ago = timeAgo(notification.created_at);
    } catch {
      ago = "";
    }
  }
  return { title, message: ago ? `${base} • ${ago}` : base, kind };
};
