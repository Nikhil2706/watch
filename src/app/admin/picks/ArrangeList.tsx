"use client";

import { useCallback, useRef, useState } from "react";

import { placedAt, placedBefore, shortDate, type PickItem } from "@/lib/admin/picks-view";
import { attachPointerSort, type PointerSortOptions } from "@/lib/admin/pointer-sort";

import { Thumb } from "../library/Thumb";

/** Put the returned ref on the list. */
export function usePointerSort(options: PointerSortOptions) {
  const latest = useRef(options);
  latest.current = options;
  const detach = useRef<(() => void) | null>(null);
  return useCallback((list: HTMLElement | null) => {
    detach.current?.();
    detach.current = list ? attachPointerSort(list, () => latest.current) : null;
  }, []);
}

/** A title's number in its list, to type over: Enter, or leaving the box, moves it there. */
export function PlaceBox({ n, name, onMove }: { n: number; name: string; onMove: (to: number) => void }) {
  return (
    <input
      key={n}
      className="adm-pk-place"
      inputMode="numeric"
      maxLength={4}
      defaultValue={n}
      aria-label={`Place of ${name}`}
      title="Type a number and press Enter to move it there"
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const to = Number(e.currentTarget.value);
        if (/^\d+$/.test(e.currentTarget.value.trim()) && to >= 1 && to !== n) onMove(to);
        else e.currentTarget.value = String(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** When a title of Leaving soon leaves, and the way back for one moved by hand. */
export function LeavingNote({ item, onRelease }: { item: PickItem; onRelease: () => void }) {
  if (item.leavesAt === undefined) return null;
  return (
    <span className="adm-pk-leaves">
      {item.leavesAt ? `leaves ${shortDate(item.leavesAt)}` : ""}
      {item.placed ? (
        <button type="button" className="secondary adm-sf-x" title="You put this here. Press to let it go back to its place by leaving date." onClick={onRelease}>
          placed by you ✕
        </button>
      ) : null}
    </span>
  );
}

/**
 * A pick's titles as short rows, for putting them in order: tick several and
 * move them together, type a number, or drag.
 */
export function ArrangeList({
  items,
  onOrder,
  onRelease,
}: {
  items: PickItem[];
  onOrder: (ids: string[], moved: string[]) => void;
  onRelease: (ids: string[]) => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [to, setTo] = useState("");
  const last = useRef<string | null>(null);
  const ids = items.map((i) => i.id);
  const chosen = ids.filter((id) => ticked.has(id));
  const title = (id: string) => items.find((i) => i.id === id)?.displayTitle ?? "";

  function tick(id: string, on: boolean, range: boolean) {
    const next = new Set(ticked);
    const from = range && last.current ? ids.indexOf(last.current) : -1;
    const at = ids.indexOf(id);
    for (const x of from < 0 ? [id] : ids.slice(Math.min(from, at), Math.max(from, at) + 1)) {
      if (on) next.add(x);
      else next.delete(x);
    }
    last.current = id;
    setTicked(next);
  }

  const list = usePointerSort({
    row: ".adm-pk-arr",
    grip: ".adm-pk-grip",
    wholeRow: true,
    group: (id) => (ticked.has(id) ? chosen : [id]),
    label: (moving) => (moving.length === 1 ? title(moving[0]!) : `${moving.length} titles`),
    onDrop: (moving, before) => onOrder(placedBefore(ids, moving, before), moving),
  });

  const none = !chosen.length;
  const moveTo = () => {
    if (/^\d+$/.test(to.trim()) && Number(to) >= 1) onOrder(placedAt(ids, chosen, Number(to)), chosen);
  };
  return (
    <div>
      <p className="hint adm-pk-arr-help">
        Drag a title, or type its new number. To move several together, tick them (hold Shift to tick everything in between), then drag any one of them or use the buttons.
      </p>
      <div className="adm-pk-arr-bar">
        <b>{none ? "None ticked" : `${chosen.length} ticked`}</b>
        <button type="button" className="secondary" disabled={none} onClick={() => onOrder(placedAt(ids, chosen, 1), chosen)}>
          To the top
        </button>
        <button type="button" className="secondary" disabled={none} onClick={() => onOrder(placedBefore(ids, chosen, null), chosen)}>
          To the bottom
        </button>
        <span>
          To number{" "}
          <input
            className="adm-pk-place"
            inputMode="numeric"
            maxLength={4}
            value={to}
            aria-label="Number to move the ticked titles to"
            onChange={(e) => setTo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !none) moveTo();
            }}
          />{" "}
          <button type="button" className="secondary" disabled={none || !to.trim()} onClick={moveTo}>
            Move
          </button>
        </span>
        <button type="button" className="secondary" disabled={none} onClick={() => setTicked(new Set())}>
          Untick all
        </button>
      </div>
      <div className="adm-pk-arr-list" ref={list}>
        {items.map((it, i) => (
          <div key={it.id} className={`adm-pk-arr${ticked.has(it.id) ? " on" : ""}`} data-sort-id={it.id}>
            <span className="adm-pk-grip" aria-hidden="true">
              ⠿
            </span>
            <input
              type="checkbox"
              checked={ticked.has(it.id)}
              aria-label={`Tick ${it.displayTitle}`}
              onChange={(e) => tick(it.id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
            />
            <PlaceBox n={i + 1} name={it.displayTitle} onMove={(n) => onOrder(placedAt(ids, [it.id], n), [it.id])} />
            <Thumb url={it.posterUrl} className="adm-thumb" />
            <span className="adm-grow adm-pk-arr-title">
              {it.displayTitle} {it.displayYear ? <span className="hint">{it.displayYear}</span> : null}
            </span>
            <LeavingNote item={it} onRelease={() => onRelease([it.id])} />
          </div>
        ))}
      </div>
    </div>
  );
}
