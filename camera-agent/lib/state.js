"use strict";
const fs = require("fs");
const path = require("path");

const VERSION = 1;

const emptyState = () => ({
  version: VERSION,
  startedFrom: null, // picTime of the first run: nothing older is ever sent
  cursor: null, // newest picName handled
  seen: [], // last picNames handled
  clock: null, // last measurement of the camera clock
  pending: [], // reads still being held (lib/reads.js)
  history: [], // reads decided recently (lib/reads.js)
  queue: [], // reads PALOT has not answered yet, oldest first
  photos: [], // photos still to upload
});

const isValid = (state) =>
  state?.version === VERSION &&
  ["seen", "pending", "history", "queue", "photos"].every((k) => Array.isArray(state[k]));

// Antivirus and indexers briefly lock new files on Windows.
function retryLocked(action) {
  for (let attempt = 1; ; attempt++) {
    try {
      return action();
    } catch (error) {
      if (attempt === 10 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt);
    }
  }
}

/**
 * One JSON file. A save writes a new file, flushes it to disk and renames it
 * into place, keeping the previous version as .bak, so a power cut at any
 * point leaves one complete version. Going back one version is safe: PALOT
 * recognises a read it already has.
 */
class StateStore {
  constructor(file) {
    this.file = file;
    this.backup = `${file}.bak`;
    this.temp = `${file}.tmp`;
  }

  // Returns { state, damaged }: damaged lists the files that were unreadable.
  load() {
    const damaged = [];
    for (const file of [this.file, this.backup]) {
      let text;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch (error) {
        // Present but unreadable: starting from scratch would lose the queue.
        if (error.code !== "ENOENT") throw error;
        continue;
      }
      try {
        const state = JSON.parse(text);
        if (isValid(state)) return { state, damaged };
      } catch (_) {
        /* reported below */
      }
      damaged.push(file);
      fs.copyFileSync(file, `${file}.damaged`);
    }
    return { state: emptyState(), damaged };
  }

  save(state) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const handle = fs.openSync(this.temp, "w");
    try {
      fs.writeFileSync(handle, JSON.stringify(state));
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    try {
      retryLocked(() => fs.renameSync(this.file, this.backup));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    retryLocked(() => fs.renameSync(this.temp, this.file));
  }
}

module.exports = { StateStore, emptyState };
