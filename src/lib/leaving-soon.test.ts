import assert from "node:assert/strict";
import { test } from "node:test";

import { daysLeft, filesGoingWith, isRemovablePath, isVideoFile, leavingAt, leavingLabel, parseLeavingDays, freedByEach, goesAt, projectSpace } from "./leaving-soon.ts";

const DAY = 24 * 60 * 60 * 1000;

test("a mark covers the folder and everything under it, and nothing beside it", () => {
  const marks = [{ path: "/media/Horror/Wolf Creek", deleteAt: 5000 }];
  assert.equal(leavingAt("/media/Horror/Wolf Creek/Wolf Creek (2005)/film.mp4", marks), 5000);
  assert.equal(leavingAt("/media/Horror/Wolf Creek", marks), 5000);
  assert.equal(leavingAt("/media/Horror/Wolf Creek 2/film.mp4", marks), null);
  assert.equal(leavingAt("/media/Horror/Creep (2014)/film.mp4", marks), null);
});

test("inside two marked folders, the earlier date is the one that counts", () => {
  const marks = [
    { path: "/media/Horror", deleteAt: 9000 },
    { path: "/media/Horror/Wolf Creek", deleteAt: 4000 },
  ];
  assert.equal(leavingAt("/media/Horror/Wolf Creek/x.mp4", marks), 4000);
  assert.equal(leavingAt("/media/Horror/Creep/x.mp4", marks), 9000);
});

test("days are counted up, never below nothing", () => {
  const now = 1_000_000_000_000;
  assert.equal(daysLeft(now + 30 * DAY, now), 30);
  assert.equal(daysLeft(now + 29 * DAY + 1, now), 30);
  assert.equal(daysLeft(now + 60_000, now), 1);
  assert.equal(daysLeft(now - DAY, now), 0);
  assert.equal(leavingLabel(30), "30 days left");
  assert.equal(leavingLabel(1), "1 day left");
  assert.equal(leavingLabel(0), "Leaves today");
});

test("only a folder inside the library can be marked", () => {
  assert.equal(isRemovablePath("/media/Horror", "/media"), true);
  assert.equal(isRemovablePath("/media/American/Steven Spielberg", "/media/"), true);
  assert.equal(isRemovablePath("/media", "/media"), false);
  assert.equal(isRemovablePath("/media/", "/media"), false);
  assert.equal(isRemovablePath("/media/Horror/../..", "/media"), false);
  assert.equal(isRemovablePath("/media/./Horror", "/media"), false);
  assert.equal(isRemovablePath("/mediaother/Horror", "/media"), false);
  assert.equal(isRemovablePath("/etc", "/media"), false);
  assert.equal(isRemovablePath("/media/Horror", ""), false);
});

test("a film in a shared folder can be marked on its own", () => {
  const marks = [{ path: "/media/Harun Farocki/Peter Lorre.avi", deleteAt: 5000 }];
  assert.equal(isRemovablePath("/media/Harun Farocki/Peter Lorre.avi", "/media"), true);
  assert.equal(leavingAt("/media/Harun Farocki/Peter Lorre.avi", marks), 5000);
  assert.equal(leavingAt("/media/Harun Farocki/An Image.mkv", marks), null);
  assert.equal(leavingAt("/media/Harun Farocki", marks), null);
});

test("a video file is known by its name; macOS companions are not videos", () => {
  assert.equal(isVideoFile("Film.MKV"), true);
  assert.equal(isVideoFile("._Film.mkv"), false);
  assert.equal(isVideoFile("Film.srt"), false);
});

test("a film takes its own subtitles with it and nothing of its neighbours'", () => {
  const names = [
    "Film.mkv", "._Film.mkv", "Film.eng.srt", "._Film.eng.srt", "Film.srt", "Film.nfo",
    "Film.2.mkv", "Film.2.eng.srt", "._Film.2.mkv", "Film Two.mkv", "Film Two.srt", "Film.txt", "poster.jpg",
  ];
  assert.deepEqual(filesGoingWith("Film.mkv", names).sort(), ["._Film.eng.srt", "._Film.mkv", "Film.eng.srt", "Film.nfo", "Film.srt"]);
  assert.deepEqual(filesGoingWith("Film.2.mkv", names).sort(), ["._Film.2.mkv", "Film.2.eng.srt"]);
});

test("a second English track goes too, when no other film has that name", () => {
  assert.deepEqual(filesGoingWith("Film.mkv", ["Film.mkv", "Film.2.eng.srt"]), ["Film.2.eng.srt"]);
});

test("two files of one name share their subtitles, so those stay", () => {
  assert.deepEqual(filesGoingWith("Film.avi", ["Film.avi", "Film.mkv", "Film.srt"]), []);
});

test("a custom number of days is a whole number from 1 to ten years", () => {
  assert.equal(parseLeavingDays(1), 1);
  assert.equal(parseLeavingDays(90), 90);
  for (const bad of [0, -5, 1.5, 3651, NaN, Infinity, "90", "", null, undefined]) assert.equal(parseLeavingDays(bad), null);
});

test("space comes back on the run after the one that finds it due", () => {
  const H = 3_600_000;
  const daily = (after: number) => (Math.floor(after / (24 * H)) + 1) * 24 * H;
  assert.equal(goesAt({ deleteAt: 30 * H, dueSeenAt: null }, 0, daily), 72 * H);
  // Seen at the last run: the next one deletes it.
  assert.equal(goesAt({ deleteAt: 30 * H, dueSeenAt: 48 * H }, 50 * H, daily), 72 * H);
  // Run by hand late in the day: the next run is too soon after, so the one after that.
  assert.equal(goesAt({ deleteAt: 30 * H, dueSeenAt: 60 * H }, 61 * H, daily), 96 * H);
  // Long overdue and never seen (the job was paused).
  assert.equal(goesAt({ deleteAt: 1, dueSeenAt: null }, 50 * H, daily), 96 * H);
});

test("a file marked inside a marked folder is counted once", () => {
  const A = (at: number) => ({ path: "/m/A", at, bytes: 100 });
  const B = (at: number) => ({ path: "/m/A/B", at, bytes: 30 });
  const C = (at: number) => ({ path: "/m/A/B/c.mkv", at, bytes: 10 });
  assert.deepEqual(freedByEach([A(5), B(3), C(1)]), [70, 20, 10]);
  assert.deepEqual(freedByEach([A(1), B(3), C(5)]), [100, 0, 0]);
  assert.deepEqual(freedByEach([A(3), B(5), C(1)]), [90, 0, 10]);
  assert.deepEqual(freedByEach([C(1), B(1), A(1)]), [0, 0, 100]);
  assert.deepEqual(freedByEach([A(1), { path: "/m/AB", at: 1, bytes: 7 }]), [100, 7]);
});

test("free space adds up run by run", () => {
  assert.deepEqual(projectSpace(50, [{ at: 9, freedBytes: 5 }, { at: 2, freedBytes: 1 }, { at: 9, freedBytes: 4 }]), [
    { at: 2, items: 1, freedBytes: 1, freeAfter: 51 },
    { at: 9, items: 2, freedBytes: 9, freeAfter: 60 },
  ]);
  assert.deepEqual(projectSpace(50, []), []);
});
