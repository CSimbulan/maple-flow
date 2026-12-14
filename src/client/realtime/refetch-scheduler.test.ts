import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRefetchScheduler } from "./refetch-scheduler";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A scheduler whose refetches resolve when the test says so. */
function setup() {
  let busy = false;
  let mutations = 0;
  const finishers: (() => void)[] = [];
  const run = vi.fn(() => new Promise<void>((resolve) => finishers.push(resolve)));
  const scheduler = createRefetchScheduler({
    run,
    isBusy: () => busy,
    changeCount: () => mutations,
    delayMs: 300,
    retryMs: 250,
  });
  return {
    scheduler,
    run,
    setBusy: (value: boolean) => (busy = value),
    startMutation: () => mutations++,
    /** Let the oldest unfinished refetch finish. */
    finish: async () => {
      finishers.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

describe("refetch scheduler", () => {
  it("shares one refetch among messages that arrive together", async () => {
    const { scheduler, run, finish } = setup();
    scheduler.request();
    await vi.advanceTimersByTimeAsync(200);
    scheduler.request();
    scheduler.request();
    // Not restarted by the later messages: someone dragging nonstop can't hold it off.
    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(1);
    await finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("waits while a drag or our own mutation is under way", async () => {
    const { scheduler, run, setBusy } = setup();
    setBusy(true);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).not.toHaveBeenCalled();
    setBusy(false);
    await vi.advanceTimersByTimeAsync(250);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("refetches again after a message or our own mutation during a refetch", async () => {
    const { scheduler, run, finish, startMutation } = setup();
    scheduler.request();
    await vi.advanceTimersByTimeAsync(300);
    scheduler.request(); // arrives mid-refetch
    await finish();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2);

    // The refetch may have read the board before our move was saved.
    startMutation();
    await finish();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(3);
    await finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does nothing once disposed", async () => {
    const { scheduler, run } = setup();
    scheduler.request();
    scheduler.dispose();
    scheduler.request();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
