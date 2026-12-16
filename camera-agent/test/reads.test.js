"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { plateKey, isPartialOf, settle } = require("../lib/reads");

const T0 = Date.UTC(2026, 11, 15, 18, 0, 0);
const at = (seconds) => T0 + seconds * 1000;
const read = (plate, capturedSec, receivedSec = capturedSec) => ({
  id: `${capturedSec}-${plate}`,
  plate,
  key: plateKey(plate),
  capturedAt: at(capturedSec),
  receivedAt: at(receivedSec),
});
const run = (pending, nowSec, history = []) =>
  settle({ pending, history, now: at(nowSec), settleMs: 3000, duplicateWindowMs: 120000 });
const plates = (reads) => reads.map((r) => r.plate);

// Feeds reads one by one, as the polling would, and returns what was sent.
function simulate(reads) {
  let pending = [];
  let history = [];
  const sent = [];
  for (let now = 0; now <= 400; now++) {
    pending.push(...reads.filter((r) => r.receivedAt === at(now)));
    const result = run(pending, now, history);
    ({ pending, history } = result);
    sent.push(...plates(result.send));
  }
  assert.equal(pending.length, 0);
  return sent;
}

test("partial reads: characters missing at either end or in the middle", () => {
  for (const short of ["B384", "VBP", "P384", "VP34"]) assert.ok(isPartialOf(short, "VBP384"), short);
  for (const other of ["VBP384", "VBP385", "384B", "VVBP", "VBP3844"]) {
    assert.ok(!isPartialOf(other, "VBP384"), other);
  }
});

test("a read is held for the settle window", () => {
  const result = run([read("VBP384", 0)], 2);
  assert.deepEqual(result.send, []);
  assert.equal(result.pending.length, 1);
  assert.deepEqual(plates(run(result.pending, 3).send), ["VBP384"]);
});

test("a truncated read is dropped in favour of the full one, in any order", () => {
  assert.deepEqual(simulate([read("B384", 0), read("VBP384", 0)]), ["VBP384"]);
  assert.deepEqual(simulate([read("B384", 0), read("VBP384", 2)]), ["VBP384"]);
  assert.deepEqual(simulate([read("VBP384", 0), read("B384", 3)]), ["VBP384"]);
});

test("equal reads within the window send one", () => {
  assert.deepEqual(simulate([read("VBP384", 0), read("VBP384", 1)]), ["VBP384"]);
  assert.deepEqual(simulate([read("VBP-384", 0), read("VBP384", 1)]), ["VBP-384"]);
});

test("a lone short read is sent", () => {
  assert.deepEqual(simulate([read("B384", 0)]), ["B384"]);
  assert.deepEqual(simulate([read("VBP384", 0), read("B384", 10)]), ["VBP384", "B384"]);
});

test("different cars close together are all sent, in capture order", () => {
  assert.deepEqual(simulate([read("ABC123", 1), read("XYZ789", 0, 1)]), ["XYZ789", "ABC123"]);
});

test("repeats at 37 s and 75 s are suppressed; after the window it is sent", () => {
  assert.deepEqual(
    simulate([read("VBP384", 0), read("VBP384", 37), read("VBP384", 75), read("VBP384", 121)]),
    ["VBP384", "VBP384"]
  );
});

test("a truncated read next to a suppressed repeat is dropped too", () => {
  assert.deepEqual(
    simulate([read("VBP384", 0), read("VBP384", 37), read("B384", 39)]),
    ["VBP384"]
  );
});

test("a PC clock set back does not hold a read", () => {
  assert.deepEqual(plates(run([read("VBP384", 0, 3600)], 0).send), ["VBP384"]);
});

test("history is pruned, but not while an older read is still waiting", () => {
  const old = { key: "AAA111", capturedAt: at(0), sent: true };
  assert.equal(run([], 1000, [old]).history.length, 0);
  assert.equal(run([read("BBB222", 5, 1000)], 1000, [old]).history.length, 1);
});
