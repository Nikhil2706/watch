import "server-only";

import { lstat, readdir, realpath, rm, unlink } from "node:fs/promises";
import { cache } from "react";

import { getAdminMovies, invalidateAdminMovies } from "./admin-library-cache";
import { invalidate } from "./cache";
import { asRow, asRows, getDb } from "./db";
import { env } from "./env";
import { nextRunAt } from "./job-schedule";
import {
  CONFIRM_GAP_MS,
  daysLeft,
  filesGoingWith,
  freedByEach,
  goesAt,
  isRemovablePath,
  isVideoFile,
  leavingAt,
  LEAVING_DAYS,
  projectSpace,
  type RemovalMark,
  type SpaceStep,
} from "./leaving-soon";
import { getGroup, getGroupedPathMap } from "./library-curation";
import { forgetLibrarySizes, getDriveSpace, getLibrarySizes } from "./library-sizes";
import { arrangeByLeaving, placedByMove, type LeavingEntry } from "./leaving-order";
import { addPickItem, deletePickItem, getPick, LEAVING_PICK_ID, listPickItems, setPickItemOrder, setPlacedItems } from "./picks";

/**
 * Folders, and single films, marked to be deleted from the library and from the
 * drive. A film is marked on its own when it shares a folder with others.
 *
 * Marking is one click in the console and can be taken back at any time in
 * the days that follow (thirty, or the number set for it). Nothing is touched on the disk until then:
 * the mark only makes the films inside say "Leaving soon" (leaving-soon.ts).
 * The deleting is done by the scheduled job at the bottom of this file, and
 * that is the only code in this app that removes a film from the drive.
 *
 * Because that cannot be undone, the job is deliberately hard to trip:
 *   - a folder is deleted only on a run at least 20 hours AFTER an earlier
 *     run first saw it due. One wrong clock reading (the WSL clock has been
 *     seen to jump) cannot delete anything; it takes two, a day apart.
 *   - the path is checked again at the moment of deleting, on the disk: it
 *     must be a real folder or video file (not a link), strictly inside the
 *     library.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

interface RemovalRow {
  path: string;
  marked_at: number;
  delete_at: number;
  due_seen_at: number | null;
  deleted_at: number | null;
  files_deleted: number | null;
}

function activeRows(): RemovalRow[] {
  return asRows<RemovalRow>(
    getDb().prepare("SELECT * FROM folder_removals WHERE deleted_at IS NULL ORDER BY delete_at, path").all(),
  );
}

/** Every folder and file currently marked. One read per page render, however many posters ask. */
export const leavingMarks = cache((): RemovalMark[] => activeRows().map((r) => ({ path: r.path, deleteAt: r.delete_at })));

/**
 * How many days a title has left, or null when it is staying. For a film or
 * an episode that is its own file; a show's tile has no file, so it is the
 * soonest of its episodes'.
 */
export function leavingDaysForItem(item: { Id: string; Path?: string; Type?: string }): number | null {
  const marks = leavingMarks();
  if (marks.length === 0) return null;
  const paths = item.Path ? [item.Path] : item.Type === "Group" ? (getGroup(item.Id)?.paths ?? []) : [];
  let soonest: number | null = null;
  for (const path of paths) {
    const at = leavingAt(path, marks);
    if (at !== null && (soonest === null || at < soonest)) soonest = at;
  }
  return soonest === null ? null : daysLeft(soonest, Date.now());
}

export interface FolderRemoval {
  /** The part under the library, as the console names folders: "Horror/Wolf Creek". For a file, with its name. */
  folder: string;
  /** One film's file rather than a folder. */
  file: boolean;
  markedAt: number;
  deleteAt: number;
  /** Films and episodes the library holds inside it now (a file is itself one). */
  titles: number;
  /** All it takes up on the drive. Null when that could not be read. */
  bytes: number | null;
  /** Marked, but no longer on the drive: deleted or moved by hand. */
  gone: boolean;
  /** What its own deletion gives back: less than `bytes`, or nothing, when something marked inside or above it goes first. */
  freesBytes: number | null;
  /** The run that will delete it, a day or two after deleteAt. Null while that job is paused. */
  goesAt: number | null;
}

export interface RemovalsOverview {
  removals: FolderRemoval[];
  drive: { freeBytes: number; totalBytes: number } | null;
  /** Free space after each run that deletes something. Empty when the drive cannot be read or the job is paused. */
  projection: SpaceStep[];
  /** The job that deletes is switched off, so nothing marked will go. */
  paused: boolean;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const underLibrary = (path: string) => path.slice(env.mediaLibraryPath.replace(/\/+$/, "").length + 1);

export async function getRemovalsOverview(): Promise<RemovalsOverview> {
  const rows = activeRows();
  // Loaded here: the scheduler's job list reaches back to this file.
  const { getJob, scheduleOf } = await import("./scheduler");
  const job = getJob("builtin-folder-removals");
  const paused = !job || job.enabled !== 1;
  const [all, sizes, drive] = await Promise.all([
    rows.length ? getAdminMovies().catch(() => []) : [],
    rows.length ? getLibrarySizes() : null,
    getDriveSpace(),
  ]);

  const now = Date.now();
  const goes = rows.map((r) =>
    paused ? null : goesAt({ deleteAt: r.delete_at, dueSeenAt: r.due_seen_at }, now, (after) => nextRunAt(scheduleOf(job), after)),
  );
  const bytes = rows.map((r) => sizes?.of(r.path) ?? null);
  const frees = freedByEach(rows.map((r, i) => ({ path: r.path, at: goes[i] ?? r.delete_at, bytes: bytes[i] ?? 0 })));

  const removals = rows.map((r, i) => ({
    folder: underLibrary(r.path),
    // By name, unless films are inside it: download folders are sometimes called "Film.mkv".
    file: isVideoFile(baseName(r.path)) && !all.some((m) => m.Path?.startsWith(r.path + "/")),
    markedAt: r.marked_at,
    deleteAt: r.delete_at,
    titles: all.filter((m) => m.Path === r.path || m.Path?.startsWith(r.path + "/")).length,
    bytes: bytes[i]!,
    gone: sizes !== null && bytes[i] === null,
    freesBytes: bytes[i] === null ? null : frees[i]!,
    goesAt: goes[i]!,
  }));
  return {
    removals,
    drive,
    projection:
      drive && sizes && !paused
        ? projectSpace(
            drive.freeBytes,
            rows.flatMap((_, i) => (bytes[i] === null ? [] : [{ at: goes[i]!, freedBytes: frees[i]! }])),
          )
        : [],
    paused,
  };
}

/**
 * Marks a folder or a video file (a library path, already validated by the caller's use of toLibraryPath). Marking
 * twice keeps the first date, unless `days` is given: that sets the date to
 * that many days from now, and a date already seen due has to be seen again.
 */
export function markFolderForRemoval(path: string, days?: number): { deleteAt: number } {
  if (!isRemovablePath(path, env.mediaLibraryPath)) throw new Error("That cannot be marked.");
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO folder_removals (path, marked_at, delete_at) VALUES (?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         marked_at = CASE WHEN folder_removals.deleted_at IS NULL THEN folder_removals.marked_at ELSE excluded.marked_at END,
         delete_at = CASE WHEN folder_removals.deleted_at IS NULL THEN folder_removals.delete_at ELSE excluded.delete_at END,
         due_seen_at = CASE WHEN folder_removals.deleted_at IS NULL THEN folder_removals.due_seen_at ELSE NULL END,
         deleted_at = NULL, files_deleted = NULL`,
    )
    .run(path, now, now + (days ?? LEAVING_DAYS) * DAY_MS);
  if (days !== undefined) {
    getDb().prepare("UPDATE folder_removals SET delete_at = ?, due_seen_at = NULL WHERE path = ?").run(now + days * DAY_MS, path);
  }
  const row = asRow<RemovalRow>(getDb().prepare("SELECT * FROM folder_removals WHERE path = ?").get(path))!;
  return { deleteAt: row.delete_at };
}

/** Takes the mark off. True when there was one. */
export function unmarkFolderForRemoval(path: string): boolean {
  const result = getDb().prepare("DELETE FROM folder_removals WHERE path = ? AND deleted_at IS NULL").run(path);
  return Number(result.changes) > 0;
}

/* ------------------------------------------------------------------ *
 * "Leaving soon", the pick
 * ------------------------------------------------------------------ */

interface LeavingTitle {
  at: number;
  input: Parameters<typeof addPickItem>[1];
}

/** Every title that is leaving, under the key its pick item has (pickItemKey). */
async function leavingTitles(): Promise<Map<string, LeavingTitle>> {
  const marks = activeRows().map((r) => ({ path: r.path, deleteAt: r.delete_at }));
  const all = marks.length ? await getAdminMovies({ withMediaSources: false }) : [];
  const inAShow = getGroupedPathMap();

  // What should be in it, keyed the way a pick item is: a film by its IMDb
  // id, a show once however many of its episodes are going, and a film with
  // no IMDb id by its file.
  const wanted = new Map<string, LeavingTitle>();
  for (const m of all) {
    if (!m.Path) continue;
    const at = leavingAt(m.Path, marks);
    if (at === null) continue;
    const show = inAShow.get(m.Path);
    const imdbId = m.ProviderIds?.Imdb ?? null;
    const key = show ? `show:${show.groupId}` : imdbId ? `film:${imdbId}` : `path:${m.Path}`;
    const known = wanted.get(key);
    if (known) {
      known.at = Math.min(known.at, at);
      continue;
    }
    wanted.set(key, {
      at,
      input: show
        ? { kind: "show", groupId: show.groupId, rawTitle: show.groupName }
        : imdbId
          ? { kind: "film", imdbId, rawTitle: m.Name, rawYear: m.ProductionYear ?? null }
          : { kind: "episode", itemPath: m.Path, rawTitle: m.Name, rawYear: m.ProductionYear ?? null },
    });
  }
  return wanted;
}

const pickItemKey = (i: { kind: string; imdb_id: string | null; group_id: string | null; item_path: string | null }) =>
  i.kind === "show" ? `show:${i.group_id}` : i.kind === "film" ? `film:${i.imdb_id}` : `path:${i.item_path}`;

/** The Leaving soon pick's titles in their order, with when each leaves. */
function entriesOf(titles: ReadonlyMap<string, LeavingTitle>): LeavingEntry[] {
  return listPickItems(LEAVING_PICK_ID).map((i) => ({
    id: i.id,
    placed: i.placed === 1,
    leavesAt: titles.get(pickItemKey(i))?.at ?? null,
  }));
}

/** When each title of the Leaving soon pick leaves, by pick item id. */
export async function leavingDates(): Promise<Map<string, number | null>> {
  return new Map(entriesOf(await leavingTitles()).map((e) => [e.id, e.leavesAt]));
}

function sortLeaving(entries: LeavingEntry[]): void {
  const order = arrangeByLeaving(entries);
  if (entries.some((e, i) => e.id !== order[i])) setPickItemOrder(LEAVING_PICK_ID, order);
}

/**
 * The curator moved titles in Leaving soon: `ids` is the new order, `moved`
 * the ones that were moved. They stay where they were put from now on, unless
 * sorting would have them there anyway.
 */
export async function orderLeavingByHand(ids: string[], moved: readonly string[]): Promise<void> {
  // Read first: nothing may wait between writing the order and the marks.
  const titles = await leavingTitles();
  setPickItemOrder(LEAVING_PICK_ID, ids);
  const entries = entriesOf(titles);
  const wasMoved = new Set(moved);
  const held = placedByMove(entries, wasMoved);
  setPlacedItems(
    LEAVING_PICK_ID,
    new Set(entries.filter((e) => (wasMoved.has(e.id) ? held.has(e.id) : e.placed)).map((e) => e.id)),
  );
}

/** Lets titles go back to their place by leaving date: these, or all of them. */
export async function sortLeavingAgain(ids: readonly string[] | "all"): Promise<void> {
  const titles = await leavingTitles();
  const entries = entriesOf(titles).map((e) => (ids === "all" || ids.includes(e.id) ? { ...e, placed: false } : e));
  setPlacedItems(LEAVING_PICK_ID, new Set(entries.filter((e) => e.placed).map((e) => e.id)));
  sortLeaving(entries);
}

/**
 * Keeps the Leaving soon pick holding exactly the titles that are leaving.
 *
 * It is an ordinary pick with a fixed id (LEAVING_PICK_ID in picks.ts), so
 * everything a pick can do, this can: a line under its title, something
 * written about each film, an order, numbers. This only adds the titles that
 * have started leaving and takes out the ones that no longer are; whatever
 * was written about a title, and where it was put by hand, stays for as long
 * as the title does. The rest are kept in order of leaving (leaving-order.ts).
 *
 * And after: when a title leaves the pick, what was written about it is
 * kept in leaving_writeups, and put back if the title is ever leaving again
 * — a film deleted with its folder, added to the library again later and
 * marked again, comes back with its words.
 *
 * Created the first time anything is marked, live and kept on Home. With
 * nothing leaving it is simply empty, and an empty pick is not shown.
 */
export async function syncLeavingPick(
  /** Why titles are leaving the pick on this call, for the record kept of what was written. */
  because: "deleted" | "kept" = "kept",
): Promise<{ added: number; removed: number }> {
  const wanted = await leavingTitles();

  const db = getDb();
  if (!getPick(LEAVING_PICK_ID)) {
    if (wanted.size === 0) return { added: 0, removed: 0 };
    const now = Date.now();
    const top = asRow<{ n: number | null }>(db.prepare("SELECT MAX(position) AS n FROM picks").get())?.n ?? 0;
    db.prepare(
      `INSERT INTO picks (id, title, subtitle, ranked, labelled, audience, status, pinned, position, published_at, created_at, updated_at)
       VALUES (?, 'Leaving soon', NULL, 0, 0, 'everyone', 'live', 1, ?, ?, ?, ?)`,
    ).run(LEAVING_PICK_ID, top + 1, now, now, now);
  }

  const have = new Set<string>();
  let removed = 0;
  for (const item of listPickItems(LEAVING_PICK_ID)) {
    const key = pickItemKey(item);
    if (wanted.has(key) && !have.has(key)) {
      have.add(key);
      continue;
    }
    // Its words outlive it. Only when there are any: a title nobody wrote
    // about must not wipe what was kept from the last time it was here.
    if (item.writeup || item.label || item.rank !== null) {
      db.prepare(
        `INSERT INTO leaving_writeups
           (key, raw_title, raw_year, rank, label, writeup, writeup_source_label, writeup_source_url, left_because, left_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           raw_title = excluded.raw_title, raw_year = excluded.raw_year, rank = excluded.rank, label = excluded.label,
           writeup = excluded.writeup, writeup_source_label = excluded.writeup_source_label,
           writeup_source_url = excluded.writeup_source_url, left_because = excluded.left_because, left_at = excluded.left_at`,
      ).run(
        key,
        item.raw_title,
        item.raw_year,
        item.rank,
        item.label,
        item.writeup,
        item.writeup_source_label,
        item.writeup_source_url,
        because,
        Date.now(),
      );
    }
    deletePickItem(LEAVING_PICK_ID, item.id);
    removed += 1;
  }
  let added = 0;
  for (const [key, w] of [...wanted].sort((a, b) => a[1].at - b[1].at || a[1].input.rawTitle.localeCompare(b[1].input.rawTitle))) {
    if (have.has(key)) continue;
    // Back again: with what was written about it the last time.
    const kept = asRow<{
      rank: number | null;
      label: string | null;
      writeup: string | null;
      writeup_source_label: string | null;
      writeup_source_url: string | null;
    }>(db.prepare("SELECT rank, label, writeup, writeup_source_label, writeup_source_url FROM leaving_writeups WHERE key = ?").get(key));
    const item = addPickItem(LEAVING_PICK_ID, {
      ...w.input,
      rank: kept?.rank ?? null,
      writeup: kept?.writeup ?? null,
      writeupSourceLabel: kept?.writeup_source_label ?? null,
      writeupSourceUrl: kept?.writeup_source_url ?? null,
    });
    if (kept?.label) db.prepare("UPDATE pick_items SET label = ? WHERE id = ?").run(kept.label, item.id);
    added += 1;
  }
  sortLeaving(entriesOf(wanted));
  return { added, removed };
}

export interface KeptWriteup {
  title: string;
  year: number | null;
  rank: number | null;
  label: string | null;
  writeup: string | null;
  /** "deleted" with its folder, or "kept" (the folder was unmarked). */
  leftBecause: string;
  leftAt: number;
  /** Back in the pick now, with these words on it again. */
  restored: boolean;
}

/** What was written about titles that have left the Leaving soon pick, newest first. */
export function listKeptWriteups(): KeptWriteup[] {
  const now = new Set(
    listPickItems(LEAVING_PICK_ID).map((i) =>
      i.kind === "show" ? `show:${i.group_id}` : i.kind === "film" ? `film:${i.imdb_id}` : `path:${i.item_path}`,
    ),
  );
  return asRows<{
    key: string;
    raw_title: string;
    raw_year: number | null;
    rank: number | null;
    label: string | null;
    writeup: string | null;
    left_because: string;
    left_at: number;
  }>(getDb().prepare("SELECT * FROM leaving_writeups ORDER BY left_at DESC").all()).map((r) => ({
    title: r.raw_title,
    year: r.raw_year,
    rank: r.rank,
    label: r.label,
    writeup: r.writeup,
    leftBecause: r.left_because,
    leftAt: r.left_at,
    restored: now.has(r.key),
  }));
}

/* ------------------------------------------------------------------ *
 * The deleting
 * ------------------------------------------------------------------ */

async function countVideos(dir: string): Promise<number> {
  let n = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) n += await countVideos(`${dir}/${entry.name}`);
    else if (entry.isFile() && isVideoFile(entry.name)) n += 1;
  }
  return n;
}

/**
 * Deletes one folder, or one film with its subtitles, from the drive, or says
 * why not. The checks are made
 * against the disk as it is now, not against what was true when it was
 * marked.
 */
async function deleteMarked(path: string): Promise<{ files: number } | { refused: string }> {
  const root = env.mediaLibraryPath.replace(/\/+$/, "");
  if (!isRemovablePath(path, root)) return { refused: "not inside the library" };
  const info = await lstat(path).catch(() => null);
  // Already gone (deleted by hand, or the drive is not attached): nothing to
  // do, and with the drive missing certainly nothing to conclude.
  if (!info) {
    const libraryThere = await lstat(root).then((s) => s.isDirectory()).catch(() => false);
    return libraryThere ? { files: 0 } : { refused: "the library folder is not there" };
  }
  const isFilm = info.isFile() && isVideoFile(baseName(path));
  if (!isFilm && !info.isDirectory()) return { refused: "not a real folder or video file" };
  const real = await realpath(path);
  const realRoot = await realpath(root);
  if (!real.startsWith(realRoot + "/")) return { refused: "resolves outside the library" };

  if (isFilm) {
    const dir = path.slice(0, path.lastIndexOf("/"));
    const beside = filesGoingWith(baseName(path), await readdir(dir));
    await unlink(path);
    // The film is gone by now; a subtitle that will not go is not a failure.
    for (const name of beside) {
      await unlink(`${dir}/${name}`).catch((error) => console.error(`[folder-removals] left ${dir}/${name}:`, error));
    }
    return { files: 1 };
  }

  const files = await countVideos(path);
  await rm(path, { recursive: true, force: false });
  return { files };
}

export interface RemovalRun {
  deleted: Array<{ folder: string; files: number }>;
  /** Due for the first time on this run: they go on the next one. */
  confirmed: string[];
  refused: Array<{ folder: string; why: string }>;
}

/** The scheduled job: delete what is due and was already seen due on an earlier run. */
export async function runFolderRemovals(): Promise<RemovalRun> {
  const db = getDb();
  const now = Date.now();
  const run: RemovalRun = { deleted: [], confirmed: [], refused: [] };

  for (const row of activeRows()) {
    if (row.delete_at > now) continue;
    if (row.due_seen_at === null || now - row.due_seen_at < CONFIRM_GAP_MS) {
      if (row.due_seen_at === null) {
        db.prepare("UPDATE folder_removals SET due_seen_at = ? WHERE path = ?").run(now, row.path);
        run.confirmed.push(underLibrary(row.path));
      }
      continue;
    }
    // The mark may have been taken off, or given more days, while an earlier folder was deleting.
    if (!asRow(db.prepare("SELECT 1 AS x FROM folder_removals WHERE path = ? AND deleted_at IS NULL AND due_seen_at IS NOT NULL AND delete_at <= ?").get(row.path, now))) continue;

    try {
      const result = await deleteMarked(row.path);
      if ("refused" in result) {
        run.refused.push({ folder: underLibrary(row.path), why: result.refused });
        console.error(`[folder-removals] not deleting ${row.path}: ${result.refused}`);
        continue;
      }
      db.prepare("UPDATE folder_removals SET deleted_at = ?, files_deleted = ? WHERE path = ?").run(Date.now(), result.files, row.path);
      run.deleted.push({ folder: underLibrary(row.path), files: result.files });
      console.log(`[folder-removals] deleted ${row.path} (${result.files} video files), marked ${new Date(row.marked_at).toISOString()}`);
    } catch (error) {
      run.refused.push({ folder: underLibrary(row.path), why: error instanceof Error ? error.message : String(error) });
      console.error(`[folder-removals] failed to delete ${row.path}:`, error);
    }
  }

  if (run.deleted.length > 0) {
    // Jellyfin drops what is gone when the folder above is read again.
    const root = env.mediaLibraryPath.replace(/\/+$/, "");
    const parents = [...new Set(run.deleted.map((d) => `${root}/${d.folder}`.replace(/\/[^/]+$/, "")))];
    // Holding back any new files waiting beside them (library-scan.ts): a
    // deletion is not the curator asking for anything to come on.
    await import("./library-scan")
      .then((m) => m.readOnly(parents, []))
      .catch((error) => console.error("[folder-removals] re-read after deletion failed:", error));
    invalidateAdminMovies();
    forgetLibrarySizes();
    invalidate("all-movies");
    await syncLeavingPick("deleted").catch((error) => console.error("[folder-removals] leaving pick not updated:", error));
  }
  return run;
}
