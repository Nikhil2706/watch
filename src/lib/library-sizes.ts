import "server-only";

import { lstat, readdir, statfs } from "node:fs/promises";

import { env } from "./env";
import { filesGoingWith } from "./leaving-soon";

/**
 * What everything in the library takes up on the drive, read from the drive
 * itself: Jellyfin only knows the films, and a folder also holds subtitles,
 * samples and extras that go when it is deleted.
 *
 * One read of every file (about three seconds for eleven thousand), kept for
 * ten minutes and shared by whoever asks meanwhile.
 */
const KEEP_MS = 10 * 60 * 1000;

export class LibrarySizes {
  private folders = new Map<string, number>();
  private files = new Map<string, Map<string, number>>();

  async read(dir: string): Promise<number> {
    const entries = await readdir(dir, { withFileTypes: true });
    const here = new Map<string, number>();
    await Promise.all(
      entries
        .filter((e) => e.isFile())
        .map(async (e) => {
          const s = await lstat(`${dir}/${e.name}`).catch(() => null);
          // Blocks, where given: what comes back is whole blocks, not the file's length.
          if (s) here.set(e.name, s.blocks ? s.blocks * 512 : s.size);
        }),
    );
    let total = [...here.values()].reduce((n, b) => n + b, 0);
    for (const e of entries) {
      // One unreadable folder must not lose the rest.
      if (e.isDirectory()) total += await this.read(`${dir}/${e.name}`).catch(() => 0);
    }
    this.files.set(dir, here);
    this.folders.set(dir, total);
    return total;
  }

  /** What deleting this folder, or this film with the files that go with it, gives back. Null when it was not there. */
  of(path: string): number | null {
    const folder = this.folders.get(path);
    if (folder !== undefined) return folder;
    const cut = path.lastIndexOf("/");
    const beside = this.files.get(path.slice(0, cut));
    const name = path.slice(cut + 1);
    const own = beside?.get(name);
    if (!beside || own === undefined) return null;
    return filesGoingWith(name, [...beside.keys()]).reduce((n, other) => n + (beside.get(other) ?? 0), own);
  }
}

let kept: { at: number; sizes: Promise<LibrarySizes | null> } | null = null;

/** Null when the drive cannot be read. */
export function getLibrarySizes(): Promise<LibrarySizes | null> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.sizes;
  const sizes = new LibrarySizes();
  const reading = sizes.read(env.mediaLibraryPath.replace(/\/+$/, "")).then(
    () => sizes,
    (error) => {
      console.error("[library-sizes] could not read the library:", error);
      kept = null;
      return null;
    },
  );
  kept = { at: Date.now(), sizes: reading };
  return reading;
}

export function forgetLibrarySizes(): void {
  kept = null;
}

/** The drive the library is on, as it is now. */
export async function getDriveSpace(): Promise<{ freeBytes: number; totalBytes: number } | null> {
  const s = await statfs(env.mediaLibraryPath).catch(() => null);
  return s && s.blocks > 0 ? { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize } : null;
}
