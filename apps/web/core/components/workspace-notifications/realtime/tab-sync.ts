/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * Lets the tabs of one browser agree on who notifies. Every tab gets each realtime event,
 * and without this a hidden tab fires a desktop notification while a visible one already
 * shows the toast, then repeats that toast when it is focused later.
 */

export const TAB_SYNC_CHANNEL = "plane-realtime-notifications";

/** How often a visible tab repeats that it is still visible. */
export const PRESENCE_HEARTBEAT_MS = 15_000;

/** Two missed heartbeats and a tab counts as gone, so a crashed tab cannot mute the others. */
export const PRESENCE_TTL_MS = 2 * PRESENCE_HEARTBEAT_MS;

/** Enough to cover anything still queued in a hidden tab. */
const HANDLED_IDS_LIMIT = 200;

export type TSiblingPresence = { visible: boolean; workspaceId: string; at: number };

export type TTabSyncMessage =
  | ({ type: "presence"; tabId: string } & TSiblingPresence)
  | { type: "handled"; ids: string[] }
  | { type: "bye"; tabId: string };

export type TTabSync = {
  /** Another tab of the same workspace is on screen, so it covers every event. */
  hasVisibleSibling: () => boolean;
  /** Another tab already showed or opened this notification. */
  wasHandledElsewhere: (id: string) => boolean;
  /** This tab showed or opened these notifications. */
  announceHandled: (ids: string[]) => void;
  close: () => void;
};

export type TTabSyncOptions = {
  workspaceId: string;
  isVisible?: () => boolean;
  /** Called with the ids another tab handled. */
  onHandled?: (ids: string[]) => void;
  now?: () => number;
};

export const isSiblingVisible = (sibling: TSiblingPresence, workspaceId: string, now: number): boolean =>
  sibling.visible && sibling.workspaceId === workspaceId && now - sibling.at <= PRESENCE_TTL_MS;

const isDocumentVisible = (): boolean => typeof document !== "undefined" && document.visibilityState === "visible";

const createTabId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const isTabSyncMessage = (data: unknown): data is TTabSyncMessage =>
  typeof data === "object" && data !== null && typeof (data as { type?: unknown }).type === "string";

/** What a browser without BroadcastChannel gets: a lone tab, which is how it behaved before. */
const LONE_TAB: TTabSync = {
  hasVisibleSibling: () => false,
  wasHandledElsewhere: () => false,
  announceHandled: () => undefined,
  close: () => undefined,
};

export const createTabSync = ({
  workspaceId,
  isVisible = isDocumentVisible,
  onHandled,
  now = Date.now,
}: TTabSyncOptions): TTabSync => {
  if (typeof BroadcastChannel === "undefined" || !BroadcastChannel) return LONE_TAB;

  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(TAB_SYNC_CHANNEL);
  } catch (error) {
    console.error("tabSync -> open -> error", error);
    return LONE_TAB;
  }

  const tabId = createTabId();
  const siblings = new Map<string, TSiblingPresence>();
  const handledElsewhere = new Set<string>();
  let closed = false;

  const post = (message: TTabSyncMessage) => {
    if (closed) return;
    try {
      // BroadcastChannel.postMessage takes no targetOrigin: it never leaves this origin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      channel.postMessage(message);
    } catch (error) {
      console.error("tabSync -> post -> error", error);
    }
  };

  const announcePresence = () => post({ type: "presence", tabId, workspaceId, visible: isVisible(), at: now() });

  const rememberHandled = (ids: string[]) => {
    for (const id of ids) {
      handledElsewhere.delete(id);
      handledElsewhere.add(id);
    }
    while (handledElsewhere.size > HANDLED_IDS_LIMIT) {
      const oldest = handledElsewhere.values().next().value;
      if (oldest === undefined) break;
      handledElsewhere.delete(oldest);
    }
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    const message = event.data;
    if (!isTabSyncMessage(message)) return;

    if (message.type === "presence") {
      const isNewTab = !siblings.has(message.tabId);
      siblings.set(message.tabId, { visible: message.visible, workspaceId: message.workspaceId, at: message.at });
      // A tab that just opened knows nothing yet. One reply is enough for it to catch up.
      if (isNewTab) announcePresence();
      return;
    }

    if (message.type === "bye") {
      siblings.delete(message.tabId);
      return;
    }

    if (message.type === "handled" && Array.isArray(message.ids)) {
      const ids = message.ids.filter((id): id is string => typeof id === "string");
      rememberHandled(ids);
      onHandled?.(ids);
    }
  };

  const sayBye = () => post({ type: "bye", tabId });

  channel.addEventListener("message", handleMessage as EventListener);
  document.addEventListener("visibilitychange", announcePresence);
  window.addEventListener("pagehide", sayBye);

  // Only visible tabs need a heartbeat: a hidden one already counts as not visible.
  const heartbeat = setInterval(() => {
    if (isVisible()) announcePresence();
  }, PRESENCE_HEARTBEAT_MS);

  announcePresence();

  return {
    hasVisibleSibling: () => {
      const at = now();
      for (const sibling of siblings.values()) {
        if (isSiblingVisible(sibling, workspaceId, at)) return true;
      }
      return false;
    },
    wasHandledElsewhere: (id) => handledElsewhere.has(id),
    announceHandled: (ids) => {
      if (ids.length > 0) post({ type: "handled", ids });
    },
    close: () => {
      if (closed) return;
      sayBye();
      closed = true;
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", announcePresence);
      window.removeEventListener("pagehide", sayBye);
      channel.removeEventListener("message", handleMessage as EventListener);
      channel.close();
    },
  };
};
