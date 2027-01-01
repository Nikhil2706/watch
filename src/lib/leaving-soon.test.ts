import assert from "node:assert/strict";
import { test } from "node:test";

import { daysLeft, filesGoingWith, isRemovablePath, isVideoFile, leavingAt, leavingLabel, parseLeavingDays } from "./leaving-soon.ts";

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
