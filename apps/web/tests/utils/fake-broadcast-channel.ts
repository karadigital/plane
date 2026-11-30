/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

type TListener = (event: { data: unknown }) => void;

/**
 * Stands in for BroadcastChannel so a test can play the other tab. Delivery is synchronous
 * and, like the real thing, never reaches the sender itself.
 */
export class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  private static original: unknown;

  closed = false;
  /** Every message this instance received, for asserting on what the other tab said. */
  received: unknown[] = [];
  onmessage: TListener | null = null;
  private listeners = new Set<TListener>();

  constructor(readonly name: string) {
    FakeBroadcastChannel.instances.push(this);
  }

  static install(): void {
    FakeBroadcastChannel.instances = [];
    FakeBroadcastChannel.original = (globalThis as Record<string, unknown>).BroadcastChannel;
    (globalThis as Record<string, unknown>).BroadcastChannel = FakeBroadcastChannel;
  }

  /** What an old browser looks like: no BroadcastChannel at all. */
  static uninstall(): void {
    FakeBroadcastChannel.instances = [];
    FakeBroadcastChannel.original = (globalThis as Record<string, unknown>).BroadcastChannel;
    (globalThis as Record<string, unknown>).BroadcastChannel = undefined;
  }

  static restore(): void {
    (globalThis as Record<string, unknown>).BroadcastChannel = FakeBroadcastChannel.original;
    FakeBroadcastChannel.instances = [];
  }

  addEventListener(type: string, listener: TListener): void {
    if (type === "message") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: TListener): void {
    if (type === "message") this.listeners.delete(listener);
  }

  postMessage(data: unknown): void {
    this.send(data);
  }

  /** What the other tab says. Same as postMessage, named so lint does not take it for window.postMessage. */
  send(data: unknown): void {
    if (this.closed) throw new Error("BroadcastChannel is closed");
    for (const other of FakeBroadcastChannel.instances) {
      if (other === this || other.closed || other.name !== this.name) continue;
      other.deliver(data);
    }
  }

  close(): void {
    this.closed = true;
  }

  private deliver(data: unknown): void {
    this.received.push(data);
    this.onmessage?.({ data });
    this.listeners.forEach((listener) => listener({ data }));
  }
}
