/**
 * After a folder scan: did what was asked for reach the library listing?
 *
 * Jellyfin re-reads a folder without reporting a task for it, so nothing says
 * when it is done or that it failed. On 2026-12-22 a scan of Brad Bird's
 * folder put seven films in Jellyfin (a search found them), but the library's
 * own listing, which is all the site reads, never got them; four Fellini films
 * went the same way hours later. Scanning the folder again did not help; a
 * scan of the whole library did, both times.
 *
 * So the scan waits for the new files to be listed, and when they stop
 * arriving with some still missing it has the whole library read.
 *
 * Jellyfin and the clock are passed in, so the tests can stand in for them.
 */

/** Folder names Jellyfin files under the film beside them, never as titles of their own. */
const EXTRAS_FOLDERS = new Set([
  "backdrops",
  "behind the scenes",
  "clips",
  "deleted scenes",
  "extra",
  "extras",
  "featurettes",
  "interviews",
  "other",
  "sample",
  "samples",
  "scenes",
  "shorts",
  "theme-music",
  "trailers",
]);

/** The same, said in the file's name: "sample.mkv", "Film-trailer.mp4". */
const EXTRA_NAME =
  /^(sample|trailer)$|[-._ ]sample$|^sample[-._ ]|[-._ ]trailer$|-(behindthescenes|clip|deleted|deletedscene|extra|featurette|interview|other|scene|short)$/i;

/** True for a file Jellyfin attaches to a film rather than lists. `root` is the folder asked for, whose own name never counts. */
export function isExtraFile(path: string, root: string): boolean {
  const parts = path.slice(root.length).split("/").filter(Boolean);
  const file = parts.pop() ?? "";
  if (parts.some((p) => EXTRAS_FOLDERS.has(p.toLowerCase()))) return true;
  return EXTRA_NAME.test(file.replace(/\.[^.]+$/, ""));
}

/** The files of a folder scan the listing should end up with: new to it, and not extras. */
export function filesToExpect(onDisk: readonly string[], listed: ReadonlySet<string>, root: string): string[] {
  return onDisk.filter((path) => !listed.has(path) && !isExtraFile(path, root));
}

export const CHECK_EVERY_MS = 15_000;
/** Longer than Jellyfin's 100-second limit on one lookup, so a slow one is not taken for a stop. */
export const STALLED_AFTER_MS = 3 * 60_000;

export interface ListingWatch {
  listedPaths(): Promise<ReadonlySet<string>>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/**
 * Waits for `expected` to be listed. Returns what is still missing once
 * nothing more has turned up for STALLED_AFTER_MS; empty when all of it came.
 * A read of the listing that fails counts as no news.
 */
export async function waitForListing(expected: readonly string[], watch: ListingWatch): Promise<string[]> {
  let missing = [...expected];
  let lastArrival = watch.now();
  while (missing.length > 0 && watch.now() - lastArrival < STALLED_AFTER_MS) {
    await watch.sleep(CHECK_EVERY_MS);
    const listed = await watch.listedPaths().catch(() => null);
    if (!listed) continue;
    const still = missing.filter((path) => !listed.has(path));
    if (still.length < missing.length) lastArrival = watch.now();
    missing = still;
  }
  return missing;
}
