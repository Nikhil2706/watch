/**
 * Dragging rows of a long list into order, by mouse or finger.
 *
 * Not the browser's own drag-and-drop: that does not scroll a list as you
 * near its edge, does nothing on a phone, and only drops onto a row. Here a
 * line shows where the rows will land, the list scrolls by itself (faster
 * nearer the edge), and letting go anywhere drops them at the line.
 * Escape puts everything back.
 */
export interface PointerSortOptions {
  /** The rows, each with its id in `data-sort-id`. */
  row: string;
  /** What is held to drag. A mouse can hold the row anywhere when `wholeRow`. */
  grip: string;
  wholeRow?: boolean;
  /** Everything that moves when this row is dragged: itself, or all that are ticked. */
  group: (id: string) => string[];
  label: (ids: string[]) => string;
  /** `before` is the id they land in front of; null is the end. */
  onDrop: (ids: string[], before: string | null) => void;
}

const EDGE = 70;
const CONTROLS = "input, textarea, select, button, a, label";

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  }
  return document.documentElement;
}

export function attachPointerSort(list: HTMLElement, options: () => PointerSortOptions): () => void {
  let stop: (() => void) | null = null;

  function down(e: PointerEvent) {
    const o = options();
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>(o.row);
    if (!row || e.button !== 0 || stop) return;
    const onGrip = Boolean(target.closest(o.grip));
    if (!onGrip && !(o.wholeRow && e.pointerType === "mouse" && !target.closest(CONTROLS))) return;
    e.preventDefault();

    const ids = o.group(row.dataset.sortId!);
    const moving = new Set(ids);
    const scroller = scrollerOf(list);
    const page = scroller === document.documentElement;
    const startY = e.clientY;
    let x = e.clientX;
    let y = e.clientY;
    let before: string | null = null;
    let started = false;
    let frame = 0;
    let last = 0;
    const line = document.createElement("div");
    const tag = document.createElement("div");
    line.className = "adm-sort-line";
    tag.className = "adm-sort-tag";
    tag.textContent = o.label(ids);

    const rows = () => [...list.querySelectorAll<HTMLElement>(o.row)];

    function place() {
      const all = rows();
      const still = all.filter((r) => !moving.has(r.dataset.sortId!));
      const next = still.find((r) => {
        const b = r.getBoundingClientRect();
        return y < b.top + b.height / 2;
      });
      before = next?.dataset.sortId ?? null;
      const edge = next ? next.getBoundingClientRect().top : (still.at(-1) ?? all.at(-1)!).getBoundingClientRect().bottom;
      const box = page ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
      const side = list.getBoundingClientRect();
      line.style.top = `${Math.min(Math.max(edge, box.top), box.bottom) - 1}px`;
      line.style.left = `${side.left}px`;
      line.style.width = `${side.width}px`;
      tag.style.transform = `translate(${x + 14}px, ${y + 10}px)`;
    }

    function tick() {
      const box = page ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
      const top = Math.max(box.top, 0) + EDGE - y;
      const bottom = y - (Math.min(box.bottom, innerHeight) - EDGE);
      const by = top > 0 ? -top : bottom > 0 ? bottom : 0;
      // By the clock, not by the frame: the same speed on any screen.
      const now = performance.now();
      const seconds = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (by) scroller.scrollTop += Math.sign(by) * Math.min(150 + Math.abs(by) * 18, 1800) * seconds;
      place();
      frame = requestAnimationFrame(tick);
    }

    function move(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      x = ev.clientX;
      y = ev.clientY;
      if (started || Math.abs(y - startY) < 5) return;
      started = true;
      for (const r of rows()) if (moving.has(r.dataset.sortId!)) r.classList.add("adm-sort-moving");
      document.body.append(line, tag);
      document.body.classList.add("adm-sorting");
      last = performance.now();
      tick();
    }

    function end(drop: boolean) {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("keydown", key, true);
      line.remove();
      tag.remove();
      document.body.classList.remove("adm-sorting");
      for (const r of rows()) r.classList.remove("adm-sort-moving");
      stop = null;
      if (drop && started) {
        place();
        o.onDrop(ids, before);
      }
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      x = ev.clientX;
      y = ev.clientY;
      end(true);
    };
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      end(false);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("keydown", key, true);
    stop = cancel;
  }

  list.addEventListener("pointerdown", down);
  return () => {
    stop?.();
    list.removeEventListener("pointerdown", down);
  };
}
