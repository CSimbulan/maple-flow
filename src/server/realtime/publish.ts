import { publishToAbly } from "./ably";
import { realtimeMode } from "./config";
import { emitChanged } from "./local-bus";

/**
 * Tell everyone viewing these boards that they changed, so their browsers refetch. `origin` is
 * the tab that made the change (it skips the message). Failures are logged, never thrown: a
 * change is saved whether or not the live update gets out.
 */
export async function publishBoardChanges(
  boardIds: string[],
  origin: string | null,
): Promise<void> {
  if (boardIds.length === 0) return;
  try {
    switch (realtimeMode()) {
      case "ably":
        await publishToAbly(boardIds, { origin });
        break;
      case "local":
        emitChanged(boardIds, origin);
        break;
      case "off":
        break;
    }
  } catch (err) {
    console.error("[realtime] Couldn't send live updates:", err);
  }
}
