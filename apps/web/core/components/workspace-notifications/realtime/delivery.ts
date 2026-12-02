/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TRealtimeNotificationEvent } from "@plane/types";

/** One tag for every native notification, so a burst replaces itself instead of stacking. */
export const DESKTOP_TAG = "plane-realtime";

export type TPendingEvent = { id: string; event: TRealtimeNotificationEvent };
export type TDeliveryState = { pending: TPendingEvent[] };

export type TDesktopDelivery =
  | { mode: "single"; event: TRealtimeNotificationEvent }
  | { mode: "summary"; count: number; latest: TRealtimeNotificationEvent };

export type TToastDelivery =
  | null
  | { mode: "single"; event: TRealtimeNotificationEvent }
  | { mode: "summary"; count: number };

export const createDeliveryState = (): TDeliveryState => ({ pending: [] });

/** Tab hidden: queue it and say what the single native notification should show now. */
export const queueHiddenEvent = (
  state: TDeliveryState,
  event: TRealtimeNotificationEvent
): { state: TDeliveryState; desktop: TDesktopDelivery } => {
  const id = event.notification.id;
  const pending = state.pending.some((item) => item.id === id) ? state.pending : [...state.pending, { id, event }];
  const latest = pending[pending.length - 1].event;
  const desktop: TDesktopDelivery =
    pending.length === 1 ? { mode: "single", event: latest } : { mode: "summary", count: pending.length, latest };
  return { state: { pending }, desktop };
};

/**
 * Tab visible again: what toast to show, given which ids are still unread, and the ids that
 * toast covers. Always returns an empty queue.
 */
export const flushOnVisible = (
  state: TDeliveryState,
  isUnread: (id: string) => boolean
): { state: TDeliveryState; toast: TToastDelivery; ids: string[] } => {
  const unread = state.pending.filter((item) => isUnread(item.id));
  let toast: TToastDelivery = null;
  if (unread.length === 1) toast = { mode: "single", event: unread[0].event };
  else if (unread.length > 1) toast = { mode: "summary", count: unread.length };
  return { state: createDeliveryState(), toast, ids: unread.map((item) => item.id) };
};

/** Another tab already showed or opened these, so the toast on return would repeat it. */
export const dropHandled = (state: TDeliveryState, ids: readonly string[]): TDeliveryState => {
  const handled = new Set(ids);
  return { pending: state.pending.filter((item) => !handled.has(item.id)) };
};
