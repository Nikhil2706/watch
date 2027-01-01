/**
 * The rules for folders and single films marked to be deleted, kept apart from
 * the database and the disk so they can be tested.
 *
 * A folder is marked in the console and deleted thirty days later (or after
 * the number of days the curator sets), with
 * everything in it. One video file can be marked the same way, for films that
 * share a folder; only it and its own subtitles go. Until then every film inside says so: a "Leaving soon"
 * row on Home and a badge on its poster wherever it is shown. These work out
 * which films a mark covers and how long they have.
 */

/** How long a mark lasts unless the curator gives it another number of days. */
export const LEAVING_DAYS = 30;
export const MAX_LEAVING_DAYS = 3650;

/** A number of days the curator may set: whole, 1 to ten years. Null for anything else, which is refused, never guessed at. */
export function parseLeavingDays(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_LEAVING_DAYS ? value : null;
}
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RemovalMark {
  /** The folder or video file, as Jellyfin sees it: "/media/Horror/Wolf Creek". */
  path: string;
  deleteAt: number;
}

function isWithin(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + "/");
}

/**
 * When the file or folder at `path` is due to be deleted, or null when no
 * mark covers it. A folder inside a marked folder goes when the first of the
 * marks above it does.
 */
export function leavingAt(path: string, marks: readonly RemovalMark[]): number | null {
  let soonest: number | null = null;
  for (const mark of marks) {
    if (!isWithin(path, mark.path)) continue;
    if (soonest === null || mark.deleteAt < soonest) soonest = mark.deleteAt;
  }
  return soonest;
}

/** Whole days until then, counting a part of a day as a day. Never negative. */
export function daysLeft(deleteAt: number, now: number): number {
  return Math.max(0, Math.ceil((deleteAt - now) / DAY_MS));
}

/** "12 days left", as it is written on a poster and beside a title. */
export function leavingLabel(days: number): string {
  if (days <= 0) return "Leaves today";
  return days === 1 ? "1 day left" : `${days} days left`;
}

/**
 * May this folder or file be marked at all? Only one inside the library: never
 * the library itself, never anything reached by going up out of it.
 */
export function isRemovablePath(path: string, libraryRoot: string): boolean {
  const root = libraryRoot.replace(/\/+$/, "");
  if (!root || !path.startsWith(root + "/")) return false;
  const rest = path.slice(root.length + 1);
  if (!rest || rest.endsWith("/")) return false;
  return rest.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const VIDEO = /\.(mkv|mp4|avi|m4v|mov|wmv|mpg|mpeg|ts|webm|flv)$/i;
const SIDECAR = /\.(srt|ass|ssa|vtt|sub|idx|nfo|jpg|jpeg|png)$/i;

/** A film or episode by its file name. Not macOS's "._film.mkv" companions, which hold no video. */
export function isVideoFile(name: string): boolean {
  return VIDEO.test(name) && !name.startsWith(".");
}

/**
 * The files that go with one video when it alone is deleted: its subtitles,
 * .nfo and picture, named after it ("Film.eng.srt" for "Film.mkv"), and the
 * "._" companion macOS keeps beside each. `names` is everything in its folder.
 *
 * Anything that could belong to another video stays: "Film.2.eng.srt" when
 * there is a "Film.2.mkv", and all of them when "Film.avi" is there too.
 */
export function filesGoingWith(video: string, names: readonly string[]): string[] {
  const stemOf = (name: string) => name.replace(/\.[^.]+$/, "");
  const belongsTo = (name: string, stem: string) => name.startsWith(stem + ".");
  const stem = stemOf(video);
  const others = names.filter((n) => n !== video && isVideoFile(n)).map(stemOf);
  const sidecars = names.filter(
    (n) =>
      SIDECAR.test(n) &&
      belongsTo(n, stem) &&
      !others.some((other) => other.length >= stem.length && belongsTo(n, other)),
  );
  const companions = new Set([video, ...sidecars].map((n) => `._${n}`));
  return [...sidecars, ...names.filter((n) => companions.has(n))];
}

/** A folder is deleted only by a run at least this long after the one that first saw it due. */
export const CONFIRM_GAP_MS = 20 * 60 * 60 * 1000;

/**
 * When something due at `deleteAt` really goes, which is when its space comes
 * back: not on the date, but on the run after the one that first finds it due.
 * `nextRun` gives the first run after a moment.
 */
export function goesAt(mark: { deleteAt: number; dueSeenAt: number | null }, now: number, nextRun: (after: number) => number): number {
  const seen = mark.dueSeenAt ?? nextRun(Math.max(mark.deleteAt, now));
  let run = nextRun(Math.max(seen, now));
  while (run - seen < CONFIRM_GAP_MS) run = nextRun(run);
  return run;
}

/**
 * What each mark gives back when its turn comes, in the order given. Marks can
 * sit inside one another, and the same file must not be counted twice: one
 * inside a folder that goes first (or on the same run) gives nothing of its
 * own, and a folder gives only what is left in it by then.
 */
export function freedByEach(marks: ReadonlyArray<{ path: string; at: number; bytes: number }>): number[] {
  const freed = new Map<string, number>();
  // Soonest first, and a folder before what is in it.
  for (const m of [...marks].sort((a, b) => a.at - b.at || a.path.length - b.path.length)) {
    const goneWithAbove = [...freed.keys()].some((p) => p !== m.path && isWithin(m.path, p));
    const goneAlready = [...freed].reduce((n, [p, bytes]) => (isWithin(p, m.path) ? n + bytes : n), 0);
    freed.set(m.path, goneWithAbove ? 0 : Math.max(0, m.bytes - goneAlready));
  }
  return marks.map((m) => freed.get(m.path) ?? 0);
}

export interface SpaceStep {
  at: number;
  items: number;
  freedBytes: number;
  /** Free on the drive once it is done, if nothing else is added or removed. */
  freeAfter: number;
}

/** The drive's free space after each run that deletes something, soonest first. */
export function projectSpace(freeBytes: number, goes: ReadonlyArray<{ at: number; freedBytes: number }>): SpaceStep[] {
  const steps = new Map<number, SpaceStep>();
  for (const g of goes) {
    const step = steps.get(g.at) ?? { at: g.at, items: 0, freedBytes: 0, freeAfter: 0 };
    step.items += 1;
    step.freedBytes += g.freedBytes;
    steps.set(g.at, step);
  }
  let free = freeBytes;
  return [...steps.values()]
    .sort((a, b) => a.at - b.at)
    .map((s) => ({ ...s, freeAfter: (free += s.freedBytes) }));
}
