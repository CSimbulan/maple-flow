"use server";

import { revalidatePath } from "next/cache";
import { AccountError } from "@/server/auth/accounts";
import { createApiToken, deleteApiToken, setTokenLabel } from "@/server/auth/api-tokens";
import { auth } from "@/server/auth/config";

// Server actions for the Account page's API Tokens. They need the app's own session: tokens
// are never created or deleted through the API, so a token can't make more tokens.

export type TokenActionResult = { error?: string; token?: string } | null;

async function run(action: (userId: string) => Promise<string | void>): Promise<TokenActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  try {
    const token = await action(session.user.id);
    revalidatePath("/account");
    return token ? { token } : null;
  } catch (err) {
    if (err instanceof AccountError) return { error: err.message };
    throw err;
  }
}

/** Create a token; the result carries the token itself, shown once. */
export async function createTokenAction(input: {
  name: string;
  access: { kind: string; projectId?: string; boardId?: string };
  labelChanges: boolean;
}): Promise<TokenActionResult> {
  return run(async (userId) => (await createApiToken(userId, input)).token);
}

/** Turn a token's "via" label on or off. */
export async function setTokenLabelAction(id: string, on: boolean): Promise<TokenActionResult> {
  return run((userId) => setTokenLabel(userId, id, on));
}

/** Delete a token: it stops working straight away. */
export async function deleteTokenAction(id: string): Promise<TokenActionResult> {
  return run((userId) => deleteApiToken(userId, id));
}
