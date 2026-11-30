/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notificationRegistry } from "@/lib/notification-registry";

let resolveAuth: (userId: string | undefined) => void = () => undefined;

vi.mock("@/lib/auth-cache", () => ({
  resolveCachedUserId: () =>
    new Promise<string | undefined>((resolve) => {
      resolveAuth = resolve;
    }),
}));
vi.mock("@/services/user.service", () => ({ UserService: vi.fn() }));

const { NotificationController } = await import("@/controllers/notification.controller");

/** Just enough of an http request/response pair for the stream handler. */
class FakeRequest extends EventEmitter {
  destroyed = false;
  headers = { cookie: "session=abc" };
  query = { workspace_id: "ws-1" };
}

class FakeResponse extends EventEmitter {
  writableEnded = false;
  closed = false;
  chunks: string[] = [];
  socket = { setNoDelay: vi.fn() };
  writeHead = vi.fn();
  flushHeaders = vi.fn();
  status = vi.fn(() => this);
  json = vi.fn(() => this);
  write = vi.fn((chunk: string) => {
    this.chunks.push(chunk);
    return true;
  });
  end = vi.fn(() => {
    this.writableEnded = true;
  });
}

/** What the socket does when the browser goes away. */
const disconnect = (req: FakeRequest, res: FakeResponse) => {
  req.destroyed = true;
  res.closed = true;
  req.emit("close");
  res.emit("close");
};

const openStream = (req: FakeRequest, res: FakeResponse) =>
  new NotificationController().stream(req as unknown as Request, res as unknown as Response);

describe("NotificationController.stream", () => {
  beforeEach(() => {
    notificationRegistry.closeAll();
  });

  afterEach(() => {
    notificationRegistry.closeAll();
  });

  it("registers a stream once the user is authenticated", async () => {
    const req = new FakeRequest();
    const res = new FakeResponse();

    const pending = openStream(req, res);
    resolveAuth("user-1");
    await pending;

    expect(notificationRegistry.size()).toBe(1);
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.any(Object));
  });

  it("unregisters the stream when the client disconnects", async () => {
    const req = new FakeRequest();
    const res = new FakeResponse();
    const pending = openStream(req, res);
    resolveAuth("user-1");
    await pending;

    disconnect(req, res);

    expect(notificationRegistry.size()).toBe(0);
  });

  it("unregisters the stream when only the response reports the close", async () => {
    const req = new FakeRequest();
    const res = new FakeResponse();
    const pending = openStream(req, res);
    resolveAuth("user-1");
    await pending;

    res.closed = true;
    res.emit("close");

    expect(notificationRegistry.size()).toBe(0);
  });

  it("registers nothing when the client left while it was being authenticated", async () => {
    const req = new FakeRequest();
    const res = new FakeResponse();

    const pending = openStream(req, res);
    // The close event fires during the auth await, before any listener exists.
    disconnect(req, res);
    resolveAuth("user-1");
    await pending;

    expect(notificationRegistry.size()).toBe(0);
    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.write).not.toHaveBeenCalled();
  });
});
