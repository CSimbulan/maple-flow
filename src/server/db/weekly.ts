// Weekly refresh: a board that starts a new board every week. On its start day the board's
// unfinished cards (every card not in a Done list) move to a new copy of the board, and the old
// one stays as a past week until it's archived 30 days later.
//
// Nothing runs on a timer. Like the other lazy migrations (tagsOf, ensureWorkspace), refreshes
// and archiving happen when a page needs the boards: catchUpWeeks runs before the board, project
// and Home queries read them.

import { Types } from "mongoose";
import { ARCHIVE_AFTER_DAYS, DAY_MS, calendarDay, weekAfter, weekOf } from "../../lib/weekly";
import {
  ActivityModel,
  BoardModel,
  CardModel,
  ListModel,
  UserModel,
  type BoardDoc,
  type CardDoc,
  type ListDoc,
} from "./models";
import { moveCardHistory } from "./cascade";

/** A refresh that hasn't finished after this long is taken to have crashed, and can be redone. */
const STALE_CLAIM_MS = 2 * 60 * 1000;

type Filter = Record<string, unknown>;

/** Whether a board is due for a refresh or archiving at `now`, from the doc alone. */
export function weekIsDue(board: BoardDoc, now = new Date()): boolean {
  return (
    (!!board.weekly && board.weekly.nextRefreshAt <= now) ||
    (!!board.autoArchiveAt && board.autoArchiveAt <= now)
  );
}

/**
 * Old lists paired with their copies on the next week's board. The copies take the old lists'
 * positions, which are unique on a board; titles are the fallback.
 */
function pairLists(oldLists: ListDoc[], newLists: ListDoc[]): Map<string, Types.ObjectId> {
  const pairs = new Map<string, Types.ObjectId>();
  for (const old of oldLists) {
    const copy =
      newLists.find((l) => l.position === old.position) ??
      newLists.find((l) => l.title === old.title);
    if (copy) pairs.set(old._id.toString(), copy._id);
  }
  return pairs;
}

/**
 * Start the next week's board for `boardId`, if it's due (or at once with `early`). Returns the
 * new board's id, or null when nothing ran: the board isn't weekly, isn't due, or another request
 * is refreshing it right now.
 *
 * Each step can be run again: if a refresh is cut off, the next one (after STALE_CLAIM_MS) picks
 * up where it stopped instead of making a second board.
 */
export async function refreshBoard(
  boardId: Types.ObjectId,
  now = new Date(),
  { early = false } = {},
): Promise<Types.ObjectId | null> {
  // 1. Claim it, so two requests at once can't both make a new week.
  const claim: Filter = {
    _id: boardId,
    weekly: { $ne: null },
    $or: [
      { "weekly.refreshingAt": null },
      { "weekly.refreshingAt": { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
    ],
  };
  if (!early) claim["weekly.nextRefreshAt"] = { $lte: now };
  const old = await BoardModel.findOneAndUpdate(
    claim,
    { $set: { "weekly.refreshingAt": now } },
    { returnDocument: "after", timestamps: false },
  ).lean<BoardDoc>();
  if (!old?.weekly) return null;

  const { weekday, timeZone, setById } = old.weekly;
  const due = old.weekly.nextRefreshAt <= now;
  // On time (or catching up after missed weeks), the new board is for the week we're in. Early,
  // it's for the week that was coming up, and that week's refresh counts as done.
  const newWeekOf = due
    ? weekOf(now, weekday, timeZone)
    : calendarDay(old.weekly.nextRefreshAt, timeZone);
  const endedAt = due ? old.weekly.nextRefreshAt : now;
  const seriesId = old.seriesId ?? old._id;

  // 2. The new board, with its id saved on the old one first so a retry reuses it.
  const newId = old.weekly.nextBoardId ?? new Types.ObjectId();
  if (!old.weekly.nextBoardId) {
    await BoardModel.updateOne(
      { _id: old._id },
      { $set: { "weekly.nextBoardId": newId } },
      { timestamps: false },
    );
  }
  if (!(await BoardModel.exists({ _id: newId }))) {
    await BoardModel.create({
      _id: newId,
      projectId: old.projectId,
      title: old.title,
      ownerId: old.ownerId,
      memberIds: old.memberIds,
      background: old.background,
      ...(old.showViewers ? { showViewers: true } : {}),
      // Same tag ids, so the cards that move keep their tags.
      ...(old.tags ? { tags: old.tags } : {}),
      seriesId,
      weekOf: newWeekOf,
    });
  }

  const oldLists = await ListModel.find({ boardId: old._id, archived: false })
    .sort({ position: 1 })
    .lean<ListDoc[]>();
  let newLists = await ListModel.find({ boardId: newId }).lean<ListDoc[]>();
  if (newLists.length === 0 && oldLists.length > 0) {
    newLists = (
      await ListModel.insertMany(
        oldLists.map((l) => ({
          boardId: newId,
          title: l.title,
          position: l.position,
          color: l.color,
          ...(l.done ? { done: true } : {}),
        })),
      )
    ).map((l) => l.toObject() as ListDoc);
  }
  const copyOf = pairLists(oldLists, newLists);

  // 3. Unfinished cards: everything that isn't archived, in a list that isn't Done or archived.
  // With no Done list, that's every card, so nothing is left on a board that will be archived.
  const carry = oldLists.filter((l) => !l.done && copyOf.has(l._id.toString()));
  const cards = await CardModel.find({
    boardId: old._id,
    archived: false,
    listId: { $in: carry.map((l) => l._id) },
  })
    .select({ _id: 1, listId: 1 })
    .lean<Pick<CardDoc, "_id" | "listId">[]>();
  const cardIds = cards.map((c) => c._id);
  if (cards.length > 0) {
    // History first: if this stops halfway, the cards are still found by a retry.
    await moveCardHistory(cardIds, newId);
    // Same positions: each list's copy starts empty, so they can't clash.
    await CardModel.bulkWrite(
      cards.map((c) => ({
        updateOne: {
          filter: { _id: c._id, boardId: old._id },
          update: { $set: { boardId: newId, listId: copyOf.get(c.listId.toString())! } },
          timestamps: false,
        },
      })),
    );
    await ActivityModel.insertMany(
      cardIds.map((cardId) => ({
        cardId,
        boardId: newId,
        actorId: null,
        kind: "CARRIED_OVER",
        from: old.weekOf ?? null,
        to: newWeekOf,
        createdAt: now,
      })),
    );
  }

  // 4. Stars follow the current week.
  await UserModel.updateMany(
    { favoriteBoardIds: old._id },
    { $set: { "favoriteBoardIds.$": newId } },
    { timestamps: false },
  );

  // 5. Hand the schedule to the new board, then retire the old one.
  await BoardModel.updateOne(
    { _id: newId },
    {
      $set: {
        weekly: {
          weekday,
          timeZone,
          setById,
          nextRefreshAt: weekAfter(newWeekOf, timeZone).startsAt,
        },
      },
    },
    { timestamps: false },
  );
  await BoardModel.updateOne(
    { _id: old._id },
    {
      $set: {
        seriesId,
        endedAt,
        autoArchiveAt: new Date(endedAt.getTime() + ARCHIVE_AFTER_DAYS * DAY_MS),
      },
      $unset: { weekly: 1 },
    },
    { timestamps: false },
  );
  return newId;
}

/**
 * Bring the boards matching `filter` up to date: start any week that's due and archive past
 * weeks whose 30 days are up. Returns whether anything changed, so callers can reload.
 */
export async function catchUpWeeks(filter: Filter, now = new Date()): Promise<boolean> {
  const [due, expired] = await Promise.all([
    BoardModel.find({ ...filter, "weekly.nextRefreshAt": { $lte: now } })
      .select({ _id: 1 })
      .lean<Pick<BoardDoc, "_id">[]>(),
    BoardModel.find({ ...filter, autoArchiveAt: { $lte: now } })
      .select({ _id: 1, autoArchiveAt: 1 })
      .lean<Pick<BoardDoc, "_id" | "autoArchiveAt">[]>(),
  ]);
  let changed = false;
  for (const board of due) {
    if (await refreshBoard(board._id, now)) changed = true;
  }
  if (expired.length > 0) {
    // Dated when its 30 days ended, not when someone next looked.
    await BoardModel.bulkWrite(
      expired.map((b) => ({
        updateOne: {
          filter: { _id: b._id, autoArchiveAt: b.autoArchiveAt },
          update: { $set: { archivedAt: b.autoArchiveAt }, $unset: { autoArchiveAt: 1 } },
          timestamps: false,
        },
      })),
    );
    changed = true;
  }
  return changed;
}
