import { redirect } from "next/navigation";
import { signInPath } from "../../lib/return-path";
import { connectDb } from "../db/connect";
import { UserModel, type UserDoc } from "../db/models";
import { avatarOptions, shouldAskForAvatar, type AvatarOption } from "./accounts";
import { auth } from "./config";

export type SignedInUser = {
  id: string;
  email: string | null;
  name: string | null;
  /** Their saved avatar (null: initials). Not the provider's photo, which can differ. */
  image: string | null;
  /** Whether their email is confirmed (false shows the confirm-your-email banner). */
  verified: boolean;
  /** Set when they should be asked, once, to pick an avatar from these. */
  avatarChoices: AvatarOption[] | null;
};

/**
 * For server components: the signed-in user, or a redirect to /signin. The name and avatar come
 * from the database, so every page shows what they saved whichever way they signed in.
 * `from` is the page's own path: Sign In comes back to it afterwards.
 */
export async function requireUser(from?: string): Promise<SignedInUser> {
  const session = await auth();
  if (!session?.user?.id) redirect(signInPath(from));
  await connectDb();
  const user = await UserModel.findById(session.user.id).lean<UserDoc>();
  if (!user) redirect(signInPath(from));
  return {
    id: session.user.id,
    email: user.email,
    name: user.name,
    image: user.image,
    verified: session.user.verified,
    avatarChoices: shouldAskForAvatar(user) ? avatarOptions(user) : null,
  };
}
