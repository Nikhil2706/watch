import "server-only";

import { asRows, getDb } from "./db";
import { friendsFeed, watchKey, type ActivityEvent, type FriendsCard } from "./friends-feed";
import { friendsSharingWith } from "./friends";
import { listNowPlaying } from "./jellyfin";
import { getGroupedPathMap, getGroupSeriesPoster } from "./library-curation";
import { getAllMovies, type MediaItem } from "./media";
import type { ResolvedSession } from "./session";

/**
 * Home's friends rows: what friends have watched, rated and reviewed lately
 * ("Friends lately", Letterboxd-style), and what they are watching right now.
 * Who counts is friends.ts; how events become cards is friends-feed.ts.
 *
 * Everything is shown through the viewer's own listing: a title they could
 * not open themselves (parental control, hidden, removed) is left out, even
 * when a friend watched it.
 */

const LATELY_DAYS = 60;
const LATELY_CARDS = 12;

/** A card ready for Row: the item to link and draw, and how to label it. */
export interface FriendsTile {
  item: MediaItem;
  card: FriendsCard;
  /** A show's tile: its name, poster and page, rather than one episode's. */
  showName?: string;
  posterSrc?: string | null;
  href?: string;
  /** Set when `item` is the show's episode a friend watched last, so its line can say which. */
  latestEpisode?: boolean;
}

/** How a rating or review finds its card: a show's episodes and its series id meet on the show. */
function keys() {
  const showOfPath = getGroupedPathMap();
  const showOfSeriesImdb = new Map(
    asRows<{ group_id: string; imdb_id: string }>(
      getDb().prepare("SELECT group_id, imdb_id FROM library_group_series").all(),
    ).map((r) => [r.imdb_id, r.group_id]),
  );
  return {
    forImdb(imdbId: string): string {
      const group = showOfSeriesImdb.get(imdbId);
      return group ? `group:${group}` : `imdb:${imdbId}`;
    },
    showOfPath,
  };
}

function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

export async function friendsLately(session: ResolvedSession): Promise<FriendsTile[]> {
  const friends = friendsSharingWith(session.userId);
  if (!friends.length) return [];
  const names = new Map(friends.map((f) => [f.id, f.username]));
  const ids = friends.map((f) => f.id);
  const since = Date.now() - LATELY_DAYS * 86_400_000;
  const k = keys();
  const db = getDb();

  // First, because a watch is matched to ratings by its file's IMDb id.
  const listing = await getAllMovies(session);
  const byId = new Map(listing.map((i) => [i.Id, i]));

  const events: ActivityEvent[] = [];
  // The file watched last by any of these friends, per card: a show's card is
  // on that episode, and a film with two copies on the copy they watched.
  const lastWatched = new Map<string, { itemId: string; at: number }>();
  for (const r of asRows<{ user_id: string; item_id: string; path: string | null; watched_at: number }>(
    db
      .prepare(`SELECT user_id, item_id, path, watched_at FROM watch_log WHERE watched_at >= ? AND user_id IN (${placeholders(ids.length)})`)
      .all(since, ...ids),
  )) {
    const groupId = r.path ? k.showOfPath.get(r.path)?.groupId : undefined;
    const imdbId = byId.get(r.item_id)?.ProviderIds?.Imdb;
    const filmKey = watchKey({ itemId: r.item_id, groupId, imdbId }, k.forImdb);
    events.push({ kind: "watched", userId: r.user_id, username: names.get(r.user_id)!, filmKey, at: r.watched_at });
    // Not a file that only shares a show's IMDb id without being in the show.
    if (filmKey.startsWith("group:") && !groupId) continue;
    const seen = lastWatched.get(filmKey);
    if (!seen || r.watched_at > seen.at) lastWatched.set(filmKey, { itemId: r.item_id, at: r.watched_at });
  }
  for (const r of asRows<{ user_id: string; imdb_id: string; score: number; updated_at: number }>(
    db
      .prepare(`SELECT user_id, imdb_id, score, updated_at FROM user_ratings WHERE updated_at >= ? AND user_id IN (${placeholders(ids.length)})`)
      .all(since, ...ids),
  )) {
    events.push({ kind: "rated", userId: r.user_id, username: names.get(r.user_id)!, filmKey: k.forImdb(r.imdb_id), at: r.updated_at, score: r.score });
  }
  for (const r of asRows<{ user_id: string; imdb_id: string; body: string; created_at: number }>(
    db
      .prepare(
        `SELECT user_id, imdb_id, body, created_at FROM film_comments
         WHERE parent_id IS NULL AND deleted_at IS NULL AND created_at >= ? AND user_id IN (${placeholders(ids.length)})`,
      )
      .all(since, ...ids),
  )) {
    events.push({ kind: "reviewed", userId: r.user_id, username: names.get(r.user_id)!, filmKey: k.forImdb(r.imdb_id), at: r.created_at, text: r.body });
  }

  // More cards than the row shows: some will be titles this viewer can't open.
  const cards = friendsFeed(events, LATELY_CARDS * 3);
  if (!cards.length) return [];

  const byImdb = new Map<string, MediaItem>();
  const firstOfShow = new Map<string, MediaItem>();
  for (const item of listing) {
    const imdb = item.ProviderIds?.Imdb;
    if (imdb && !byImdb.has(imdb)) byImdb.set(imdb, item);
    const show = item.Path ? k.showOfPath.get(item.Path) : undefined;
    if (show && !firstOfShow.has(show.groupId)) firstOfShow.set(show.groupId, item);
  }

  const tiles: FriendsTile[] = [];
  for (const card of cards) {
    const [kind, id] = [card.filmKey.slice(0, card.filmKey.indexOf(":")), card.filmKey.slice(card.filmKey.indexOf(":") + 1)];
    const watched = byId.get(lastWatched.get(card.filmKey)?.itemId ?? "");
    if (kind === "group") {
      // The episode last watched, when the viewer can open it; the show's
      // first otherwise (a show only rated or reviewed has no episode).
      const item = watched ?? firstOfShow.get(id);
      if (!item) continue;
      const show = k.showOfPath.get(item.Path!)!;
      tiles.push({
        item,
        card,
        showName: show.groupName,
        posterSrc: getGroupSeriesPoster(id),
        href: `/collection/${id}`,
        ...(watched ? { latestEpisode: true } : {}),
      });
    } else {
      const item = watched ?? byImdb.get(id);
      if (item) tiles.push({ item, card });
    }
    if (tiles.length >= LATELY_CARDS) break;
  }
  return tiles;
}

export interface WatchingNow {
  item: MediaItem;
  friend: { id: string; username: string };
  positionSeconds: number;
  paused: boolean;
}

/** Friends playing something right now, on any device, that this viewer could open too. */
export async function friendsWatchingNow(session: ResolvedSession): Promise<WatchingNow[]> {
  const friends = friendsSharingWith(session.userId);
  if (!friends.length) return [];
  const byJellyfinUser = new Map(friends.map((f) => [f.jellyfinUserId, f]));
  const playing = (await listNowPlaying()).filter((p) => byJellyfinUser.has(p.jellyfinUserId));
  if (!playing.length) return [];
  const byId = new Map((await getAllMovies(session)).map((i) => [i.Id, i]));
  const seen = new Set<string>();
  return playing.flatMap((p) => {
    const item = byId.get(p.itemId);
    const friend = byJellyfinUser.get(p.jellyfinUserId)!;
    // One card per friend and title, however many devices it is open on.
    const key = `${friend.id}:${p.itemId}`;
    if (!item || seen.has(key)) return [];
    seen.add(key);
    return [{ item, friend: { id: friend.id, username: friend.username }, positionSeconds: p.positionSeconds, paused: p.paused }];
  });
}
