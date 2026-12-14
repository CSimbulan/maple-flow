import type { Types } from "mongoose";
import { MAX_TEMPLATE_LISTS, type BoardSetup } from "../../lib/board-templates";
import { defaultListColor } from "../../lib/list-colors";
import { initialPositions } from "../../lib/position";
import { BoardModel, ListModel, type BoardDoc, type ListDoc, type TagDoc } from "./models";

/**
 * A new board in `projectId`, created by `ownerId`, with the background, lists and tags of
 * `setup` (a template, or another board's setupOf). Workspace members reach it through the
 * workspace, so memberIds (guests) starts empty.
 */
export async function createBoardFrom(
  projectId: Types.ObjectId,
  ownerId: Types.ObjectId | string,
  title: string,
  setup: BoardSetup,
): Promise<BoardDoc> {
  const board = await BoardModel.create({
    projectId,
    title,
    background: setup.background,
    ownerId,
    memberIds: [],
    // An empty array (not a missing field) so the board doesn't get the default tags later.
    tags: setup.tags.map((t) => ({ name: t.name, color: t.color })),
  });
  if (setup.lists.length > 0) {
    const positions = initialPositions(setup.lists.length);
    await ListModel.insertMany(
      setup.lists.map((l, i) => ({
        boardId: board._id,
        title: l.title,
        position: positions[i],
        color: l.color,
        ...(l.done ? { done: true } : {}),
      })),
    );
  }
  return board.toObject() as BoardDoc;
}

/**
 * What a board would hand on as a template: its background, its lists that aren't archived
 * (left to right, at most MAX_TEMPLATE_LISTS) and `tags` (its tags, from tagsOf). Never cards.
 */
export async function setupOf(board: BoardDoc, tags: TagDoc[]): Promise<BoardSetup> {
  const lists = await ListModel.find({ boardId: board._id, archived: false })
    .sort({ position: 1 })
    .limit(MAX_TEMPLATE_LISTS)
    .lean<ListDoc[]>();
  return {
    background: board.background,
    lists: lists.map((l, i) => ({
      title: l.title,
      color: l.color ?? defaultListColor(i),
      done: !!l.done,
    })),
    tags: tags.map((t) => ({ name: t.name, color: t.color })),
  };
}
