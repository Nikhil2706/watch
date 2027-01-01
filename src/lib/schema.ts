/**
 * Database schema, kept as a string constant rather than a .sql file so that it
 * survives Next's bundling and file tracing without any special config.
 *
 * All timestamps are integer Unix milliseconds (UTC). SQLite has no date type
 * and storing epoch integers keeps comparisons cheap and timezone-free — which
 * matters on a Windows host whose local time is not UTC.
 *
 * EVERY STATEMENT IN HERE MUST BE SAFE TO RUN AGAINST A DATABASE THAT ALREADY
 * HAS IT — because db.ts's migrate() replays this entire string in full on
 * every version bump a database is behind on, not just once ever. CREATE
 * TABLE/INDEX IF NOT EXISTS and INSERT OR IGNORE satisfy that by construction.
 * A bare ALTER TABLE ADD COLUMN does not: it is correct the first time a
 * database crosses the version that introduces it, and fails every time this
 * string replays again afterward (which a LATER version bump, unrelated to
 * that column, will trigger) because the column already exists by then. Any
 * column addition to an existing table, or any other non-replay-safe change,
 * belongs in runVersionedMigrations() in db.ts instead, which checks live
 * schema state (PRAGMA table_info) before acting and is therefore safe to run
 * on every migration regardless of how many times it fires.
 */
/*
 * 41, not 40, because two branches both used 38.
 *
 * This branch used 38/39/40 (group kind, user suspension, curator notes) while
 * another used 38 for re-keying subtitle_availability_cache. Merging the two
 * sets of migrations is safe — every one of them is guarded by a live
 * columnExists/tableExists check rather than by the number — but the number
 * still has to ADVANCE past what any database already records, or
 * runVersionedMigrations() will not replay the set at all. The live database
 * is already at 40, so the other branch's v38 work would never have run here.
 */
/*
 * 52: 'the-ringer-tv' joins scrape_sources. No table changes; the bump is
 * what makes an existing database replay the seed block below and gain the
 * row (see the v24/v27 notes in db.ts for what happens without one).
 */
/*
 * 57: what OMDb says each IMDb id is (omdb_title_kind), series names, which
 * groups were made by the auto-grouper, and what the curator has said must
 * stay ungrouped. New tables only. See series-autogroup.ts.
 */
/*
 * 57, not 56, because two branches both used 56: platform-additions took it
 * for party chat replies and reactions. Every 57 table is CREATE ... IF NOT
 * EXISTS, so the number only has to advance past what a database records.
 */
/*
 * 59: users.is_admin — an account that may use /admin and /api/admin/*
 * with its session. Added by runVersionedMigrations (db.ts), which also sets
 * it for the owner's account, "mammannii".
 */
/*
 * 60: browser_audio — files given an extra AAC track so a browser can play
 * them without converting (scripts/browser-audio.mjs).
 */
/*
 * 61: catalogue_items and catalogue_decisions (docs/catalogue-state.md, 3.2
 * and 3.3): a rebuildable summary of every file's state, and the log of who
 * decided what. Both CREATE ... IF NOT EXISTS; nothing existing changes.
 */
/*
 * 62: continue_removed — "Remove from Continue watching", per viewer
 * (next-up.ts). CREATE ... IF NOT EXISTS; nothing existing changes.
 */
/*
 * 63: watch_log and friendships, and users.activity_visibility (added in
 * db.ts runVersionedMigrations) — friends' activity on Home (friends-feed.ts).
 */
/*
 * 64: watch_together — "ask to watch together" from a friend's Watching now
 * card (watch-together.ts). CREATE ... IF NOT EXISTS; nothing existing changes.
 */
/*
 * 65: coming_soon — titles announced before they are in the library
 * (coming-soon.ts). CREATE ... IF NOT EXISTS; nothing existing changes.
 */
/*
 * 66: subtitle_autosync — "Sync automatically" on the sync screen: the site
 * asks, the worker runs alass (subtitle-autosync.ts, scripts/subtitle-autosync.mjs).
 * CREATE ... IF NOT EXISTS; nothing existing changes.
 */
/*
 * 69: channels.at_end — what a channel does when its lineup has played
 * through: 'loop' (start again, as every channel did), 'stop' (go off air,
 * kept to be extended) or 'remove' (the channel goes). channels.slot_ms and
 * (70) slot_rule — a timetable: with 'fixed' every programme gets exactly slot_ms
 * (a shorter one is followed by "next in…", a longer one is cut); with
 * 'round' each is rounded up to the next multiple of slot_ms, so nothing is
 * cut and every start lands on a mark. slot_ms 0 is each programme's own
 * length. (71) resume_at_ms: a programme whose film was deleted is skipped,
 * and the next one starts on the following mark, shown as "next in…" until
 * then. ADD COLUMN with defaults (runVersionedMigrations); nothing existing
 * changes. (72) channels.description: what the channel is, in a sentence or
 * two, shown on the guide beside the programme's own summary.
 * 73: library_episode_numbers — a season and episode set by hand for a file
 * whose name has none (a collection of shorts); library_group_audio — the
 * audio language a show plays in when its files default to another (the
 * Looney Tunes Blu-ray rips default to a Ukrainian dub). New tables only.
 * 74: subtitle_track_language — the language of a subtitle track built into a
 * video that carries no tag, read from its text (Lost's 104 episodes are
 * English but untagged, so the site never switched them on). New table only.
 */
export const SCHEMA_VERSION = 75;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS invites (
  id            TEXT PRIMARY KEY,
  -- Only the SHA-256 of the invite token is stored. The plaintext exists in
  -- exactly one place for one moment: the HTTP response to the admin that
  -- created it. A stolen database yields no usable invite links.
  token_hash    TEXT NOT NULL UNIQUE,
  label         TEXT,
  max_uses      INTEGER NOT NULL,
  use_count     INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  created_at    INTEGER NOT NULL,
  -- Optional. When set, createInvite() sends the link here itself instead
  -- of only handing it back in the API response for a curator to copy.
  -- Stored for reference (the Invites list can show who it went to) --
  -- never used for anything but that one send at creation time.
  email         TEXT,
  -- "Langlois mode" (named for Henri Langlois, the archivist who believed
  -- prints belonged in people's hands, not just on a screen): whoever
  -- redeems this invite gets EnableContentDownloading=true on their
  -- Jellyfin account (see applyRestrictedPolicy in jellyfin.ts) instead of
  -- the usual hard denial, plus a raw-file/subtitle download affordance on
  -- the film page. Copied onto the resulting users row at redemption —
  -- see users.langlois_mode below — so later changes to this invite (or
  -- its deletion) never retroactively affect an account already created.
  langlois_mode INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,
  jellyfin_user_id     TEXT NOT NULL UNIQUE,
  username             TEXT NOT NULL UNIQUE,
  -- Kept even if the invite row is later deleted, so provenance is not lost.
  invited_by_invite_id TEXT REFERENCES invites(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL,
  last_seen_at         INTEGER NOT NULL,
  -- Copied from invites.langlois_mode at redemption time — see that
  -- column's comment. The authoritative per-user flag; invites.langlois_mode
  -- is only ever read once, at the moment this row is created.
  langlois_mode        INTEGER NOT NULL DEFAULT 0,
  -- May use /admin and /api/admin/* with this account's session (v59). The
  -- X-Admin-Key header still works for scripts. Set by hand or the migration.
  is_admin             INTEGER NOT NULL DEFAULT 0,
  -- Curator-toggled from the Users panel (see /api/admin/users/:id). Purely a
  -- gate-side content filter — unlike langlois_mode, nothing here touches the
  -- account's real Jellyfin policy. See parental-control.ts.
  parental_control     INTEGER NOT NULL DEFAULT 0,
  -- Access revoked, reversibly. This is the source of truth for the account's
  -- Jellyfin IsDisabled flag: applyRestrictedPolicy() takes "suspended" as a
  -- REQUIRED argument (it used to hardcode false), so a policy write for some
  -- unrelated reason — a Langlois-mode toggle, say — cannot silently
  -- re-enable a suspended account by omission. Read this column to answer it.
  -- Suspending also deletes every session; this flag is what stops a new
  -- login from simply replacing them.
  suspended            INTEGER NOT NULL DEFAULT 0,
  -- The viewer's own switch (v53): leave what they have watched out of Home's
  -- rows and Browse, so what is left is new to them. See /api/prefs.
  hide_watched         INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The live Jellyfin access token. This column is the reason the database file
  -- is as sensitive as a password store: it is a bearer credential for Jellyfin.
  jellyfin_token  TEXT NOT NULL,
  -- Jellyfin keys its own session list by DeviceId. A per-session value keeps
  -- one browser's logout from tearing down another browser's Jellyfin session.
  jellyfin_device_id TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  user_agent      TEXT,
  ip              TEXT
) STRICT;

-- Watch-folder conversions.
--
-- Originals dropped into the incoming folder are deliberately NOT part of the
-- Jellyfin library: Jellyfin indexes a converted file sitting next to its
-- source as a SECOND movie with the same name, not as another version of the
-- same one (verified — it produced two "Catwoman: Hunted" entries). Keeping
-- originals outside the library is what makes pre-transcoding safe.
--
-- This table is what lets the UI show a title as present-but-unavailable while
-- it is still being converted, since Jellyfin knows nothing about it yet.
CREATE TABLE IF NOT EXISTS media_jobs (
  id             TEXT PRIMARY KEY,
  -- Absolute path of the dropped file. Unique so a folder rescan cannot queue
  -- the same file twice.
  source_path    TEXT NOT NULL UNIQUE,
  -- Human-facing name, derived from the filename, shown while processing.
  title          TEXT NOT NULL,
  output_path    TEXT,
  -- pending | running | done | failed | skipped
  status         TEXT NOT NULL,
  -- 0-100, updated as ffmpeg reports progress.
  progress       INTEGER NOT NULL DEFAULT 0,
  -- Encode rate relative to realtime, for the operator to sanity-check.
  speed          REAL,
  error          TEXT,
  bytes_in       INTEGER,
  bytes_out      INTEGER,
  created_at     INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER
) STRICT;

-- One prepared, device-friendly copy of a library title, for offline
-- downloads on the phone/desktop apps (Phase 3 of the Phone App Roadmap).
-- Deliberately a separate table from media_jobs above rather than reusing
-- it: media_jobs is shaped around the watch-folder ingest pipeline (a
-- dropped file that ends up published INTO the library, source_path
-- unique per drop). A download job starts from a library item that's
-- already published, and its output is cached outside the library
-- entirely (MEDIA_DOWNLOADS_CACHE) — never indexed by Jellyfin, never
-- moved anywhere, just served back on request. jellyfin_item_id is
-- UNIQUE so the first person to download a title pays the (possible)
-- transcode cost once, and every later download of the same title reuses
-- the cached result.
CREATE TABLE IF NOT EXISTS download_jobs (
  id               TEXT PRIMARY KEY,
  jellyfin_item_id TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  source_path      TEXT NOT NULL,
  output_path      TEXT,
  -- pending | running | done | failed
  status           TEXT NOT NULL,
  progress         INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  bytes_out        INTEGER,
  created_at       INTEGER NOT NULL,
  started_at       INTEGER,
  finished_at      INTEGER
) STRICT;

-- A film uploaded by a Langlois-mode user, sitting in quarantine
-- (MEDIA_QUARANTINE) until it clears two independent checks: an antivirus
-- scan (Windows Defender, run by a native host-side script — this
-- container can't invoke Defender itself, same reason docker-watchdog.ps1
-- runs outside Docker rather than in it) and the curator's own manual
-- review. Nothing here ever reaches MEDIA_INCOMING (and therefore the real
-- library) without both. status moves forward through:
--   uploaded -> scanning -> clean|infected -> approved|rejected
-- An 'infected' upload can never reach 'approved' — enforced in the
-- approve route, not just by convention.
CREATE TABLE IF NOT EXISTS uploads (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename        TEXT NOT NULL,
  quarantine_path TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  status          TEXT NOT NULL,
  scan_result     TEXT,
  scanned_at      INTEGER,
  reviewed_by     TEXT,
  reviewed_at     INTEGER,
  created_at      INTEGER NOT NULL
) STRICT;

-- The admin's recommended subtitle track for a title.
--
-- Jellyfin has no notion of "the one you should pick": it exposes every track
-- equally, and these sources carry dozens. This records the curator's choice so
-- the player can default to it instead of guessing.
--
-- Keyed on the Jellyfin item id. A rescan can mint new item ids, in which case
-- the row is simply orphaned and the player falls back to first-English — a
-- stale recommendation is never worse than no recommendation.
CREATE TABLE IF NOT EXISTS subtitle_prefs (
  jellyfin_item_id TEXT PRIMARY KEY,
  -- Index into the item's MediaStreams, which is how the player selects it.
  stream_index     INTEGER NOT NULL,
  -- Stored for display and so a mismatch after a rescan is detectable.
  label            TEXT,
  language         TEXT,
  set_by           TEXT NOT NULL,
  created_at       INTEGER NOT NULL
) STRICT;

-- TMDB's certifications (checked across every country TMDB has one for, not
-- just the US) and content-descriptor keywords for a film, cached so
-- parental-control filtering (media.ts's filterVisible/getItem) is a plain
-- local read on every page view rather than a live TMDB call — see
-- content-warnings.ts for the backfill loop that keeps this populated and
-- parental-control.ts for how "restricted" gets decided from it.
CREATE TABLE IF NOT EXISTS content_warnings (
  imdb_id     TEXT PRIMARY KEY,
  restricted  INTEGER NOT NULL,
  -- JSON array of whatever certification/keyword actually tripped it — kept
  -- for a curator to sanity-check a surprising result, not shown to viewers.
  signals     TEXT NOT NULL,
  checked_at  INTEGER NOT NULL
) STRICT;

-- One row per movie ever asked about, so a title with no match on
-- OpenSubtitles isn't re-searched (and, worse, re-attempted for download
-- against the shared daily quota) every time another viewer hits play.
-- status is 'found', 'not_found' or 'error'; requested_by is a user id, or
-- 'curator' for a Library Review-triggered fetch.
-- "How many subtitles does OpenSubtitles have for this?" — the availability
-- count FetchSubtitlesButton shows before a viewer commits to a fetch (see
-- /api/subtitles/check). Cached because OpenSubtitles states a 40
-- requests/10-seconds cap on this endpoint that's shared across this app's
-- ENTIRE Api-Key — every viewer combined, not per-user — so a live call on
-- every item-page view doesn't hold up once more than a couple of people
-- are browsing at once.
-- Keyed on (imdb_id, language), not imdb_id alone: the count OpenSubtitles
-- reports is per language, so a single row per title would hand a French
-- check whatever the English check cached.
CREATE TABLE IF NOT EXISTS subtitle_availability_cache (
  imdb_id    TEXT NOT NULL,
  language   TEXT NOT NULL,
  count      INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (imdb_id, language)
) STRICT;

CREATE TABLE IF NOT EXISTS subtitle_fetch_attempts (
  jellyfin_item_id TEXT PRIMARY KEY,
  status           TEXT NOT NULL,
  language         TEXT,
  file_name        TEXT,
  message          TEXT,
  requested_by     TEXT,
  created_at       INTEGER NOT NULL
) STRICT;

-- Per-user lists. "kind" is 'favourite' or 'rewatch'.
--
-- Favourites also exist in Jellyfin, but rewatch does not, and splitting the
-- two across systems would mean one list surviving a Jellyfin rebuild and the
-- other not. Both live here so they behave identically.
CREATE TABLE IF NOT EXISTS user_lists (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jellyfin_item_id TEXT NOT NULL,
  kind             TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, jellyfin_item_id, kind)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_user_lists_lookup ON user_lists(user_id, kind, created_at DESC);

-- Curator's Picks: articles and essays the admin attaches, with his comment.
--
-- "jellyfin_item_id" is optional — a pick can hang off a specific film or stand
-- alone as general reading.
CREATE TABLE IF NOT EXISTS curations (
  id               TEXT PRIMARY KEY,
  jellyfin_item_id TEXT,
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  url              TEXT,
  -- Shown verbatim on the card; this is the whole point of the feature.
  comment          TEXT,
  curator          TEXT NOT NULL,
  position         INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_curations_item  ON curations(jellyfin_item_id);
CREATE INDEX IF NOT EXISTS idx_curations_order ON curations(position, created_at DESC);

-- Cached external ratings (IMDb / Rotten Tomatoes / Metacritic via OMDb).
--
-- Cached because OMDb's free tier is 1000 requests a day and a home page render
-- would otherwise spend one per visible title. Keyed on the IMDb id Jellyfin
-- already stores.
CREATE TABLE IF NOT EXISTS rating_cache (
  imdb_id      TEXT PRIMARY KEY,
  imdb_rating  TEXT,
  imdb_votes   TEXT,
  rotten       TEXT,
  metacritic   TEXT,
  fetched_at   INTEGER NOT NULL
) STRICT;

-- The OMDb backfill loop runs a WHERE fetched_at < ? ORDER BY fetched_at ASC
-- LIMIT ? query (and a matching COUNT) every 10 minutes, forever — without
-- this, that's a full table scan that gets slower as more films get rated.
CREATE INDEX IF NOT EXISTS idx_rating_cache_fetched_at ON rating_cache(fetched_at);

-- Browse's director/actor dimensions need every movie's cast/director
-- credits, and asking Jellyfin's bulk /Items endpoint for the People field
-- across the whole library is genuinely, inherently slow on Jellyfin's own
-- side — measured directly against this session's library at ~20 seconds,
-- independent of every other field on the request (confirmed by timing a
-- People-only fetch against a full-fields one: the delta was ~2 seconds,
-- so People itself is the entire cost, not something query shaping fixes).
-- A single-row cache (id is always 1) rather than one row per item: the
-- whole point is to pay that ~20s cost rarely, in SQLite so it survives a
-- container restart — an in-memory cache does not, which is exactly what
-- turned "slow once" into "slow again on every redeploy" during testing.
CREATE TABLE IF NOT EXISTS browse_people_cache (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  data        TEXT NOT NULL,
  fetched_at  INTEGER NOT NULL
) STRICT;

-- Library scanning is manual (LIBRARY_SCAN=false) — the health dashboard
-- surfaces how long it's been since the last one, since that's exactly the
-- kind of thing easy to forget. A singleton row, same pattern as the cache
-- above: there is only ever one "most recent scan".
CREATE TABLE IF NOT EXISTS health_last_scan (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  triggered_at INTEGER NOT NULL
) STRICT;

-- One-shot control signals for a running conversion.
--
-- A separate table rather than a column on media_jobs so the worker can poll a
-- tiny row without contending with its own progress writes, and so a signal is
-- consumed exactly once (the worker deletes it after acting).
CREATE TABLE IF NOT EXISTS job_controls (
  job_id     TEXT PRIMARY KEY REFERENCES media_jobs(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

-- One unified feed for anything worth a curator's attention that isn't
-- already its own table: a public/external API call that failed, a route a
-- real viewer hit that 500'd or 502'd, a playback error the PLAYER itself
-- reported (a video that wouldn't decode, a corrupt file, a stalled
-- transcode), a worker conversion failure, or a client-side crash caught by
-- a React error boundary. media_jobs and scrape_jobs stay the source of
-- truth for the conversion/scrape queues themselves (their own shape —
-- progress, status transitions — doesn't fit a flat log); this table is
-- the place everything ELSE lands so the dashboard has one feed to read
-- instead of six.
CREATE TABLE IF NOT EXISTS event_log (
  id         TEXT PRIMARY KEY,
  category   TEXT NOT NULL, -- internal_api | external_api | playback | client | media_job | scrape_job | upload
  severity   TEXT NOT NULL, -- info | warning | error | critical
  source     TEXT NOT NULL, -- e.g. 'omdb', 'wikipedia', 'jf_proxy', 'player', 'worker'
  message    TEXT NOT NULL,
  detail     TEXT,          -- optional JSON blob: stack, status code, path, etc.
  item_id    TEXT,
  username   TEXT,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_event_log_created  ON event_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_category ON event_log(category, created_at DESC);

-- Daily call counters per external service, so the health dashboard can show
-- real usage against a real limit — OMDb's free tier is a hard 1000
-- requests/day, and silently hitting that cap would otherwise just look
-- like ratings randomly going stale with no visible cause.
CREATE TABLE IF NOT EXISTS external_api_calls (
  date          TEXT NOT NULL, -- YYYY-MM-DD, UTC
  source        TEXT NOT NULL,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, source)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_media_jobs_status  ON media_jobs(status);
CREATE INDEX IF NOT EXISTS idx_media_jobs_created ON media_jobs(created_at DESC);

-- Library curation decisions from the review dashboard: which files to hide
-- from the front end, and which to present as one grouped tile instead of
-- several. Path-keyed, not Jellyfin-item-id-keyed — a rescan mints a new item
-- id for a file at a new path, but never changes the path of a file nobody
-- touched, and these decisions are specifically designed to never touch the
-- actual files on disk. A stale path just orphans the row harmlessly; it
-- stops matching anything rather than hiding or grouping the wrong item.
CREATE TABLE IF NOT EXISTS library_excluded (
  path       TEXT PRIMARY KEY,
  reason     TEXT,
  created_at INTEGER NOT NULL
) STRICT;

-- Cuts of one film (theatrical / director's / Italian version...), which
-- Jellyfin sees as separate films because they sit in separate folders. One
-- row per file in a set, the main one included (primary_path = path); the
-- site lists only the main one and the film page switches between them. Same
-- path-keyed, never-touch-the-files rules as the tables around it.
CREATE TABLE IF NOT EXISTS film_versions (
  path         TEXT PRIMARY KEY,
  primary_path TEXT NOT NULL,
  label        TEXT NOT NULL,
  position     INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_film_versions_primary ON film_versions(primary_path);

-- A movie with no fetched metadata (no overview, no TMDB/IMDb id) is hidden
-- from the front end by default — it's an open question, not a decision, and
-- "let me pick a poster-less mystery file to play" is not a real feature.
-- Whitelisting is the explicit "yes, show this one anyway" override, kept
-- separate from library_excluded because it means the opposite thing.
CREATE TABLE IF NOT EXISTS library_whitelisted (
  path       TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS library_groups (
  path       TEXT NOT NULL,
  group_id   TEXT NOT NULL,
  group_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (path, group_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_library_groups_group ON library_groups(group_id);

-- A season and episode for a file whose name has none (episode-numbers.ts):
-- a collection of shorts numbered by year and release order. Wins over the
-- filename wherever a show is put in order. (v73)
CREATE TABLE IF NOT EXISTS library_episode_numbers (
  path       TEXT PRIMARY KEY,
  season     INTEGER NOT NULL,
  episode    INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- The language of a subtitle track built into a video that carries none,
-- found by reading its text (subtitles.ts uses it where the track's own tag
-- is missing). Keyed on the file and Jellyfin's stream index, which for a
-- built-in track is fixed by the file itself. (v74)
CREATE TABLE IF NOT EXISTS subtitle_track_language (
  path         TEXT NOT NULL,
  stream_index INTEGER NOT NULL,
  language     TEXT NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (path, stream_index)
) STRICT;

-- The audio language a show plays in (ISO 639-2, "eng") when its files'
-- default track is another: playback asks Jellyfin for that track instead.
-- (v73)
CREATE TABLE IF NOT EXISTS library_group_audio (
  group_id   TEXT PRIMARY KEY,
  language   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- Special features: a making-of, a documentary about a director, a
-- retrospective on an actor. Library items in their own right, but they are
-- ABOUT something else rather than being the thing you sat down to watch, and
-- listing them next to real films makes browse read like a DVD extras menu.
--
-- Being in this table is what hides an item from discovery. The mapping is
-- separate (special_feature_targets) because the two happen at different
-- times: everything gets marked in one pass, and worked out afterwards. An
-- unmapped feature is a legitimate state - hidden, and waiting in the console
-- for somebody to say what it belongs to.
CREATE TABLE IF NOT EXISTS special_features (
  jellyfin_item_id TEXT PRIMARY KEY,
  title            TEXT,
  note             TEXT,
  created_at       INTEGER NOT NULL
) STRICT;

-- Where a special feature should appear. One row per place, so a making-of
-- can hang off both its film and its director, and a film page can gather
-- features from several directions at once.
--
-- kind is one of: film, franchise, director, actor.
--   film      target_id is a Jellyfin item id
--   franchise target_id is a library_groups group_id - a franchise here IS a
--             group, rather than a second grouping concept nobody maintains
--   director  target_id is a Jellyfin person id
--   actor     target_id is a Jellyfin person id
--
-- target_label is denormalised on purpose: it is what the console lists, and
-- a person or group that later disappears should still show what the mapping
-- was rather than a bare id nobody can read.
CREATE TABLE IF NOT EXISTS special_feature_targets (
  jellyfin_item_id TEXT NOT NULL,
  kind             TEXT NOT NULL,
  target_id        TEXT NOT NULL,
  target_label     TEXT,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (jellyfin_item_id, kind, target_id)
) STRICT;

-- The hot path: a film page asks "what features point at this id", once per
-- kind, so the lookup is by (kind, target_id) rather than by feature.
CREATE INDEX IF NOT EXISTS idx_special_feature_targets_lookup
  ON special_feature_targets(kind, target_id);

-- A group's synopsis, separate from library_groups so a rename never risks
-- the overview text (group_name is denormalised onto every member row;
-- overview is one row per group and only needs updating in one place).
CREATE TABLE IF NOT EXISTS library_group_overview (
  group_id   TEXT PRIMARY KEY,
  overview   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- The IMDb id of the real TV series a group represents (e.g. "The Curse"),
-- set once per group so every episode's Season/Episode number (already
-- parsed from its filename) can be looked up against OMDb without the admin
-- re-pasting a link per episode.
CREATE TABLE IF NOT EXISTS library_group_series (
  group_id   TEXT PRIMARY KEY,
  imdb_id    TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  -- "series" | "movie", from OMDb's own Type field on the series lookup, or
  -- set by hand from the dashboard when OMDb is wrong for our purposes (a long
  -- film released in parts is frequently catalogued as a mini-series). Decides
  -- whether the tile reads "154 episodes" or "8 parts". NULL = not known yet.
  kind       TEXT
) STRICT;

-- The series' own poster, separate from library_group_series rather than a
-- column on it: this schema is additive-only (see migrate() in db.ts), and a
-- column can't be added to an already-created table that way. Fetched once
-- alongside the series IMDb id and used for the group's tile on Browse/
-- Search and the collection page header — never any one episode's own,
-- possibly-still-wrong, poster.
CREATE TABLE IF NOT EXISTS library_group_series_art (
  group_id   TEXT PRIMARY KEY,
  poster_url TEXT,
  updated_at INTEGER NOT NULL
) STRICT;

-- Show-level cast/crew/genres from the series OMDb fetch, for the
-- collection page header. Comma-joined text, not normalised rows: this is
-- display-only (OMDb gives plain names, no Jellyfin Person ids to link to),
-- so there's nothing to query it by.
CREATE TABLE IF NOT EXISTS library_group_series_meta (
  group_id   TEXT PRIMARY KEY,
  genres     TEXT,
  actors     TEXT,
  director   TEXT,
  writer     TEXT,
  updated_at INTEGER NOT NULL
) STRICT;

-- Which files an admin has explicitly confirmed the metadata for (via
-- Search/Manual/OMDb-fetch on the review dashboard). Jellyfin's own
-- LockedFields would say the same thing in principle, but its /Items LIST
-- endpoint silently drops that field even when requested (verified against
-- 10.11.11 — only a single-item fetch returns it), so this app tracks the
-- same fact itself rather than depending on a Jellyfin quirk that could
-- change again.
CREATE TABLE IF NOT EXISTS library_confirmed_metadata (
  path         TEXT PRIMARY KEY,
  confirmed_at INTEGER NOT NULL
) STRICT;

-- ------------------------------------------------------------------
-- Critics: scraped reviews, listicles, and the curator's overrides.
--
-- Every table here is either keyed on a stable identity (imdb_id) or holds
-- raw title/year text for a film not yet resolved to one — never a Jellyfin
-- item id, for the same reason every other curation table in this file
-- isn't: rescans re-mint item ids, paths and IMDb ids don't change.
-- ------------------------------------------------------------------

-- A source the scraper is allowed to pull from — a website, or the
-- "Uploaded Books" pseudo-source PDFs land under. "enabled" lets a source be
-- configured (and vetted for robots.txt/ToS) well before it's turned on —
-- see the sites checked when this was designed, only some of which shipped
-- enabled at first. source_type distinguishes an automated web fetch from a
-- curator-uploaded file; base_url is unused (NULL) for uploads.
CREATE TABLE IF NOT EXISTS scrape_sources (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  base_url    TEXT,
  source_type TEXT NOT NULL DEFAULT 'web', -- 'web' | 'pdf_upload'
  kind        TEXT NOT NULL, -- 'review' | 'accolade'
  enabled     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
) STRICT;

-- The full text of one fetched article, or one uploaded book's extracted
-- text. Read only by the admin-gated dashboard — the public film page is
-- only ever handed one short selected passage (article_blurb_candidates /
-- film_curation_locks below), never this column. That boundary is what
-- keeps a private reference copy from becoming a public redistribution.
CREATE TABLE IF NOT EXISTS scraped_articles (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES scrape_sources(id) ON DELETE CASCADE,
  -- A file:// or on-disk reference for an uploaded book, not necessarily a
  -- fetchable http(s) URL — still unique, still how a re-upload is detected.
  url           TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  article_type  TEXT NOT NULL, -- 'review' | 'accolade'
  published_at  INTEGER,
  full_text     TEXT NOT NULL,
  fetched_at    INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_scraped_articles_source ON scraped_articles(source_id);

-- Which film(s) an article mentions. imdb_id is NULL until the matcher (or
-- the curator, by hand) resolves it — an accolade mention for a film not
-- yet in the library stays here with just raw_title/raw_year, and the
-- library scan re-attempts the match on every run so it links itself in
-- automatically the moment the film shows up.
-- accolade_rank covers a ranked-list entry ("#7"). A win/nomination isn't a
-- rank at all, so it lives in accolade_label instead ("Won: Best Sound
-- Editing, 92nd Academy Awards") with accolade_rank left null. Both null
-- means this link is a plain review, not an accolade mention.
--
-- accolade_label itself was added after v12 first shipped this table
-- without it (a real ALTER TABLE, not just a column added here — CREATE
-- TABLE IF NOT EXISTS is a no-op against an already-existing table, so a
-- column added only here would never reach a database that predates it).
-- The ALTER runs from runVersionedMigrations() in db.ts, not from this
-- string — SCHEMA_SQL replays in full every time a database is behind
-- SCHEMA_VERSION, and a bare ALTER TABLE ADD COLUMN in here would fail the
-- SECOND such replay (e.g. any later version bump) by trying to add a
-- column that already exists. db.ts's migrations check live schema state
-- via PRAGMA table_info first, so they stay safe no matter how many times
-- SCHEMA_SQL itself replays.
CREATE TABLE IF NOT EXISTS article_film_links (
  id             TEXT PRIMARY KEY,
  article_id     TEXT NOT NULL REFERENCES scraped_articles(id) ON DELETE CASCADE,
  imdb_id        TEXT,
  raw_title      TEXT NOT NULL,
  raw_year       INTEGER,
  confidence     TEXT NOT NULL, -- 'exact' | 'fuzzy' | 'unmatched'
  accolade_rank  INTEGER,
  accolade_label TEXT,
  created_at     INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_article_film_links_imdb ON article_film_links(imdb_id);
-- article_id is a real query hot spot (unlinking an article, reading its
-- matches) despite being a foreign key — SQLite does not auto-index FKs.
CREATE INDEX IF NOT EXISTS idx_article_film_links_article ON article_film_links(article_id);
CREATE INDEX IF NOT EXISTS idx_article_film_links_unmatched ON article_film_links(imdb_id) WHERE imdb_id IS NULL;

-- Candidate pull-quotes, scoped to one film MENTION (link_id), not the whole
-- article. A single-subject review has one link and every paragraph is a
-- fair candidate; a 25-film listicle or an uploaded book has many links, and
-- only the text actually windowed around a given mention should ever be
-- offered as that film's blurb — otherwise Ford v Ferrari's picker could
-- surface a paragraph from a chapter about a different movie entirely. A
-- film's public blurb is a random pick across candidates on its own link,
-- unless locked in film_curation_locks — this table is that pool, not the
-- final answer.
CREATE TABLE IF NOT EXISTS article_blurb_candidates (
  id           TEXT PRIMARY KEY,
  link_id      TEXT NOT NULL REFERENCES article_film_links(id) ON DELETE CASCADE,
  passage_text TEXT NOT NULL,
  position     INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_article_blurb_candidates_link ON article_blurb_candidates(link_id);

-- Same shape and same per-mention scoping as blurb candidates, but shorter
-- and more factual — "the production shut down for three weeks after..." —
-- split sentence-level rather than paragraph-level. A passage can
-- reasonably produce both a blurb candidate and a trivia candidate.
CREATE TABLE IF NOT EXISTS article_trivia_candidates (
  id         TEXT PRIMARY KEY,
  link_id    TEXT NOT NULL REFERENCES article_film_links(id) ON DELETE CASCADE,
  fact_text  TEXT NOT NULL,
  position   INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_article_trivia_candidates_link ON article_trivia_candidates(link_id);

-- One row per franchise, sourced from Wikipedia's "Lists of feature film
-- series" meta-index (see src/lib/scraping/film-series.ts). wiki_page
-- records which of the ~11 "List of feature film series with N entries"
-- pages this came from, purely for provenance/debugging, not looked up by.
CREATE TABLE IF NOT EXISTS film_series (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  wiki_page  TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- One row per film-in-a-series slot, in release order (position). imdb_id
-- is null until matchTitle() resolves it — same confidence vocabulary as
-- article_film_links, and the same "re-attempt on every library scan" relink
-- pattern (relinkUnmatchedFilmSeriesEntries), so a film added to the library
-- after its series was already scraped still links up automatically.
CREATE TABLE IF NOT EXISTS film_series_entries (
  id         TEXT PRIMARY KEY,
  series_id  TEXT NOT NULL REFERENCES film_series(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  raw_title  TEXT NOT NULL,
  raw_year   INTEGER,
  imdb_id    TEXT,
  confidence TEXT NOT NULL, -- 'exact' | 'fuzzy' | 'unmatched'
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_film_series_entries_series ON film_series_entries(series_id);
CREATE INDEX IF NOT EXISTS idx_film_series_entries_imdb ON film_series_entries(imdb_id);
CREATE INDEX IF NOT EXISTS idx_film_series_entries_unmatched ON film_series_entries(imdb_id) WHERE imdb_id IS NULL;

-- The curator's override, one row per film. Absence of a row means "auto":
-- a random blurb candidate and the highest-ranked accolade mention. A
-- locked blurb points at a specific scraped PASSAGE (locked_blurb_
-- candidate_id, a specific article_blurb_candidates row — an early version
-- of this table pointed at the whole article instead, which can't say
-- which of an article's several candidate passages was actually picked;
-- fixed via runVersionedMigrations() in db.ts before any real lock existed)
-- or is entirely curator-written (locked_blurb_text, candidate id null) —
-- same either/or for the accolade side.
-- locked_blurb_source_label/_url are set only alongside locked_blurb_text —
-- a manually-entered blurb (copy-pasted from a site not worth building a
-- scraper for) still deserves the same "who said this, and a link to read
-- more" treatment a scraped blurb gets for free from its article row.
-- The excerpt the curator chose from an uploaded book about one film, shown
-- under "Read more" when the film ends (readingFor in articles.ts). Chosen by
-- hand in the console's Reader, because a book has no address to link to and
-- a passage picked by a script is not what anyone would choose. Capped at
-- BOOK_EXCERPT_MAX characters (book-excerpts.ts): an excerpt, not a chapter.
-- One per book and film; a new choice replaces the last.
-- Channels: always-on lineups anyone can tune into, Pluto TV style
-- (channels.ts, channel-schedule.ts). Not streams: what is on is worked out
-- from epoch_ms and the lineup's running times when somebody looks, so
-- nothing is played or read while nobody is watching.
--
-- order_mode: 'in_order' plays the lineup as listed; 'shuffle' in a seeded
-- order, the same for everyone, that changes when the lineup is rebuilt.
CREATE TABLE IF NOT EXISTS channels (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  order_mode TEXT NOT NULL DEFAULT 'in_order',
  position   INTEGER NOT NULL DEFAULT 0, -- order on the guide
  epoch_ms   INTEGER NOT NULL,           -- when the lineup's first programme started
  built_at   INTEGER,                    -- when channel_slots was last worked out
  at_end     TEXT NOT NULL DEFAULT 'loop', -- loop | stop | remove (v69)
  slot_ms    INTEGER NOT NULL DEFAULT 0,   -- the timetable's slot; 0 = each programme its own length (v69)
  slot_rule  TEXT NOT NULL DEFAULT 'fixed', -- fixed (exactly slot_ms, cut if longer) | round (up to a multiple) (v70)
  resume_at_ms INTEGER NOT NULL DEFAULT 0,  -- after a deleted programme was skipped: the next starts here (v71)
  description TEXT NOT NULL DEFAULT '',     -- what the channel is, for the guide (v72)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- What the curator put on a channel, in order. kind:
--   item   ref = a file path: one film or one episode
--   group  ref = a library_groups group_id: every episode of a show, in air order
--   genre  ref = a Jellyfin genre name: every film in it (a rule; refilled on rebuild)
CREATE TABLE IF NOT EXISTS channel_entries (
  id         TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL,
  label      TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_channel_entries_channel ON channel_entries(channel_id, position);

-- The lineup worked out into programmes with running times: what the clock
-- runs over. Rebuilt from channel_entries when the channel is saved or
-- "Rebuild" is pressed, never per viewer.
CREATE TABLE IF NOT EXISTS channel_slots (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  idx        INTEGER NOT NULL,
  item_id    TEXT NOT NULL,
  path       TEXT NOT NULL,
  name       TEXT NOT NULL,
  runtime_ms INTEGER NOT NULL,
  PRIMARY KEY (channel_id, idx)
) STRICT;

CREATE TABLE IF NOT EXISTS book_excerpts (
  imdb_id    TEXT NOT NULL,
  article_id TEXT NOT NULL REFERENCES scraped_articles(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (imdb_id, article_id)
) STRICT;

CREATE TABLE IF NOT EXISTS film_curation_locks (
  imdb_id                    TEXT PRIMARY KEY,
  locked_blurb_candidate_id  TEXT REFERENCES article_blurb_candidates(id) ON DELETE SET NULL,
  locked_blurb_text          TEXT,
  locked_blurb_source_label  TEXT,
  locked_blurb_source_url    TEXT,
  locked_accolade_link_id    TEXT REFERENCES article_film_links(id) ON DELETE SET NULL,
  locked_accolade_entry_id   TEXT,
  updated_at                 INTEGER NOT NULL
) STRICT;

-- Trivia is a LIST, not a single pick, unlike the blurb above — a film
-- reasonably carries several facts at once. Any row here for an imdb_id
-- means "curated": show exactly these, in position order. No rows means
-- "auto": show up to 5 random article_trivia_candidates reachable through
-- that film's article_film_links. trivia_candidate_id NULL means the
-- curator typed this fact directly (custom_text holds it) rather than
-- picking a scraped one.
CREATE TABLE IF NOT EXISTS film_trivia_selections (
  id                   TEXT PRIMARY KEY,
  imdb_id              TEXT NOT NULL,
  trivia_candidate_id  TEXT REFERENCES article_trivia_candidates(id) ON DELETE SET NULL,
  custom_text          TEXT,
  position             INTEGER NOT NULL,
  created_at           INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_film_trivia_selections_imdb ON film_trivia_selections(imdb_id, position);

-- A curator-built accolade list (independent of anything scraped) — e.g.
-- "Mamnani's Favourite Car Movies".
CREATE TABLE IF NOT EXISTS curator_accolades (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- One slot in a curator-built list. Same not-yet-in-library support as
-- article_film_links: imdb_id is NULL until the film is matched, and the
-- library scan re-resolves it the same way.
CREATE TABLE IF NOT EXISTS curator_accolade_entries (
  id           TEXT PRIMARY KEY,
  accolade_id  TEXT NOT NULL REFERENCES curator_accolades(id) ON DELETE CASCADE,
  slot         INTEGER NOT NULL,
  imdb_id      TEXT,
  raw_title    TEXT NOT NULL,
  raw_year     INTEGER,
  blurb_text   TEXT,
  created_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_curator_accolade_entries_accolade ON curator_accolade_entries(accolade_id);
CREATE INDEX IF NOT EXISTS idx_curator_accolade_entries_unmatched ON curator_accolade_entries(imdb_id) WHERE imdb_id IS NULL;

-- One scrape/extract run against one source (a web fetch, or processing one
-- uploaded PDF). Mirrors media_jobs' shape on purpose — the dashboard's
-- job-progress UI pattern (poll status/progress) is reused as-is rather
-- than invented twice.
CREATE TABLE IF NOT EXISTS scrape_jobs (
  id             TEXT PRIMARY KEY,
  source_id      TEXT NOT NULL REFERENCES scrape_sources(id) ON DELETE CASCADE,
  status         TEXT NOT NULL, -- pending | running | done | failed
  progress       INTEGER NOT NULL DEFAULT 0,
  found_count    INTEGER NOT NULL DEFAULT 0,
  matched_count  INTEGER NOT NULL DEFAULT 0,
  error          TEXT,
  -- Set only for a per-film source (Wikipedia) — a per-site crawl
  -- (yearendlists, a review site) covers many films in one job and leaves
  -- this null. Lets the Wikipedia backfill scheduler know which films it's
  -- already tried, successful or not, so a film with no Wikipedia page
  -- doesn't get re-attempted forever.
  film_imdb_id   TEXT,
  created_at     INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER
) STRICT;

CREATE INDEX IF NOT EXISTS idx_scrape_jobs_film ON scrape_jobs(source_id, film_imdb_id);

CREATE INDEX IF NOT EXISTS idx_scrape_jobs_source ON scrape_jobs(source_id, created_at DESC);

-- Seeded once, idempotently: the sites vetted for robots.txt/ToS when this
-- feature was designed, plus the always-enabled "Uploaded Books" pseudo-
-- source PDFs land under. yearendlists.com and Wikipedia (via its official
-- API, not HTML scraping — Wikipedia's own robots.txt/ToS explicitly
-- prefer this) ship enabled; the review sites are configured and ready but
-- untested against real content until turned on from the dashboard.
INSERT OR IGNORE INTO scrape_sources (id, name, base_url, source_type, kind, enabled, created_at) VALUES
  ('uploaded-books', 'Uploaded Books', NULL, 'pdf_upload', 'review', 1, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('yearendlists', 'Year End Lists', 'https://www.yearendlists.com', 'web', 'accolade', 1, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('wikipedia', 'Wikipedia', 'https://en.wikipedia.org', 'web', 'accolade', 1, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('the-ringer', 'The Ringer', 'https://www.theringer.com', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('the-ringer-tv', 'The Ringer (TV)', 'https://www.theringer.com', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('brightwalldarkroom', 'Bright Wall/Dark Room', 'https://www.brightwalldarkroom.com', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('reverseshot', 'Reverse Shot', 'https://reverseshot.org', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('davidbordwell', 'David Bordwell''s Website on Cinema', 'https://www.davidbordwell.net', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('kinoeye', 'Kinoeye', 'https://www.kinoeye.org', 'web', 'review', 0, CAST(strftime('%s','now') AS INTEGER) * 1000),
  ('filmseries', 'Wikipedia Film Series Index', 'https://en.wikipedia.org', 'web', 'accolade', 1, CAST(strftime('%s','now') AS INTEGER) * 1000);

CREATE INDEX IF NOT EXISTS idx_sessions_user     ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires  ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_invites_created   ON invites(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_invite      ON users(invited_by_invite_id);

-- Viewer ratings and comments — "Community": what the actual people
-- watching this library think, alongside the external IMDb/RT/Metacritic
-- scores and the curator's own accolades. Keyed by IMDb id, same as
-- rating_cache and every Accolades table — a movie's own id, or a grouped
-- TV show's SERIES id (library_group_series.imdb_id), never a Jellyfin
-- item id or one episode's id, so a show's conversation stays in one place
-- regardless of which episode someone's watching.

CREATE TABLE IF NOT EXISTS user_ratings (
  id         TEXT PRIMARY KEY,
  imdb_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The UI shows half-star increments (0.5-5.0), but that's just this same
  -- 1-10 integer scale relabeled — 1 = half a star, 10 = five stars. See
  -- src/lib/stars.ts for the (display-only) conversion. No schema change
  -- needed when the rating scale's presentation changed after this table
  -- first shipped.
  score      INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(imdb_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_user_ratings_imdb ON user_ratings(imdb_id);

-- One level of replies only (parent_id points at a top-level comment,
-- enforced in the write path, not here). Plain text, not the Accolades
-- rich-text allowlist — this is chat between people who know each other,
-- not curated prose.
--
-- deleted_at is a soft delete: a reply thread must survive its parent
-- comment being removed, so a deleted comment becomes a "[deleted]"
-- placeholder rather than a hard DELETE, which would cascade and take
-- other people's replies out with it.
CREATE TABLE IF NOT EXISTS film_comments (
  id         TEXT PRIMARY KEY,
  imdb_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  TEXT REFERENCES film_comments(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at  INTEGER,
  deleted_at INTEGER
) STRICT;

CREATE INDEX IF NOT EXISTS idx_film_comments_imdb   ON film_comments(imdb_id, created_at);
CREATE INDEX IF NOT EXISTS idx_film_comments_parent ON film_comments(parent_id);

-- In-app only (no push/email). Three kinds: 'reply' (someone replied to your
-- comment — has actor_user_id + comment_id), 'new_item' (a title was just
-- added to the library — system-generated, no actor), 'curators_pick' (the
-- curator flagged a title for you — system-generated from the console, no
-- app-level user account to attribute it to since curator actions are
-- admin-key gated, not session-based).
--
-- film_title/film_href are a snapshot, not a live lookup: this app has no
-- local index from imdb_id back to a Jellyfin item or group id (Jellyfin
-- holds that association, not this database), and resolving one per row
-- every time the bell dropdown opens would mean a Jellyfin round trip per
-- notification. Whatever wrote the row already had both on hand at the
-- moment that made the notification true, so they're captured once, here.
CREATE TABLE IF NOT EXISTS notifications (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL DEFAULT 'reply',
  actor_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  comment_id    TEXT REFERENCES film_comments(id) ON DELETE CASCADE,
  imdb_id       TEXT NOT NULL,
  film_title    TEXT NOT NULL,
  -- e.g. "/item/{id}" for a movie or "/collection/{groupId}" for a show.
  film_href     TEXT NOT NULL,
  -- "new_episodes" only — how many episodes just became visible. NULL for
  -- every other kind.
  episode_count INTEGER,
  -- "curators_pick" only — the curator's own reason for sending this, typed in
  -- the console when the pick goes out. Shown on the film's page and on the
  -- Picks page for the person who received it, and kept for good: it is the
  -- recommendation itself, not a transient alert. The bell text does NOT use
  -- it (see NotificationBell.tsx) — that stays one line.
  note          TEXT,
  created_at    INTEGER NOT NULL,
  read_at       INTEGER
) STRICT;

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at DESC);

-- Snapshot of every movie the library-notify tick loop has already seen, so
-- it can tell "genuinely new since last tick" apart from "already known" —
-- see src/lib/library-notify.ts. The first-ever tick on a fresh database
-- populates this without notifying anyone (nothing counts as "new" against
-- an empty snapshot), so turning this feature on never floods every user
-- with the whole existing library at once.
CREATE TABLE IF NOT EXISTS known_library_items (
  imdb_id      TEXT PRIMARY KEY,
  jellyfin_id  TEXT NOT NULL,
  name         TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL
) STRICT;

-- Same "diff against last tick" snapshot as known_library_items, for TV
-- groups instead of movies — see runTvNotifyTick() in library-notify.ts. A
-- "TV show" here is any library_groups entry with a linked
-- library_group_series row (an admin-confirmed real series, not an
-- arbitrary multi-file grouping like a clip compilation), and
-- episode_count is how many of its member paths currently have confirmed
-- metadata (library_confirmed_metadata) — i.e. how many episodes are
-- actually visible to viewers right now, not how many files exist. The
-- first-ever tick seeds every already-existing group at its current count
-- without notifying anyone, same reasoning as known_library_items: turning
-- this on must not announce "153 new episodes" for a show grouped minutes
-- before the feature shipped.
CREATE TABLE IF NOT EXISTS known_library_groups (
  group_id      TEXT PRIMARY KEY,
  imdb_id       TEXT NOT NULL,
  name          TEXT NOT NULL,
  episode_count INTEGER NOT NULL,
  first_seen_at INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
) STRICT;

-- ------------------------------------------------------------------
-- Watch parties. Owned jointly by the gate app (creating rooms, guest
-- links, notifications) and the separate "party" realtime process
-- (chat/sync over WebSocket) — both open this same database file directly,
-- same as scripts/media-worker.mjs already does, safe under WAL for the
-- same reason that comment gives. Nothing here is written by anything
-- else, so there's no cross-process write contention with the tables
-- above.
-- ------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS party_rooms (
  id              TEXT PRIMARY KEY,
  jellyfin_id     TEXT NOT NULL,
  film_title      TEXT NOT NULL,
  film_href       TEXT NOT NULL,
  creator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- NULL = instant party, already live from created_at.
  scheduled_at    INTEGER,
  -- Set once, either immediately (instant) or when the scheduled tick
  -- fires (see runPartyScheduleTick() in library-notify.ts).
  started_at      INTEGER,
  ended_at        INTEGER,
  created_at      INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_party_rooms_live ON party_rooms(started_at, ended_at);

-- A per-person link/QR the creator mints for someone who doesn't have (or
-- doesn't want to make) an account here — "let them talk without signing
-- up," but still as a stable, nameable identity across the whole
-- conversation rather than an anonymous firehose. label defaults to
-- "Guest N" if the creator doesn't type a real name; either way it's what
-- shows next to that person's messages. The token itself (in the URL path,
-- see /party/[roomId]/g/[token]) IS the credential — knowing it is what
-- lets that specific link's holder post as that identity, same trust model
-- as this app's own invite links.
CREATE TABLE IF NOT EXISTS party_guest_links (
  token      TEXT PRIMARY KEY,
  room_id    TEXT NOT NULL REFERENCES party_rooms(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_party_guest_links_room ON party_guest_links(room_id);

-- Exactly one of user_id/guest_token is set on every row below — a real
-- account or a guest link, never both and never neither. display_name is
-- a snapshot (the username or guest label AT SEND TIME) rather than a join
-- through to users/party_guest_links, so a later username change or a
-- guest link with a since-edited label doesn't rewrite history someone
-- already read.
CREATE TABLE IF NOT EXISTS party_messages (
  id           TEXT PRIMARY KEY,
  room_id      TEXT NOT NULL REFERENCES party_rooms(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE CASCADE,
  guest_token  TEXT REFERENCES party_guest_links(token) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  -- The message this one answers (v56). Added by ALTER in db.ts for
  -- databases from before it; here for fresh ones.
  reply_to_id  TEXT,
  CHECK ((user_id IS NULL) != (guest_token IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_party_messages_room ON party_messages(room_id, created_at);

-- Emoji reactions on a party chat message (v56). One row per person per
-- emoji per message; reacting again takes it back. reactor is "u:<userId>"
-- or "g:<guest token>" so one key covers both kinds of participant, and is
-- never sent to clients (a guest token is that guest's way in); only
-- display_name is.
CREATE TABLE IF NOT EXISTS party_message_reactions (
  message_id   TEXT NOT NULL REFERENCES party_messages(id) ON DELETE CASCADE,
  reactor      TEXT NOT NULL,
  display_name TEXT NOT NULL,
  emoji        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (message_id, reactor, emoji)
) STRICT;

-- Who besides the room's creator currently has playback control (pause,
-- seek) — granted via the participant list's three-dot menu. The creator
-- always has control implicitly and never needs a row here.
CREATE TABLE IF NOT EXISTS party_controllers (
  room_id     TEXT NOT NULL,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  guest_token TEXT REFERENCES party_guest_links(token) ON DELETE CASCADE,
  granted_at  INTEGER NOT NULL,
  -- Why they have control (v58): 'granted' by the creator, or 'inherited'
  -- when the creator left and control passed to them (party-room.ts,
  -- planOrphan). Revoking works the same for both. Added by ALTER in db.ts
  -- for databases from before it.
  reason      TEXT NOT NULL DEFAULT 'granted',
  CHECK ((user_id IS NULL) != (guest_token IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_party_controllers_room ON party_controllers(room_id);

-- ------------------------------------------------------------------
-- Scheduled rollout: a curator sets a release cadence for a TV show
-- (library_groups) or a film series (film_series), instead of every
-- confirmed episode/owned film being visible the instant it's ready. See
-- DESIGN-scheduled-rollout.md. One shape covers both subjects —
-- subject_type/subject_id say which library_groups.group_id or
-- film_series.id a plan belongs to, and each slot points at whichever of
-- path (a TV episode's file) or imdb_id (a film series entry's film) its
-- own subject_type actually uses; the other stays NULL. Kept as one pair
-- of tables rather than two near-identical ones: the plan/slot/reveal
-- mechanics (cadence math, "declare a total, add the rest later",
-- revealed_at gating) are identical for both, only what a slot ultimately
-- *points at* differs.
-- ------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS library_rollout_plans (
  id             TEXT PRIMARY KEY,
  subject_type   TEXT NOT NULL, -- "group" (TV, library_groups.group_id) | "series" (film, film_series.id)
  subject_id     TEXT NOT NULL,
  mode           TEXT NOT NULL, -- "immediate" | "daily" | "weekly"
  per_release    INTEGER NOT NULL DEFAULT 1,
  weekday        INTEGER, -- 0=Sunday..6=Saturday, "weekly" only
  time_of_day    TEXT, -- "HH:MM", 24h, server-local
  start_at       INTEGER NOT NULL,
  expected_total INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE(subject_type, subject_id)
) STRICT;

-- A release-order position with a computed release_at timestamp, which can
-- exist before the thing behind it is even owned (path/imdb_id is NULL
-- until a curator groups the matching episode file, or until a declared
-- film series slot gets matched to an owned film) — this is what lets a
-- curator declare "22 episodes" or "7 films" up front and keep adding to
-- the library before each one's actual scheduled slot, per the original
-- ask. Regenerating a plan recomputes release_at for every slot with
-- revealed_at IS NULL; an already-revealed slot is left alone so nothing
-- already shown gets pulled back.
CREATE TABLE IF NOT EXISTS library_rollout_slots (
  id          TEXT PRIMARY KEY,
  plan_id     TEXT NOT NULL REFERENCES library_rollout_plans(id) ON DELETE CASCADE,
  slot_index  INTEGER NOT NULL,
  release_at  INTEGER NOT NULL,
  path        TEXT, -- subject_type "group" only
  imdb_id     TEXT, -- subject_type "series" only
  revealed_at INTEGER,
  UNIQUE(plan_id, slot_index)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_rollout_plans_subject ON library_rollout_plans(subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_rollout_slots_plan ON library_rollout_slots(plan_id);
CREATE INDEX IF NOT EXISTS idx_rollout_slots_path ON library_rollout_slots(path);
CREATE INDEX IF NOT EXISTS idx_rollout_slots_imdb ON library_rollout_slots(imdb_id);
CREATE INDEX IF NOT EXISTS idx_rollout_slots_due ON library_rollout_slots(release_at) WHERE revealed_at IS NULL;

-- v43: Screening Room. An expiring link that lets one person watch ONE film,
-- with no account and no library. New tables only, so CREATE TABLE IF NOT
-- EXISTS covers it and nothing belongs in runVersionedMigrations().
CREATE TABLE IF NOT EXISTS screenings (
  id                  TEXT PRIMARY KEY,
  -- SHA-256 only, exactly like invites: the plaintext token exists in one
  -- place for one moment, the response to the curator who created it.
  token_hash          TEXT NOT NULL UNIQUE,
  created_by_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_label     TEXT,
  recipient_email     TEXT,
  message             TEXT,
  expires_at          INTEGER NOT NULL,
  window_hours        INTEGER NOT NULL,
  window_starts_on    TEXT NOT NULL,
  window_started_at   INTEGER,
  max_devices         INTEGER NOT NULL DEFAULT 2,
  max_concurrent      INTEGER NOT NULL DEFAULT 1,
  stamp_name          INTEGER NOT NULL DEFAULT 0,
  device_attempts     INTEGER NOT NULL DEFAULT 0,
  first_opened_at     INTEGER,
  revoked_at          INTEGER,
  created_at          INTEGER NOT NULL
) STRICT;

-- A table rather than a column: this library is full of films split across two
-- files and shows grouped into series, so sending "a film" that is really part
-- one of Fanny and Alexander would be a silently broken screening.
-- item_path and imdb_id ride along because Jellyfin item ids are NOT stable
-- across a library rebuild; resolve by id, fall back to path, then IMDb id.
CREATE TABLE IF NOT EXISTS screening_items (
  screening_id     TEXT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  jellyfin_item_id TEXT NOT NULL,
  item_path        TEXT,
  imdb_id          TEXT,
  title            TEXT NOT NULL,
  PRIMARY KEY (screening_id, position)
) STRICT;

CREATE TABLE IF NOT EXISTS screening_sessions (
  id                 TEXT PRIMARY KEY,
  screening_id       TEXT NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  jellyfin_device_id TEXT NOT NULL,
  display_name       TEXT,
  created_at         INTEGER NOT NULL,
  last_seen_at       INTEGER NOT NULL,
  user_agent         TEXT,
  ip                 TEXT
) STRICT;

-- Screenings share one Jellyfin service account, so Jellyfin's own UserData
-- would bleed one stranger's resume position into another's. Track it here
-- instead, per screening session.
CREATE TABLE IF NOT EXISTS screening_progress (
  screening_session_id TEXT NOT NULL REFERENCES screening_sessions(id) ON DELETE CASCADE,
  jellyfin_item_id     TEXT NOT NULL,
  position_ticks       INTEGER NOT NULL DEFAULT 0,
  updated_at           INTEGER NOT NULL,
  PRIMARY KEY (screening_session_id, jellyfin_item_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_screenings_creator ON screenings(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_screening_sessions_screening ON screening_sessions(screening_id);

-- v44: TMDB, fetched once and kept.
--
-- payload is the raw JSON response. That is deliberate: the point of this
-- table is that a new use of TMDB data costs a SQL read rather than another
-- round trip, and this host reaches TMDB badly enough (repeated ECONNRESET,
-- one call in thirty failing outright) that re-fetching for each new idea is
-- not something to design around. Extracted columns exist only for joining.
--
-- season and episode use -1 rather than NULL so the primary key actually
-- constrains: NULLs are not equal to each other in SQLite, so a NULL-bearing
-- key would happily store the same row twice.
CREATE TABLE IF NOT EXISTS tmdb_cache (
  kind       TEXT NOT NULL,    -- movie | tv | season | collection
  tmdb_id    INTEGER NOT NULL,
  season     INTEGER NOT NULL DEFAULT -1,
  episode    INTEGER NOT NULL DEFAULT -1,
  imdb_id    TEXT,
  payload    TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (kind, tmdb_id, season, episode)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tmdb_cache_imdb ON tmdb_cache(imdb_id);
CREATE INDEX IF NOT EXISTS idx_tmdb_cache_stale ON tmdb_cache(fetched_at);

-- What a thing in this library IS, over in TMDB.
--
-- Keyed on path for a file and on group_id for a show, matching the curation
-- layer everywhere else here: Jellyfin item ids do not survive a library
-- rebuild and paths do.
CREATE TABLE IF NOT EXISTS tmdb_links (
  subject_type TEXT NOT NULL,   -- path | group
  subject_id   TEXT NOT NULL,
  tmdb_kind    TEXT NOT NULL,   -- movie | tv
  tmdb_id      INTEGER NOT NULL,
  season       INTEGER,         -- set for an episode file
  episode      INTEGER,
  resolved_by  TEXT NOT NULL,   -- imdb | search | manual
  linked_at    INTEGER NOT NULL,
  PRIMARY KEY (subject_type, subject_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tmdb_links_tmdb ON tmdb_links(tmdb_kind, tmdb_id);

-- People, as records rather than fields inside a cached blob.
--
-- Jellyfin holds ZERO people of type DirectorOfPhotography, Editor, Composer
-- or ProductionDesign across all 1,181 items -- only Director, Actor, Writer
-- and Producer. So a cinematographer has no Jellyfin person row to hang a
-- photo or a page on, and CastRow's href of /person/{jellyfin id} has nothing
-- to point at. These three tables are that missing home.
--
-- Keyed on the TMDB person id, which is stable and global. Deliberately NOT on
-- a Jellyfin person id, which does not survive a library rebuild -- the same
-- reasoning that made tmdb_links key on path rather than item id.
CREATE TABLE IF NOT EXISTS tmdb_people (
  tmdb_id      INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  profile_path TEXT,             -- TMDB's own path; NULL when they have no photo
  updated_at   INTEGER NOT NULL
) STRICT;

-- What in THIS library a person is credited on, and for what.
--
-- subject_type/subject_id match tmdb_links exactly (path for a file, group for
-- a show), so "everything here this person worked on" is one indexed read
-- instead of parsing 390 cached payloads on every person page. That parse is
-- precisely the cost the projection layer exists to avoid.
--
-- The primary key includes job because one person genuinely holds two on the
-- same film -- Clouzot directed and co-wrote The Wages of Fear, and Pablo
-- Rosso shot [REC] while also appearing in it.
CREATE TABLE IF NOT EXISTS tmdb_credits (
  tmdb_person_id INTEGER NOT NULL,
  subject_type   TEXT NOT NULL,   -- path | group
  subject_id     TEXT NOT NULL,
  department     TEXT NOT NULL,   -- cast | directors | writers | cinematographers | composers | editors | productionDesigners
  job            TEXT NOT NULL,   -- the crew job, or the character name for cast
  ord            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tmdb_person_id, subject_type, subject_id, department, job)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tmdb_credits_subject ON tmdb_credits(subject_type, subject_id);

-- The photo bytes themselves.
--
-- In the database rather than on the data volume for three reasons: they ride
-- the existing daily backup with no change to it, a row can never drift apart
-- from the image it names, and undoing the whole thing is one DELETE. At w185
-- a headshot is around 12 KB, so the realistic ceiling here is tens of
-- megabytes against a 181 MB database that already carries 27 MB of payload.
--
-- Filled lazily, never by a backfill loop: a miss fetches once, stores, and
-- serves; a failure 404s and the card falls back to initials, which it already
-- does for every person Jellyfin has no photo for. That matters because the
-- two budgeted loops written for TMDB both had the same bug -- spending the
-- budget without recording progress -- and a cache with no loop cannot.
CREATE TABLE IF NOT EXISTS tmdb_images (
  path         TEXT NOT NULL,    -- TMDB file_path, e.g. /8MTHVfhHBgXrqTNHs.jpg
  size         TEXT NOT NULL,    -- the rendition asked for: w185, w300, ...
  bytes        BLOB NOT NULL,
  content_type TEXT NOT NULL,
  byte_len     INTEGER NOT NULL,
  fetched_at   INTEGER NOT NULL,
  PRIMARY KEY (path, size)
) STRICT;

-- Picks (v48): a titled list of films and shows the curator publishes, to
-- everyone or to chosen people. Ranked or not, with a writeup per title.
-- Replaces the per-person "Curator's Pick" notification and the curations
-- cards, which held one film or one link each.
CREATE TABLE IF NOT EXISTS picks (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  subtitle     TEXT,
  ranked       INTEGER NOT NULL DEFAULT 0,
  -- A word under each poster instead of a number (v51): pick_items.label.
  -- Never set together with ranked.
  labelled     INTEGER NOT NULL DEFAULT 0,
  audience     TEXT NOT NULL DEFAULT 'everyone', -- 'everyone' | 'people'
  status       TEXT NOT NULL DEFAULT 'draft',    -- 'draft' | 'live'
  -- Home shows a pick for a week after it is first published; pinned keeps it
  -- there for as long as the curator wants.
  pinned       INTEGER NOT NULL DEFAULT 0,
  -- Order on the Picks page, highest first. A new pick takes max + 1, so
  -- newest is on top until the curator drags them.
  position     INTEGER NOT NULL DEFAULT 0,
  -- Where a converted pick was copied from. The pick is the curator's own
  -- copy; this is only the credit line.
  source_kind  TEXT,                             -- 'article' | 'accolade'
  source_id    TEXT,
  source_label TEXT,
  source_url   TEXT,
  -- First publish only: unpublishing and publishing again does not restart
  -- the week on Home.
  published_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;

-- One title in a pick. Same not-yet-in-library support as
-- curator_accolade_entries: imdb_id is NULL until matched, and a library
-- scan re-resolves it, so a converted list gains films as they arrive.
CREATE TABLE IF NOT EXISTS pick_items (
  id                   TEXT PRIMARY KEY,
  pick_id              TEXT NOT NULL REFERENCES picks(id) ON DELETE CASCADE,
  position             INTEGER NOT NULL,
  -- The number shown in a ranked pick. Set for a list converted from a
  -- source, which keeps the source's own ranks (so they skip the films not
  -- in the library); NULL means "number by position".
  rank                 INTEGER,
  -- The word shown in a labelled pick; NULL shows nothing under that poster.
  label                TEXT,
  -- Leaving soon only (v75): put where it is by hand, so the sorting by
  -- leaving date (leaving-order.ts) leaves it there.
  placed               INTEGER NOT NULL DEFAULT 0,
  kind                 TEXT NOT NULL DEFAULT 'film', -- 'film' | 'show' | 'episode'
  imdb_id              TEXT,
  group_id             TEXT,                         -- shows, and an episode's show: library_groups.group_id
  -- Episodes: the file's path. An episode has no IMDb id, and a Jellyfin item
  -- id does not survive a library rebuild; a path does.
  item_path            TEXT,
  raw_title            TEXT NOT NULL,
  raw_year             INTEGER,
  writeup              TEXT,
  writeup_source_label TEXT,
  writeup_source_url   TEXT,
  created_at           INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_pick_items_pick ON pick_items(pick_id, position);
CREATE INDEX IF NOT EXISTS idx_pick_items_imdb ON pick_items(imdb_id);
CREATE INDEX IF NOT EXISTS idx_pick_items_group ON pick_items(group_id);

-- Who a pick with audience = 'people' is for. notified_at records the bell
-- notification, so editing a live pick only notifies people added since.
CREATE TABLE IF NOT EXISTS pick_recipients (
  pick_id     TEXT NOT NULL REFERENCES picks(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notified_at INTEGER,
  PRIMARY KEY (pick_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_pick_recipients_user ON pick_recipients(user_id);

-- Pages a list scraper opened and found not to be a film list (v47). Only a
-- few in a hundred of a site's articles are lists; this is what stops each
-- run from fetching the other ninety-odd again.
CREATE TABLE IF NOT EXISTS scrape_checked_urls (
  url        TEXT PRIMARY KEY,
  source_id  TEXT NOT NULL,
  checked_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_scrape_checked_urls_source ON scrape_checked_urls(source_id);

-- Scheduled jobs (v50): what runs on a schedule, when, and what happened.
-- Times are the curator's wall clock, India Standard Time; next_run_at is an
-- ordinary UTC millisecond instant worked out from them (job-schedule.ts).
CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,              -- a key of job-kinds.ts
  label           TEXT NOT NULL,
  params          TEXT NOT NULL DEFAULT '{}', -- JSON, the kind's own settings
  cadence         TEXT NOT NULL,              -- 'daily' | 'weekly' | 'monthly'
  hour            INTEGER NOT NULL,
  minute          INTEGER NOT NULL,
  weekday         INTEGER,                    -- weekly: 0 = Sunday
  month_day       INTEGER,                    -- monthly: 1-31, clamped to the month
  enabled         INTEGER NOT NULL DEFAULT 1,
  skip_if_playing INTEGER NOT NULL DEFAULT 0,
  builtin         INTEGER NOT NULL DEFAULT 0,
  runner          TEXT NOT NULL DEFAULT 'gate', -- 'gate' | 'worker' | 'loop' | 'host' (scheduler.ts)
  next_run_at     INTEGER NOT NULL,
  waiting_since   INTEGER,
  run_requested   INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS job_runs (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
  trigger     TEXT NOT NULL,                  -- 'schedule' | 'manual'
  status      TEXT NOT NULL,                  -- 'running' | 'done' | 'failed'
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  summary     TEXT,
  error       TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_job_runs_job ON job_runs(job_id, started_at DESC);

-- The blurb and accolade a film is showing when the curator has not locked
-- one (v50). A rotation job moves these on; a film with no row here behaves
-- as it did before there were any. See rotation.ts.
CREATE TABLE IF NOT EXISTS film_rotation (
  imdb_id            TEXT PRIMARY KEY,
  blurb_candidate_id TEXT,
  accolade_ref       TEXT,   -- 'link:{id}' | 'entry:{id}'
  blurb_at           INTEGER,
  accolade_at        INTEGER
) STRICT;

-- What a file's folders say it is (v53): one row per unidentified file that
-- a match was found for. 'open' waits for the curator's yes or no; 'applied'
-- was certain enough to apply unasked, or was accepted; 'dismissed' is a no,
-- kept so the same film is not offered for that file again; 'failed' could
-- not be applied and is tried again on the next pass. See folder-match.ts.
CREATE TABLE IF NOT EXISTS folder_match_suggestions (
  path        TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL,
  name        TEXT NOT NULL,       -- what the library called the file
  tmdb_id     INTEGER NOT NULL,
  title       TEXT NOT NULL,
  year        INTEGER,
  poster_path TEXT,
  certainty   TEXT NOT NULL,       -- certain | likely
  why         TEXT NOT NULL,
  status      TEXT NOT NULL,       -- open | applied | dismissed | failed
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER
) STRICT;

-- Folders marked in the console to be deleted from the library and the drive
-- (v53). delete_at is thirty days after marked_at unless the
-- curator set another number of days; until then the films
-- inside only say "Leaving soon". due_seen_at is the first scheduled run that
-- found the folder due: it is deleted on a later run, never on that one, so
-- a single wrong clock reading cannot delete anything. A deleted folder's row
-- is kept, with deleted_at and how many video files went. path may also be one
-- video file, for a film that shares its folder. See
-- folder-removals.ts.
CREATE TABLE IF NOT EXISTS folder_removals (
  path          TEXT PRIMARY KEY,   -- as Jellyfin sees it: /media/Horror/Wolf Creek
  marked_at     INTEGER NOT NULL,
  delete_at     INTEGER NOT NULL,
  due_seen_at   INTEGER,
  deleted_at    INTEGER,
  files_deleted INTEGER
) STRICT;

-- What the curator wrote about a title in the Leaving soon pick, kept after
-- the title has left it (v54) — unmarked, or deleted from the drive with its
-- folder. A pick item's row goes when the title does; this is where its
-- words go, so that if the film ever comes back and is leaving again, what
-- was written about it is put back. Keyed the way the pick keys its titles:
-- 'film:tt0082933', 'show:{group id}', 'path:/media/...'. One row per title,
-- overwritten each time it leaves. Never deleted by the site.
CREATE TABLE IF NOT EXISTS leaving_writeups (
  key                  TEXT PRIMARY KEY,
  raw_title            TEXT NOT NULL,
  raw_year             INTEGER,
  rank                 INTEGER,
  label                TEXT,
  writeup              TEXT,
  writeup_source_label TEXT,
  writeup_source_url   TEXT,
  -- Why it left the pick: 'deleted' with its folder, or 'kept' (unmarked).
  left_because         TEXT NOT NULL,
  left_at              INTEGER NOT NULL
) STRICT;

-- What the worker found when it read a file through for damage (v55). One
-- row per file, written by scripts/media-worker.mjs; size and mtime_ms are
-- the file as it was when checked, so a replaced file is checked again.
-- verdict 'damaged' keeps the file off the site's listings unless allowed is
-- set by the curator ("show anyway"). See scripts/file-check.mjs for what is
-- counted and file-checks.ts for the reading side.
CREATE TABLE IF NOT EXISTS file_checks (
  path         TEXT PRIMARY KEY,   -- as Jellyfin sees it: /media/...
  size         INTEGER NOT NULL,
  mtime_ms     INTEGER NOT NULL,
  checked_at   INTEGER NOT NULL,
  audio_errors INTEGER NOT NULL DEFAULT 0,
  video_errors INTEGER NOT NULL DEFAULT 0,
  verdict      TEXT NOT NULL,      -- ok | minor | damaged
  detail       TEXT,
  allowed      INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX IF NOT EXISTS idx_file_checks_verdict ON file_checks(verdict);

-- Browser audio (v60; v59 is users.is_admin, PR #38): a stereo AAC track
-- added to a film whose main sound track a browser cannot play
-- (scripts/browser-audio.mjs). One row per file, so each is looked at once:
-- status 'added', 'not_needed' (with why), 'failed' (with
-- why; not retried until the file changes), or 'requested' by the curator
-- ("Add browser audio now"), which the worker takes first. size/mtime_ms are
-- the file as last seen, so a replaced file is looked at again.
CREATE TABLE IF NOT EXISTS browser_audio (
  path         TEXT PRIMARY KEY,   -- as the worker sees it: /media/...
  size         INTEGER NOT NULL,
  mtime_ms     INTEGER NOT NULL,
  status       TEXT NOT NULL,      -- added | not_needed | failed | requested
  detail       TEXT,
  checked_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_browser_audio_status ON browser_audio(status);

-- What OMDb says an IMDb id IS (v57): a movie, a series, or an episode and of
-- which series. Written from the same response as rating_cache, so it costs
-- no extra call; Jellyfin matches episode files as films, and this is how an
-- episode is told apart (series-detect.ts). season/episode are OMDb's own.
CREATE TABLE IF NOT EXISTS omdb_title_kind (
  imdb_id        TEXT PRIMARY KEY,
  type           TEXT NOT NULL,      -- movie | series | episode | game | ...
  series_imdb_id TEXT,               -- set for an episode
  season         INTEGER,
  episode        INTEGER,
  fetched_at     INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_omdb_title_kind_type ON omdb_title_kind(type);

-- What a series is called, by the key series-detect.ts gives it
-- ("imdb:tt0123" / "tmdb:456"), once OMDb or TMDB has been asked. Lets the
-- console say "Group as Nirvanna the Band the Show" without asking again.
CREATE TABLE IF NOT EXISTS series_names (
  series_key TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- Groups the auto-grouper made, and for which series. A group with no row
-- here was made by hand. Either way the auto-grouper only ever adds new
-- episodes to a group; it never moves, splits or renames one.
CREATE TABLE IF NOT EXISTS library_group_auto (
  group_id   TEXT PRIMARY KEY,
  series_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

-- What the curator has said must stay ungrouped (v57). subject is either a
-- series key ("imdb:tt0123"), written when its group is dissolved, so the
-- auto-grouper does not make it again; or "path:" + a file path, written when
-- a file is taken out of a group or its group is dissolved, so it is not
-- grouped again and is shown as a film. "Group as ..." in the console clears
-- the rows it overrides.
CREATE TABLE IF NOT EXISTS library_group_declined (
  subject    TEXT PRIMARY KEY,
  label      TEXT,
  created_at INTEGER NOT NULL
) STRICT;

-- Every library file's catalogue state (v61; docs/catalogue-state.md, 3.2).
-- A projection, not a source: rewritten whole by refreshCatalogue() from the
-- tables that hold the facts, and one row at a time after each decision. The
-- site never reads it to decide what is shown (it derives that live), so a
-- stale row can only make a count lag. Dropping it loses nothing.
CREATE TABLE IF NOT EXISTS catalogue_items (
  path        TEXT PRIMARY KEY,
  item_id     TEXT,
  name        TEXT,
  state       TEXT NOT NULL,     -- visible | placed | held | needs_decision | identifying
  reason      TEXT,              -- the primary reason code, null when visible
  reasons     TEXT NOT NULL,     -- JSON: every reason, with its words
  placement   TEXT,              -- JSON
  detail      TEXT,              -- the primary reason in words
  needs_you   INTEGER NOT NULL DEFAULT 0,
  decided_by  TEXT,              -- from the latest decision, if any
  decided_at  INTEGER,
  derived_at  INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_catalogue_items_state ON catalogue_items(state);

-- Who decided what about a file (v61; 3.3). Append-only, written by the
-- decision API and the older endpoints it wraps; never read to derive a state.
CREATE TABLE IF NOT EXISTS catalogue_decisions (
  id         TEXT PRIMARY KEY,
  path       TEXT NOT NULL,
  action     TEXT NOT NULL,
  params     TEXT,            -- JSON
  reason     TEXT,            -- the reason it answered, when one
  decided_by TEXT NOT NULL,   -- "curator", "auto-group", "folder-match", ...
  decided_at INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_catalogue_decisions_path ON catalogue_decisions(path, decided_at);

-- Cards a viewer took out of Continue watching (v62; next-up.ts). Not a
-- watched mark: the title stays half-watched in Jellyfin. A row only hides
-- the card until there is something newer (it is played again, or a later
-- episode of its show is watched), so it never needs clearing.
CREATE TABLE IF NOT EXISTS continue_removed (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,
  removed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
) STRICT;

-- Every time someone finished something (v63; watch-log.ts). Jellyfin keeps
-- only the last time each viewer played an item; this keeps each finish, so
-- rewatches count, and it is what friends' activity on Home and later
-- recommendations read. Filled from Jellyfin every few minutes; the UNIQUE
-- key makes that repeatable.
CREATE TABLE IF NOT EXISTS watch_log (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,     -- Jellyfin item id
  imdb_id    TEXT,
  path       TEXT,
  title      TEXT,
  watched_at INTEGER NOT NULL,  -- Jellyfin's LastPlayedDate for that finish
  UNIQUE (user_id, item_id, watched_at)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_watch_log_time ON watch_log(watched_at);
CREATE INDEX IF NOT EXISTS idx_watch_log_user ON watch_log(user_id, watched_at);

-- Friends (v63; friends.ts). Unused while EVERYONE_IS_FRIENDS is on (the
-- default: a small site where everyone knows everyone). One row per
-- direction; two people are friends when both rows exist.
CREATE TABLE IF NOT EXISTS friendships (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
) STRICT;

-- "Ask to watch together" (v64; watch-together.ts): someone saw a friend
-- watching something and asked to make it a party. The friend answers from
-- their bell; starting one creates an ordinary party room (room_id).
CREATE TABLE IF NOT EXISTS watch_together (
  id           TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id      TEXT NOT NULL,
  film_title   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  answered_at  INTEGER,
  room_id      TEXT            -- set when they started a party
) STRICT;

CREATE INDEX IF NOT EXISTS idx_watch_together_pair ON watch_together(from_user_id, to_user_id, item_id, created_at);

-- Announced by the curator from an IMDb id before the title is in the
-- library (v65; coming-soon.ts): Home's and /coming-soon's "Coming soon",
-- alongside whatever is scheduled (library_rollout_*). Title, year, poster
-- and summary come from TMDB once, at announcement. An announcement drops
-- off by itself once the title is in the library and visible; removed_at is
-- the curator taking it down.
CREATE TABLE IF NOT EXISTS coming_soon (
  id          TEXT PRIMARY KEY,
  imdb_id     TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL,     -- "film" | "show"
  title       TEXT NOT NULL,
  year        INTEGER,
  overview    TEXT,
  poster_path TEXT,              -- TMDB's, served through /api/tmdb-image
  note        TEXT,              -- the curator's own words, optional
  expected_at INTEGER,           -- when it is expected, optional
  created_at  INTEGER NOT NULL,
  removed_at  INTEGER
) STRICT;

-- "Sync automatically" (v66): the curator asks for one subtitle file to be
-- lined up with its video; the worker runs alass on it when nobody is
-- watching, keeps the file's first version as "<name>.orig" (as a save on
-- the sync screen does) and writes how far the lines moved. One row per
-- subtitle file; asking again replaces it.
CREATE TABLE IF NOT EXISTS subtitle_autosync (
  path          TEXT PRIMARY KEY,  -- the .srt file
  item_id       TEXT NOT NULL,
  video_path    TEXT NOT NULL,
  status        TEXT NOT NULL,     -- requested | running | done | failed
  detail        TEXT,
  requested_at  INTEGER NOT NULL,
  started_at    INTEGER,
  finished_at   INTEGER
) STRICT;
`;
