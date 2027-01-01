import assert from "node:assert/strict";
import { test } from "node:test";

import { arrangeByLeaving, placedByMove, type LeavingEntry } from "./leaving-order.ts";

const H = 3_600_000;
const e = (id: string, day: number | null, placed = false, hour = 12): LeavingEntry => ({
  id,
  placed,
  leavesAt: day === null ? null : day * 24 * H + (hour - 5.5) * H,
});

test("soonest day first, and a day's own order kept", () => {
  assert.deepEqual(arrangeByLeaving([e("c", 3), e("a2", 1, false, 15), e("a1", 1, false, 9), e("x", null), e("b", 2)]), ["a2", "a1", "b", "c", "x"]);
  // The day turns at midnight in India.
  assert.deepEqual(arrangeByLeaving([e("late", 1, false, 24.5), e("early", 1, false, 23.5)]), ["early", "late"]);
});

test("a title placed by hand keeps its place and the rest sort around it", () => {
  assert.deepEqual(arrangeByLeaving([e("c", 3, true), e("b", 2), e("a", 1)]), ["c", "a", "b"]);
  assert.deepEqual(arrangeByLeaving([e("b", 2), e("c", 3, true), e("a", 1)]), ["a", "c", "b"]);
});

test("only a move that sorting would undo is remembered", () => {
  assert.deepEqual([...placedByMove([e("a2", 1), e("a1", 1), e("b", 2)], new Set(["a2"]))], []);
  const after = [e("b", 2), e("a1", 1), e("a2", 1)];
  assert.deepEqual([...placedByMove(after, new Set(["b"]))], ["b"]);
  assert.deepEqual(arrangeByLeaving(after.map((x) => ({ ...x, placed: x.id === "b" }))), ["b", "a1", "a2"]);
  // Put back where it would be anyway: sorted again.
  assert.deepEqual([...placedByMove([e("a1", 1), e("a2", 1), e("b", 2, true)], new Set(["b"]))], []);
});
