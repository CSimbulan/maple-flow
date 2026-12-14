import { auth } from "@/server/auth/config";
import { canUserOpenBoard } from "@/server/realtime/access";
import { createBoardToken } from "@/server/realtime/ably";
import { realtimeMode } from "@/server/realtime/config";

export const dynamic = "force-dynamic";

/**
 * GET ?board=<id>: an Ably token request for live updates on that board, for a signed-in user
 * who can open it. 404 when they can't (or when live updates don't use Ably).
 */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (realtimeMode() !== "ably") return new Response(null, { status: 404, headers });
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 401, headers });
  const boardId = new URL(request.url).searchParams.get("board") ?? "";
  if (!(await canUserOpenBoard(userId, boardId))) {
    return new Response(null, { status: 404, headers });
  }
  return Response.json(await createBoardToken(userId, boardId), { headers });
}
