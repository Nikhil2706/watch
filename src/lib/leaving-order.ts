/**
 * The order of the Leaving soon pick: soonest first, except where the curator
 * put a title somewhere by hand. Kept apart from the database so it can be
 * tested.
 *
 * Soonest by day, not by the minute: a folder marked at 9:00 is not "sooner"
 * than one marked at 9:05, so titles leaving on the same day keep whatever
 * order they already have.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** The site's own clock (job-schedule.ts): a day starts at midnight in India. */
const IST_MS = 5.5 * 60 * 60 * 1000;

export interface LeavingEntry {
  id: string;
  /** Put where it is by hand: it keeps its place in the list. */
  placed: boolean;
  /** Null when nothing marked covers it. */
  leavesAt: number | null;
}

const dayOf = (at: number | null) => (at === null ? Infinity : Math.floor((at + IST_MS) / DAY_MS));

/** `entries` in their order now; returns the ids in the order they should have. */
export function arrangeByLeaving(entries: readonly LeavingEntry[]): string[] {
  // Array.sort is stable, which is what keeps a day's own order.
  const rest = entries.filter((e) => !e.placed).sort((a, b) => (dayOf(a.leavesAt) < dayOf(b.leavesAt) ? -1 : dayOf(a.leavesAt) > dayOf(b.leavesAt) ? 1 : 0));
  let next = 0;
  return entries.map((e) => (e.placed ? e.id : rest[next++]!.id));
}

/**
 * Of the titles just moved (`entries` is the order after the move), the ones
 * that have to be marked as placed for the move to hold. None when sorting
 * would leave everything here anyway, as with a move among titles that leave
 * on the same day: those go on being sorted.
 */
export function placedByMove(entries: readonly LeavingEntry[], moved: ReadonlySet<string>): Set<string> {
  const sorted = arrangeByLeaving(entries.map((e) => (moved.has(e.id) ? { ...e, placed: false } : e)));
  return entries.every((e, i) => e.id === sorted[i]) ? new Set() : new Set(moved);
}
