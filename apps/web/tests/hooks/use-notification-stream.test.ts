/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showDesktopNotification } from "@/lib/desktop-notification";
import { setToast } from "@plane/propel/toast";
import { FakeBroadcastChannel } from "../utils/fake-broadcast-channel";
import { FakeEventSource, setVisibility } from "../utils/fake-event-source";

const showVisible = () => {
  setVisibility("visible");
  document.dispatchEvent(new Event("visibilitychange"));
};

const WORKSPACE_ID = "ws-1";
const WORKSPACE_SLUG = "acme";

const mutateNotifications = vi.fn();
const setUnreadNotificationsCount = vi.fn();
const getUnreadNotificationsCount = vi.fn(async () => undefined);
const navigate = vi.fn();
const markNotificationAsRead = vi.fn(async () => undefined);

let notifications: Record<string, { markNotificationAsRead: typeof markNotificationAsRead; read_at?: string }> = {};
let storedValue: boolean | undefined = true;
let currentWorkspace: { id: string; slug: string } | undefined = { id: WORKSPACE_ID, slug: WORKSPACE_SLUG };

vi.mock("@plane/constants", () => ({ LIVE_BASE_URL: "https://live.plane.test", LIVE_BASE_PATH: "/live" }));
vi.mock("@plane/hooks", () => ({ useLocalStorage: () => ({ storedValue, setValue: vi.fn() }) }));
vi.mock("@plane/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@plane/propel/toast", () => ({ setToast: vi.fn(), TOAST_TYPE: { INFO: "info" } }));
vi.mock("@plane/utils", () => ({
  generateWorkItemLink: () => "/acme/browse/KARA-1/",
  calculateTimeAgo: () => "just now",
}));
vi.mock("react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/lib/desktop-notification", () => ({ showDesktopNotification: vi.fn() }));
vi.mock("@/hooks/store/user", () => ({ useUser: () => ({ data: { id: "user-1" } }) }));
vi.mock("@/hooks/store/use-workspace", () => ({ useWorkspace: () => ({ currentWorkspace }) }));
vi.mock("@/hooks/store/notifications", () => ({
  useWorkspaceNotifications: () => ({
    notifications,
    mutateNotifications,
    setUnreadNotificationsCount,
    getUnreadNotificationsCount,
  }),
}));

// Imported after the mocks so the hook picks them up.
const { useNotificationStream } = await import("@/hooks/use-notification-stream");

const buildEvent = (overrides: Record<string, unknown> = {}, id = "notif-1") => ({
  receiver_id: "user-1",
  workspace_id: WORKSPACE_ID,
  kind: "mention",
  notification: {
    id,
    project: "project-1",
    data: { issue: { id: "issue-1", identifier: "KARA", sequence_id: 1, name: "Fix the stream" } },
    triggered_by_details: { display_name: "William" },
  },
  ...overrides,
});

/** Every notification id the hook told the other tabs it handled. */
const handledIds = (other: FakeBroadcastChannel) =>
  other.received
    .filter((message) => (message as { type: string }).type === "handled")
    .flatMap((message) => (message as { ids: string[] }).ids);

describe("useNotificationStream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeEventSource.install();
    // No BroadcastChannel: a lone tab, which is the behaviour before tabs coordinated.
    FakeBroadcastChannel.uninstall();
    storedValue = true;
    notifications = Object.fromEntries(
      ["notif-1", "notif-2", "notif-3"].map((id) => [id, { markNotificationAsRead, read_at: undefined }])
    );
    currentWorkspace = { id: WORKSPACE_ID, slug: WORKSPACE_SLUG };
    setVisibility("visible");
  });

  afterEach(() => {
    FakeEventSource.restore();
    FakeBroadcastChannel.restore();
    vi.useRealTimers();
  });

  it("opens one stream for the workspace and resyncs the badge when it connects", () => {
    renderHook(() => useNotificationStream());

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.last().url).toContain(`workspace_id=${WORKSPACE_ID}`);
    expect(FakeEventSource.last().url).toContain("/live/notifications/stream");

    act(() => FakeEventSource.last().emitOpen());

    expect(getUnreadNotificationsCount).toHaveBeenCalledWith(WORKSPACE_SLUG);
  });

  it("opens no stream while the feature is switched off", () => {
    storedValue = false;

    renderHook(() => useNotificationStream());

    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("stores a notification and shows a toast while the tab is visible", () => {
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitNotification(buildEvent()));

    expect(mutateNotifications).toHaveBeenCalledTimes(1);
    expect(setUnreadNotificationsCount).toHaveBeenCalledWith("increment", 1, "mentions");
    expect(setToast).toHaveBeenCalledTimes(1);
    expect(showDesktopNotification).not.toHaveBeenCalled();
  });

  it("shows a desktop notification instead while the tab is hidden", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitNotification(buildEvent({ kind: "assigned" })));

    expect(setUnreadNotificationsCount).toHaveBeenCalledWith("increment", 1, "all");
    expect(showDesktopNotification).toHaveBeenCalledTimes(1);
    expect(showDesktopNotification).toHaveBeenCalledWith(expect.objectContaining({ tag: "plane-realtime" }));
    expect(setToast).not.toHaveBeenCalled();
  });

  it("queues a toast while hidden and shows it on return", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitNotification(buildEvent()));
    expect(setToast).not.toHaveBeenCalled();

    act(() => showVisible());
    expect(setToast).toHaveBeenCalledTimes(1);
  });

  it("shows one summary toast on return after several events", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());

    act(() => {
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-3"));
    });
    act(() => showVisible());

    expect(setToast).toHaveBeenCalledTimes(1);
    expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ title: "notification.realtime.summary_title" }));
  });

  it("replaces the desktop notification with a summary during a burst", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());

    act(() => {
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
    });

    expect(showDesktopNotification).toHaveBeenCalledTimes(2);
    expect(showDesktopNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({ tag: "plane-realtime", title: "notification.realtime.summary_title" })
    );
  });

  it("opens the notifications page from the summary desktop notification", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());
    act(() => {
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
    });

    const { onClick } = vi.mocked(showDesktopNotification).mock.calls[1][0];
    act(() => onClick?.());

    expect(navigate).toHaveBeenCalledWith(`/${WORKSPACE_SLUG}/notifications/`);
  });

  it("opens the notifications page from the summary toast", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());
    act(() => {
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
    });
    act(() => showVisible());

    const { onClick } = vi.mocked(setToast).mock.calls[0][0] as { onClick?: () => void };
    act(() => onClick?.());

    expect(navigate).toHaveBeenCalledWith(`/${WORKSPACE_SLUG}/notifications/`);
  });

  it("shows no toast on return after a single desktop notification was clicked", async () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());
    act(() => FakeEventSource.last().emitNotification(buildEvent()));

    const { onClick } = vi.mocked(showDesktopNotification).mock.calls[0][0];
    await act(async () => onClick?.());
    act(() => showVisible());

    expect(setToast).not.toHaveBeenCalled();
  });

  it("shows no toast on return after a summary desktop notification was clicked", () => {
    setVisibility("hidden");
    renderHook(() => useNotificationStream());
    act(() => {
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
      FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
    });

    const { onClick } = vi.mocked(showDesktopNotification).mock.calls[1][0];
    act(() => onClick?.());
    act(() => showVisible());

    expect(setToast).not.toHaveBeenCalled();
  });

  it("drops an event meant for another workspace", () => {
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitNotification(buildEvent({ workspace_id: "ws-2" })));

    expect(mutateNotifications).not.toHaveBeenCalled();
    expect(setToast).not.toHaveBeenCalled();
  });

  it("drops a notification it has already handled", () => {
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitNotification(buildEvent()));
    act(() => FakeEventSource.last().emitNotification(buildEvent()));

    expect(setToast).toHaveBeenCalledTimes(1);
  });

  it("ignores an unparseable frame", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().emitRaw("notification", "not json"));

    expect(mutateNotifications).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("re-opens the stream after the server closes it for good", () => {
    vi.useFakeTimers();
    renderHook(() => useNotificationStream());

    // A non-200 leaves EventSource CLOSED, and it never retries by itself.
    act(() => FakeEventSource.last().failPermanently());
    expect(FakeEventSource.instances).toHaveLength(1);

    act(() => vi.advanceTimersByTime(7_000));

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it("backs off further on each failed re-open", () => {
    vi.useFakeTimers();
    renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().failPermanently());
    act(() => vi.advanceTimersByTime(7_000));
    expect(FakeEventSource.instances).toHaveLength(2);

    act(() => FakeEventSource.last().failPermanently());
    // The second wait is longer than the first, so the same delay changes nothing yet.
    act(() => vi.advanceTimersByTime(7_000));
    expect(FakeEventSource.instances).toHaveLength(2);

    act(() => vi.advanceTimersByTime(10_000));
    expect(FakeEventSource.instances).toHaveLength(3);
  });

  it("stops re-opening once the component unmounts", () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useNotificationStream());

    act(() => FakeEventSource.last().failPermanently());
    unmount();
    act(() => vi.advanceTimersByTime(60_000));

    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("closes the stream when the component unmounts", () => {
    renderHook(() => useNotificationStream()).unmount();

    expect(FakeEventSource.last().closed).toBe(true);
  });

  describe("with other tabs open", () => {
    const CHANNEL = "plane-realtime-notifications";

    /** The other tab, talking over the shared channel. */
    const sibling = () => new FakeBroadcastChannel(CHANNEL);

    const announce = (other: FakeBroadcastChannel, overrides: Record<string, unknown> = {}) =>
      other.send({
        type: "presence",
        tabId: "tab-a",
        workspaceId: WORKSPACE_ID,
        visible: true,
        at: Date.now(),
        ...overrides,
      });

    beforeEach(() => {
      FakeBroadcastChannel.install();
    });

    it("leaves a hidden tab silent while a sibling of the same workspace is visible", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      announce(sibling());

      act(() => FakeEventSource.last().emitNotification(buildEvent()));
      expect(mutateNotifications).toHaveBeenCalledTimes(1);
      expect(setUnreadNotificationsCount).toHaveBeenCalledWith("increment", 1, "mentions");
      expect(showDesktopNotification).not.toHaveBeenCalled();

      act(() => showVisible());
      expect(setToast).not.toHaveBeenCalled();
    });

    it("still notifies when the visible sibling shows another workspace", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      announce(sibling(), { workspaceId: "ws-2" });

      act(() => FakeEventSource.last().emitNotification(buildEvent()));

      expect(showDesktopNotification).toHaveBeenCalledTimes(1);
    });

    it("still notifies when the visible sibling has gone quiet", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      announce(sibling(), { at: Date.now() - 60_000 });

      act(() => FakeEventSource.last().emitNotification(buildEvent()));

      expect(showDesktopNotification).toHaveBeenCalledTimes(1);
    });

    it("skips the queued toast on return when a sibling handled it", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      const other = sibling();

      act(() => FakeEventSource.last().emitNotification(buildEvent()));
      act(() => other.send({ type: "handled", ids: ["notif-1"] }));
      act(() => showVisible());

      expect(setToast).not.toHaveBeenCalled();
    });

    it("skips the queued toast when a sibling handled it before it arrived here", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      const other = sibling();

      act(() => other.send({ type: "handled", ids: ["notif-1"] }));
      act(() => FakeEventSource.last().emitNotification(buildEvent()));
      act(() => showVisible());

      expect(setToast).not.toHaveBeenCalled();
    });

    it("tells the other tabs when it shows a live toast", () => {
      renderHook(() => useNotificationStream());
      const other = sibling();

      act(() => FakeEventSource.last().emitNotification(buildEvent()));

      expect(handledIds(other)).toEqual(["notif-1"]);
    });

    it("tells the other tabs which queued events its return toast covered", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      const other = sibling();
      act(() => {
        FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
        FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
      });

      act(() => showVisible());

      expect(handledIds(other)).toEqual(["notif-1", "notif-2"]);
    });

    it("tells the other tabs when a desktop notification is clicked", () => {
      setVisibility("hidden");
      renderHook(() => useNotificationStream());
      const other = sibling();
      act(() => {
        FakeEventSource.last().emitNotification(buildEvent({}, "notif-1"));
        FakeEventSource.last().emitNotification(buildEvent({}, "notif-2"));
      });

      const { onClick } = vi.mocked(showDesktopNotification).mock.calls[1][0];
      act(() => onClick?.());

      expect(handledIds(other)).toEqual(["notif-1", "notif-2"]);
    });

    it("closes the channel when the component unmounts", () => {
      const { unmount } = renderHook(() => useNotificationStream());
      const own = FakeBroadcastChannel.instances[0];

      unmount();

      expect(own.closed).toBe(true);
    });
  });
});
