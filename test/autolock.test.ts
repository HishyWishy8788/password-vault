import { describe, expect, it, vi } from "vitest";
import { AutoLocker, type TimerPort } from "../src/ipc/autolock.js";

/** A controllable fake timer port with a single pending callback. */
function fakeTimers() {
  let pending: (() => void) | null = null;
  let nextId = 1;
  const port: TimerPort = {
    set: (fn) => {
      pending = fn;
      return nextId++ as unknown as ReturnType<typeof setTimeout>;
    },
    clear: () => {
      pending = null;
    },
  };
  return { port, fire: () => pending?.(), get pending() { return pending; } };
}

describe("AutoLocker", () => {
  it("fires onExpire once after arm, when the timer elapses", () => {
    const t = fakeTimers();
    const onExpire = vi.fn();
    const lock = new AutoLocker(1000, onExpire, t.port);
    lock.arm();
    expect(lock.isArmed).toBe(true);
    t.fire();
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(lock.isArmed).toBe(false);
  });

  it("touch reschedules, so expiry only fires after sustained inactivity", () => {
    const t = fakeTimers();
    const onExpire = vi.fn();
    const lock = new AutoLocker(1000, onExpire, t.port);
    lock.arm();
    lock.touch();
    lock.touch();
    t.fire(); // only the latest timer remains
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("disarm cancels a pending expiry", () => {
    const t = fakeTimers();
    const onExpire = vi.fn();
    const lock = new AutoLocker(1000, onExpire, t.port);
    lock.arm();
    lock.disarm();
    expect(t.pending).toBeNull();
    expect(lock.isArmed).toBe(false);
  });

  it("touch is a no-op before arm", () => {
    const t = fakeTimers();
    const lock = new AutoLocker(1000, vi.fn(), t.port);
    lock.touch();
    expect(t.pending).toBeNull();
  });
});
