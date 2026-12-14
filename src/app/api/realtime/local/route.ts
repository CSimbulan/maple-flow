import { auth } from "@/server/auth/config";
import { canUserOpenBoard } from "@/server/realtime/access";
import { realtimeMode } from "@/server/realtime/config";
import { subscribeLocal } from "@/server/realtime/local-bus";

export const dynamic = "force-dynamic";

/** A comment line now and then, so nothing between here and the browser closes a quiet stream. */
const HEARTBEAT_MS = 25_000;

/**
 * Development and tests only (realtimeMode "local"): GET ?board=<id>&present=0|1 streams that
 * board's live updates as Server-Sent Events, standing in for Ably. "changed" events carry the
 * tab that made the change; "presence" events list who's present. With present=1 the caller
 * counts as present until the stream closes. 404 in production or if they can't open the board.
 */
export async function GET(request: Request) {
  if (realtimeMode() !== "local") return new Response(null, { status: 404 });
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 401 });
  const params = new URL(request.url).searchParams;
  const boardId = params.get("board") ?? "";
  if (!(await canUserOpenBoard(userId, boardId))) return new Response(null, { status: 404 });
  const present = params.get("present") === "1";

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup(); // the stream is already closed
        }
      };
      // Reconnect after a second if the connection drops (the browser does this itself).
      send("retry: 1000\n\n");
      const unsubscribe = subscribeLocal(boardId, userId, present, (event) =>
        send(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
      );
      const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        cleanup = () => {};
      };
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform keeps compression from buffering the stream.
      "Cache-Control": "no-store, no-transform",
    },
  });
}
