import type { ReactNode } from "react";
import type { AvatarOption } from "@/server/auth/accounts";
import { signOut } from "@/server/auth/config";
import { channelNamespace, realtimeMode } from "@/server/realtime/config";
import { AppFrame } from "./AppFrame";

type ShellUser = {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  /** Whether their email is confirmed (false shows the confirm-your-email banner). */
  verified?: boolean;
  /** Set when they should be asked, once, to pick an avatar from these. */
  avatarChoices?: AvatarOption[] | null;
};

async function signOutAction() {
  "use server";
  await signOut({ redirectTo: "/signin" });
}

/** Signed-in page frame: top bar, projects sidebar and main area. Server component. */
export function AppShell({
  user,
  orgId,
  sidebar,
  children,
}: {
  user: ShellUser;
  orgId?: string;
  sidebar?: "docked" | "drawer";
  children: ReactNode;
}) {
  return (
    <AppFrame
      user={{
        id: user.id,
        name: user.name ?? null,
        email: user.email ?? null,
        image: user.image ?? null,
        verified: user.verified !== false,
      }}
      avatarChoices={user.avatarChoices ?? null}
      signOutAction={signOutAction}
      orgId={orgId}
      sidebar={sidebar}
      realtime={{ mode: realtimeMode(), namespace: channelNamespace() }}
    >
      {children}
    </AppFrame>
  );
}
