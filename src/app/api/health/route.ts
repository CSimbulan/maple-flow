import mongoose from "mongoose";
import { connectDb } from "@/server/db/connect";
import { missingProductionEnv } from "@/server/env";

// Always run on request (never cached at build time): it checks live things.
export const dynamic = "force-dynamic";

/**
 * For uptime monitors: 200 { ok: true } when the server has its settings and reaches the
 * database, otherwise 503 with what's wrong. Says nothing secret.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const missing = missingProductionEnv();
  if (missing.length > 0) {
    return Response.json(
      { ok: false, problem: `Missing settings: ${missing.join(", ")}` },
      { status: 503, headers },
    );
  }
  try {
    await connectDb();
    await mongoose.connection.db!.admin().ping();
  } catch {
    return Response.json(
      { ok: false, problem: "Can't reach the database" },
      { status: 503, headers },
    );
  }
  return Response.json({ ok: true }, { headers });
}
