/**
 * AutoLocker — inactivity timer that locks the vault after a period with no
 * activity (DESIGN.md §4). Pure and timer-injectable so it is unit-testable with
 * fake timers; it has no Electron dependency.
 *
 * Lifecycle: arm() on unlock/create, touch() on each authenticated operation,
 * disarm() on lock. When the timer elapses it calls onExpire exactly once.
 */

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface TimerPort {
  set(fn: () => void, ms: number): TimerHandle;
  clear(h: TimerHandle): void;
}

const realTimers: TimerPort = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h),
};

export class AutoLocker {
  readonly #timeoutMs: number;
  readonly #onExpire: () => void;
  readonly #timers: TimerPort;
  #handle: TimerHandle | null = null;
  #armed = false;

  constructor(timeoutMs: number, onExpire: () => void, timers: TimerPort = realTimers) {
    this.#timeoutMs = timeoutMs;
    this.#onExpire = onExpire;
    this.#timers = timers;
  }

  get isArmed(): boolean {
    return this.#armed;
  }

  /** Begin (or restart) the inactivity countdown. */
  arm(): void {
    this.#armed = true;
    this.#reschedule();
  }

  /** Reset the countdown on activity. No-op if not armed. */
  touch(): void {
    if (this.#armed) this.#reschedule();
  }

  /** Stop the countdown (e.g. after a manual lock). */
  disarm(): void {
    this.#armed = false;
    if (this.#handle !== null) {
      this.#timers.clear(this.#handle);
      this.#handle = null;
    }
  }

  #reschedule(): void {
    if (this.#handle !== null) this.#timers.clear(this.#handle);
    this.#handle = this.#timers.set(() => {
      this.#handle = null;
      this.#armed = false;
      this.#onExpire();
    }, this.#timeoutMs);
  }
}
