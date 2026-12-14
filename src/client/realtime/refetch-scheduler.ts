export type RefetchScheduler = {
  /** Someone else changed the board: refetch soon. */
  request(): void;
  /** Stop: nothing more runs. */
  dispose(): void;
};

/**
 * Turns a stream of "the board changed" messages into as few refetches as possible.
 *
 * - The first request starts a short wait (`delayMs`); requests during it share the refetch.
 *   The wait isn't restarted, so someone dragging cards nonstop can't hold refetches off.
 * - While `isBusy()` (a drag in progress, a drop or our own mutation not yet saved) it checks
 *   again every `retryMs` instead: refetching then would move cards under the pointer, or read
 *   the board before our own change is saved and briefly undo it.
 * - A request while a refetch runs, or a mutation of ours that starts meanwhile
 *   (`changeCount()` moved on), runs one more refetch afterwards, so the last one always sees
 *   the newest state.
 */
export function createRefetchScheduler({
  run,
  isBusy,
  changeCount = () => 0,
  delayMs = 300,
  retryMs = 250,
}: {
  run: () => Promise<unknown>;
  isBusy: () => boolean;
  changeCount?: () => number;
  delayMs?: number;
  retryMs?: number;
}): RefetchScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  let disposed = false;

  function schedule(ms: number) {
    if (timer === null) timer = setTimeout(fire, ms);
  }

  async function fire() {
    timer = null;
    if (disposed) return;
    if (isBusy()) {
      schedule(retryMs);
      return;
    }
    running = true;
    again = false;
    const before = changeCount();
    try {
      await run();
    } catch {
      // Network trouble: the next change or reconnect refetches again.
    } finally {
      running = false;
    }
    if (!disposed && (again || changeCount() !== before)) schedule(delayMs);
  }

  return {
    request() {
      if (disposed) return;
      if (running) again = true;
      else schedule(delayMs);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
