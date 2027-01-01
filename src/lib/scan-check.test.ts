import assert from "node:assert/strict";
import { test } from "node:test";

import { CHECK_EVERY_MS, filesToExpect, isExtraFile, STALLED_AFTER_MS, waitForListing } from "./scan-check.ts";

const ROOT = "/media/American/Brad Bird";
const A = `${ROOT}/The Incredibles (2004)/The.Incredibles.2004.mp4`;
const B = `${ROOT}/Ratatouille (2007)/Ratatouille.2007.mp4`;

/** A clock that moves only when slept on, and a listing that depends on the time. */
function standIn(listedAt: (ms: number) => string[]) {
  let now = 0;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
    listedPaths: async () => new Set(listedAt(now)),
  };
}

test("a folder's new films are expected, what is listed already is not", () => {
  assert.deepEqual(filesToExpect([A, B], new Set([A]), ROOT), [B]);
});

test("samples and disc extras are not waited for", () => {
  for (const extra of [
    `${ROOT}/Film (2004)/Extras/Making Of.mkv`,
    `${ROOT}/Film (2004)/Sample/film.mp4`,
    `${ROOT}/Film (2004)/sample.mkv`,
    `${ROOT}/Film (2004)/sample-film.2004.mp4`,
    `${ROOT}/Film (2004)/Film-trailer.mp4`,
  ])
    assert.equal(isExtraFile(extra, ROOT), true, extra);
  for (const film of [A, `${ROOT}/The Trailer Park (2004)/The.Trailer.Park.mp4`, `${ROOT}/Sampler (1999)/Sampler.mp4`])
    assert.equal(isExtraFile(film, ROOT), false, film);
});

test("a folder asked for by an extras-like name still counts", () => {
  assert.equal(isExtraFile("/media/Shorts/Alumbramiento.mp4", "/media/Shorts"), false);
});

test("nothing expected is settled at once", async () => {
  const watch = standIn(() => []);
  assert.deepEqual(await waitForListing([], watch), []);
  assert.equal(watch.now(), 0);
});

test("it stops waiting as soon as everything is listed", async () => {
  const watch = standIn((ms) => (ms >= 30_000 ? [A, B] : []));
  assert.deepEqual(await waitForListing([A, B], watch), []);
  assert.equal(watch.now(), 30_000);
});

test("files that never arrive are reported", async () => {
  const watch = standIn(() => [B]);
  assert.deepEqual(await waitForListing([A, B], watch), [A]);
  assert.equal(watch.now(), CHECK_EVERY_MS + STALLED_AFTER_MS);
});

test("a long scan that keeps finding files is not taken for a stop", async () => {
  const many = Array.from({ length: 10 }, (_, i) => `${ROOT}/e${i}.mkv`);
  const watch = standIn((ms) => many.slice(0, Math.floor(ms / (STALLED_AFTER_MS - 60_000))));
  assert.deepEqual(await waitForListing(many, watch), []);
  assert.ok(watch.now() > STALLED_AFTER_MS * 5);
});

test("a listing that cannot be read counts as no news, not as an arrival", async () => {
  const watch = { ...standIn(() => []), listedPaths: () => Promise.reject(new Error("down")) };
  assert.deepEqual(await waitForListing([A], watch), [A]);
});
