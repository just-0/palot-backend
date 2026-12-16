"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseCameraTime,
  formatCaptureTime,
  wallToPicTime,
  picTimeToWall,
} = require("../lib/time");

const iso = (text) => new Date(parseCameraTime(text).ms).toISOString();

test("both camera notations are parsed with their zone", () => {
  assert.equal(iso("20261215T133523-500"), "2026-12-15T18:35:23.000Z");
  assert.equal(iso("20261215T133523-0500"), "2026-12-15T18:35:23.000Z");
  assert.equal(iso("20261215T133523+1030"), "2026-12-15T03:05:23.000Z");
  assert.equal(iso("2026-12-15T13:36:48-05:00"), "2026-12-15T18:36:48.000Z");
  assert.equal(iso("2026-12-15T13:36:48Z"), "2026-12-15T13:36:48.000Z");
});

test("without a zone the camera is taken to be in Lima", () => {
  assert.equal(iso("20261215T133523"), "2026-12-15T18:35:23.000Z");
});

test("garbage is not a time", () => {
  for (const text of ["", null, undefined, "yesterday", "20261215"]) {
    assert.equal(parseCameraTime(text), null);
  }
});

test("capture time survives a round trip and crosses midnight correctly", () => {
  const { ms, utcOffsetMin } = parseCameraTime("20261215T133523-500");
  assert.equal(formatCaptureTime(ms, utcOffsetMin), "20261215T133523-500");
  assert.equal(formatCaptureTime(ms - 14 * 3600 * 1000, utcOffsetMin), "20261214T233523-500");
  assert.equal(formatCaptureTime(ms, 330), "20261216T000523+530");
});

test("picture times convert both ways", () => {
  const wall = picTimeToWall("202612151335238710");
  assert.equal(wallToPicTime(wall), "202612151335230000");
  assert.equal(picTimeToWall("other"), null);
});
