// Runs once when a Next.js server starts (see Next's instrumentation docs): says loudly in the
// server log when production settings are missing, instead of failing later on a sign-up or an
// email. /api/health reports the same.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { missingProductionEnv } = await import("./server/env");
  const missing = missingProductionEnv();
  if (missing.length > 0) {
    console.error(
      `[maple-flow] Missing production settings: ${missing.join(", ")}. ` +
        "Set them in the host's environment variables (see docs/DEPLOYMENT.md).",
    );
  }
}
