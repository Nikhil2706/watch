"use client";

import { useState } from "react";

import { adminApi } from "@/lib/admin/client-api";
import { daysUntil, formatGB } from "@/lib/admin/library-rows";

import { useToasts } from "../Toasts";

/**
 * "Marked to delete": every folder and film marked to be deleted, in one
 * list, soonest first. Marking is done where the files are (FoldersPanel);
 * this is for managing it afterwards, without opening folder after folder:
 * change the days, or keep something, one at a time or for all that are ticked.
 */

export interface Removal {
  /** The part under the library: "Horror/Wolf Creek", or a film's file. */
  folder: string;
  file?: boolean;
  titles: number;
  deleteAt: number;
  /** All it takes up on the drive, and what its own deletion gives back. Null when the drive could not be read. */
  bytes?: number | null;
  freesBytes?: number | null;
  /** No longer on the drive: deleted or moved by hand. */
  gone?: boolean;
  /** The run that deletes it, a day or two after deleteAt. */
  goesAt?: number | null;
}

export interface RemovalsOverview {
  removals: Removal[];
  drive?: { freeBytes: number; totalBytes: number } | null;
  projection?: Array<{ at: number; items: number; freedBytes: number; freeAfter: number }>;
  paused?: boolean;
}

const DAYS_WRONG = "Days must be a whole number from 1 to 3650.";

/** What was typed as days, or null when it is not a number of days. */
function readDays(typed: string): number | null {
  const days = Number(typed.trim());
  return /^\d+$/.test(typed.trim()) && days >= 1 && days <= 3650 ? days : null;
}

/** The days left, to type over: Enter, or leaving the box, saves it. */
export function DaysBox({ name, deleteAt, onChange }: { name: string; deleteAt: number; onChange: (days: number) => void }) {
  const { show } = useToasts();
  const left = String(daysUntil(deleteAt, Date.now()));
  return (
    <input
      // A new date is a new box, showing it.
      key={deleteAt}
      className="adm-fp-days"
      inputMode="numeric"
      maxLength={4}
      aria-label={`Days until ${name} is deleted`}
      title="Type another number of days and press Enter"
      defaultValue={left}
      onBlur={(e) => {
        if (e.currentTarget.value.trim() === left) return;
        const days = readDays(e.currentTarget.value);
        if (days !== null) return onChange(days);
        e.currentTarget.value = left;
        show("err", DAYS_WRONG);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const dateOf = (at: number) =>
  new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });

/** The drive now, and its free space after each night that deletes something. */
function DriveSpace({ drive, projection = [], paused }: Omit<RemovalsOverview, "removals">) {
  if (!drive) return <p className="adm-ds-note">The drive could not be read, so its space is not known.</p>;
  const { freeBytes, totalBytes } = drive;
  const end = projection.at(-1)?.freeAfter ?? freeBytes;
  const going = end - freeBytes;
  const pct = (n: number) => `${(100 * n) / totalBytes}%`;
  return (
    <div className="adm-ds">
      <div className="adm-ds-figures">
        <span>
          <b>{formatGB(freeBytes)}</b> free now, of {formatGB(totalBytes)}
        </span>
        {projection.length ? (
          <span>
            <b>{formatGB(end)}</b> free by {dateOf(projection.at(-1)!.at)}
          </span>
        ) : null}
      </div>
      <div
        className="adm-ds-bar"
        role="img"
        aria-label={`${formatGB(totalBytes - end)} staying, ${formatGB(going)} marked to delete, ${formatGB(freeBytes)} free`}
      >
        <span className="staying" style={{ width: pct(totalBytes - end) }} title={`Staying: ${formatGB(totalBytes - end)}`} />
        {going > 0 ? <span className="going" style={{ width: pct(going) }} title={`Marked to delete: ${formatGB(going)}`} /> : null}
      </div>
      <div className="adm-ds-key">
        <span className="staying">Staying {formatGB(totalBytes - end)}</span>
        {going > 0 ? <span className="going">Marked to delete {formatGB(going)}</span> : null}
        <span className="free">Free {formatGB(freeBytes)}</span>
      </div>
      {paused ? <p className="adm-ds-note">The job that deletes is switched off (Worker tab), so nothing marked will go until it is on.</p> : null}
      {projection.length ? (
        <>
          <div className="adm-ds-dates">
            <table>
              <thead>
                <tr>
                  <th>Space back on</th>
                  <th>Deleted</th>
                  <th>Frees</th>
                  <th>Free then</th>
                </tr>
              </thead>
              <tbody>
                {projection.map((s) => (
                  <tr key={s.at}>
                    <td>{dateOf(s.at)}</td>
                    <td>{plural(s.items, "item")}</td>
                    <td>+{formatGB(s.freedBytes)}</td>
                    <td>{formatGB(s.freeAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="adm-ds-note">
            Files go a day or two after their days run out: one night finds them due, the next deletes them, and a night is put off
            while someone is watching. Anything you add to the drive meanwhile comes off these figures.
          </p>
        </>
      ) : null}
    </div>
  );
}

export function LeavingPanel({
  open,
  onClose,
  overview,
  reload,
}: {
  open: boolean;
  onClose: () => void;
  overview: RemovalsOverview;
  reload: () => Promise<void>;
}) {
  const { show, offerUndo } = useToasts();
  const { removals } = overview;
  const [biggest, setBiggest] = useState(false);
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [days, setDays] = useState("30");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const q = search.trim().toLowerCase();
  const shown = removals.filter((r) => r.folder.toLowerCase().includes(q));
  if (biggest) shown.sort((a, b) => (b.freesBytes ?? 0) - (a.freesBytes ?? 0));
  // Only what is on screen: a tick hidden by the search must not be acted on.
  const chosen = shown.filter((r) => ticked[r.folder]);

  /** Gives each that many days from now, or with null keeps it. */
  async function send(list: Removal[], to: (r: Removal) => number | null) {
    try {
      for (const r of list) {
        const d = to(r);
        await adminApi("/api/admin/library/removals", {
          method: "POST",
          body: d === null ? { action: "unmark", folder: r.folder } : { action: "mark", folder: r.folder, days: d },
        });
      }
    } finally {
      await reload();
    }
  }

  async function apply(list: Removal[], to: number | null) {
    setBusy(true);
    try {
      await send(list, () => to);
      setTicked({});
      const what = list.length === 1 ? `“${nameOf(list[0]!.folder)}”` : plural(list.length, "item");
      const is = list.length === 1 ? "is" : "are";
      if (to !== null) show("ok", `${what} will be deleted in ${plural(to, "day")}.`);
      else
        offerUndo(`${what} ${is} staying.`, "Undo", () =>
          send(list, (r) => Math.max(1, daysUntil(r.deleteAt, Date.now()))),
        );
    } catch (e) {
      show("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-card adm-folders">
      <div className="adm-fp-head">
        <strong>Marked to delete</strong>
        <input type="text" placeholder="Search…" aria-label="Search what is marked" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Order" value={biggest ? "size" : "date"} onChange={(e) => setBiggest(e.target.value === "size")}>
          <option value="date">Soonest first</option>
          <option value="size">Frees most first</option>
        </select>
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <DriveSpace {...overview} />
      {removals.length ? (
        <div className="adm-fp-head">
          <label className="adm-fp-mark">
            <input
              type="checkbox"
              checked={shown.length > 0 && chosen.length === shown.length}
              onChange={(e) => setTicked(e.target.checked ? Object.fromEntries(shown.map((r) => [r.folder, true])) : {})}
            />
            All shown
          </label>
          <span className="adm-fp-mark">
            Delete {chosen.length ? `${plural(chosen.length, "ticked item")} (${formatGB(chosen.reduce((n, r) => n + (r.freesBytes ?? 0), 0))})` : "the ticked"} in
            <input className="adm-fp-days" inputMode="numeric" maxLength={4} aria-label="Days for the ticked items" value={days} onChange={(e) => setDays(e.target.value)} />
            days
            <button
              type="button"
              className="adm-fp-del"
              disabled={!chosen.length || busy}
              onClick={() => {
                const d = readDays(days);
                if (d === null) show("err", DAYS_WRONG);
                else void apply(chosen, d);
              }}
            >
              Set
            </button>
          </span>
          <button type="button" className="secondary adm-fp-del" disabled={!chosen.length || busy} onClick={() => void apply(chosen, null)}>
            Keep the ticked
          </button>
        </div>
      ) : null}
      <div className="adm-fp-tree">
        {shown.map((r) => {
          const above = removals.find((o) => r.folder.startsWith(`${o.folder}/`) && o.deleteAt < r.deleteAt);
          return (
            <div key={r.folder} className="adm-fp-row leaving">
              <input
                type="checkbox"
                aria-label={`Tick ${nameOf(r.folder)}`}
                checked={Boolean(ticked[r.folder])}
                onChange={(e) => setTicked({ ...ticked, [r.folder]: e.target.checked })}
              />
              <span className="adm-fp-name">
                {nameOf(r.folder)}
                <span className="hint adm-fp-where">
                  {[
                    parentOf(r.folder),
                    r.file ? "one film" : `folder, ${plural(r.titles, "title")}`,
                    r.gone ? "not on the drive any more" : r.goesAt && !above ? `space back ${dateOf(r.goesAt)}` : "",
                    above ? `goes sooner, with “${nameOf(above.folder)}”` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="adm-fp-size" title={r.bytes != null && r.freesBytes !== r.bytes ? `${formatGB(r.bytes)} in all; the rest goes with something else marked` : "What deleting it frees"}>
                {r.freesBytes == null ? "—" : formatGB(r.freesBytes)}
              </span>
              <span className="adm-fp-mark">
                Deleted in
                <DaysBox name={nameOf(r.folder)} deleteAt={r.deleteAt} onChange={(d) => void apply([r], d)} />
                days
                <button type="button" className="secondary adm-fp-del" disabled={busy} onClick={() => void apply([r], null)}>
                  Keep
                </button>
              </span>
            </div>
          );
        })}
        {shown.length ? null : (
          <div className="adm-fp-row hint">
            {removals.length ? "Nothing marked matches that." : "Nothing is marked. Mark folders and films from Folders…"}
          </div>
        )}
      </div>
    </div>
  );
}
