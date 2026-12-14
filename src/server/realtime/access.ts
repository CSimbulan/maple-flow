import { connectDb } from "../db/connect";
import { createContext } from "../graphql/context";
import { requireBoardAccess } from "../graphql/permissions";

/** Whether the user can open the board (the same rule as the GraphQL API). */
export async function canUserOpenBoard(userId: string, boardId: string): Promise<boolean> {
  await connectDb();
  return requireBoardAccess(createContext(userId), boardId).then(
    () => true,
    () => false,
  );
}
