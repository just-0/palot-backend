"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { StateStore, emptyState } = require("../lib/state");
const { Logger } = require("../lib/logger");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "palot-agent-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("state: empty at first, then what was saved", (t) => {
  const store = new StateStore(path.join(tempDir(t), "data", "state.json"));
  assert.deepEqual(store.load(), { state: emptyState(), damaged: [] });
  store.save({ ...emptyState(), cursor: "1" });
  store.save({ ...emptyState(), cursor: "2" });
  assert.equal(store.load().state.cursor, "2");
});

test("state: a missing or damaged file falls back to the previous version", (t) => {
  const file = path.join(tempDir(t), "state.json");
  const store = new StateStore(file);
  store.save({ ...emptyState(), cursor: "1" });
  store.save({ ...emptyState(), cursor: "2" });

  fs.writeFileSync(file, '{"version":1,"cur');
  const damaged = store.load();
  assert.equal(damaged.state.cursor, "1");
  assert.deepEqual(damaged.damaged, [file]);
  assert.ok(fs.existsSync(`${file}.damaged`));

  fs.rmSync(file); // power cut between the two renames
  assert.equal(store.load().state.cursor, "1");
});

test("log: secrets are blanked and the size is capped", (t) => {
  const file = path.join(tempDir(t), "agent.log");
  t.mock.method(console, "log", () => {});
  const log = new Logger(file, { secrets: ["s3cret"], maxBytes: 2000 });
  log.error("failed with s3cret\ninside");
  assert.match(fs.readFileSync(file, "utf8"), /failed with \*\*\* \| inside/);
  for (let i = 0; i < 200; i++) log.info("x".repeat(80));
  assert.ok(fs.statSync(file).size <= 2000);
  assert.ok(fs.statSync(`${file}.1`).size <= 2000);
  assert.equal(fs.readdirSync(path.dirname(file)).length, 2);
});
