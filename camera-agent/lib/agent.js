"use strict";
const { CameraError } = require("./camera");
const { describeError } = require("./http");
const { Problem } = require("./logger");
const { plateKey, settle } = require("./reads");
const { parseCameraTime, formatCaptureTime, wallToPicTime, picTimeToWall } = require("./time");

const SEEN_LIMIT = 500;
// How far before the newest known read the camera is asked again. Covers reads
// published out of order, and an AfterTime that is or is not inclusive.
const OVERLAP_MS = 10 * 1000;
const CAMERA_HISTORY = 20; // the camera lists at most its 20 latest reads
const CLOCK_NOISE_MS = 2000; // network delay plus one-second resolution
const CAMERA_MAX_WAIT_MS = 15 * 1000; // short: the camera forgets old reads
const CAMERA_LOGIN_WAIT_MS = 5 * 60 * 1000; // repeated bad logins lock the account
const PALOT_MAX_WAIT_MS = 60 * 1000;
const PHOTO_LIFE_MS = 24 * 60 * 60 * 1000;
const PHOTO_CAMERA_TRIES = 5;
const PC_CLOCK_TOLERANCE_MS = 60 * 1000;

const isBadLogin = (error) =>
  error instanceof CameraError && [401, 403].includes(error.status);
const backoff = (failures, maxMs) => Math.min(1000 * 2 ** (failures - 1), maxMs);

/**
 * Three independent loops over one persisted state:
 *   camera  polls the camera, holds and merges reads, fills the queue
 *   sender  delivers the queue to PALOT, strictly in order
 *   photos  uploads the photo of each accepted read
 * They are separate so that PALOT being down never stops the polling: the
 * camera remembers only its latest reads.
 */
class Agent {
  constructor({ config, camera, palot, store, log }) {
    Object.assign(this, { config, camera, palot, store, log });
    const { state, damaged } = store.load();
    this.state = state;
    for (const file of damaged) log.error(`Unreadable state file, copy kept: ${file}.damaged`);

    this.cameraProblem = new Problem(log, "Camera");
    this.clockProblem = new Problem(log, "Camera clock");
    this.palotProblem = new Problem(log, "PALOT");
    this.pcClockProblem = new Problem(log, "PC clock");
    this.diskProblem = new Problem(log, "State file");
    this.cameraFailures = 0;
    this.palotFailures = 0;
    this.clockCheckedAt = -Infinity;
    this.photoRetries = new Map(); // autoId -> { failures, notBefore }
    this.unsaved = false;
  }

  run() {
    const { cursor, queue, pending } = this.state;
    this.log.info(
      cursor
        ? `Resuming after read ${cursor}; ${queue.length + pending.length} read(s) waiting`
        : "First run: only cars from now on are sent"
    );
    this.loop(() => this.cameraStep());
    this.loop(() => this.senderStep());
    this.loop(() => this.photoStep());
  }

  // Each step returns how long to wait before the next one.
  async loop(step) {
    for (;;) {
      let wait = 5000;
      try {
        wait = await step();
      } catch (error) {
        this.log.error(`Unexpected error: ${error?.stack || error}`);
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  save() {
    this.unsaved = true;
    try {
      this.store.save(this.state);
      this.unsaved = false;
      this.diskProblem.clear();
    } catch (error) {
      this.diskProblem.report(`cannot be written: ${describeError(error)}`);
    }
  }

  // ---- camera ----

  async cameraStep() {
    if (this.unsaved) this.save();
    let wait = this.config.pollIntervalMs;
    try {
      await this.poll();
      this.cameraFailures = 0;
      this.cameraProblem.clear();
    } catch (error) {
      this.cameraFailures += 1;
      this.cameraProblem.report(describeError(error));
      wait = isBadLogin(error)
        ? CAMERA_LOGIN_WAIT_MS
        : Math.max(wait, backoff(this.cameraFailures, CAMERA_MAX_WAIT_MS));
    }
    // Also after a failed poll: reads already held must still go out. With a
    // long wait ahead, come back for them first.
    this.settleReads();
    return this.state.pending.length > 0 ? Math.min(wait, this.config.settleMs || 1) : wait;
  }

  async poll() {
    // The step may come back early for held reads; do not log in again for that.
    if (this.loginBlockedUntil > Date.now()) throw this.loginError;
    try {
      if (!this.state.cursor) await this.startFromNow();
      else if (Date.now() - this.clockCheckedAt >= this.config.clockCheckMs) {
        await this.checkClock();
      }
      await this.fetchReads();
    } catch (error) {
      if (isBadLogin(error)) {
        this.loginError = error;
        this.loginBlockedUntil = Date.now() + CAMERA_LOGIN_WAIT_MS;
      }
      throw error;
    }
  }

  async startFromNow() {
    const clock = await this.camera.measureClock();
    const wall = clock.measuredAt + clock.wallOffsetMs;
    const from = wallToPicTime(wall);
    // Remember what the camera already lists, so those cars stay ignored even
    // if its clock is set back later and their names look new again.
    const listed = await this.camera.platesAfter(wallToPicTime(wall - 3600 * 1000));
    this.state.seen = listed.map((item) => item.picName).filter((name) => name && name <= from);
    this.state.startedFrom = from;
    this.state.cursor = from;
    this.applyClock(clock);
    this.save();
    this.log.info(`Starting from camera time ${from.slice(0, 14)}`);
  }

  // Failing here is not failing to read cars: the last measurement still holds.
  async checkClock() {
    try {
      this.applyClock(await this.camera.measureClock());
      this.save();
      this.clockProblem.clear();
    } catch (error) {
      this.clockProblem.report(describeError(error));
    }
  }

  applyClock(clock) {
    const previous = this.state.clock;
    this.clockCheckedAt = Date.now();

    const drift = previous ? clock.offsetMs - previous.offsetMs : Infinity;
    if (Math.abs(drift) <= CLOCK_NOISE_MS) {
      // Keep the old value, so that two reads of one car are not pulled apart
      // by measuring noise.
      this.state.clock = { ...clock, offsetMs: previous.offsetMs };
    } else {
      this.state.clock = clock;
      this.log.info(
        `Camera clock is ${Math.abs(Math.round(clock.offsetMs / 1000))} s ` +
          `${clock.offsetMs < 0 ? "behind" : "ahead of"} this PC; capture times are corrected`
      );
    }

    // Camera clock set back: new reads are named before the cursor and would
    // never be listed. Go back to where the new clock stood at the last check.
    if (previous && clock.wallOffsetMs < previous.wallOffsetMs - CLOCK_NOISE_MS) {
      const restart = wallToPicTime(previous.measuredAt + clock.wallOffsetMs);
      if (restart < this.state.cursor) {
        this.state.cursor = restart;
        if (restart < this.state.startedFrom) this.state.startedFrom = restart;
        this.log.warn(`Camera clock was set back; reading again from ${restart.slice(0, 14)}`);
      }
    }
  }

  async fetchReads() {
    const { state } = this;
    const overlap = wallToPicTime(picTimeToWall(state.cursor) - OVERLAP_MS);
    const from = overlap > state.startedFrom ? overlap : state.startedFrom;
    const listed = await this.camera.platesAfter(from);

    const seen = new Set(state.seen);
    const fresh = [];
    for (const item of listed) {
      const id = item.picName || `${item.captureTime}/${item.plateNumber}`;
      if (seen.has(id) || (item.picName && item.picName <= state.startedFrom)) continue;
      seen.add(id);
      fresh.push({ ...item, id });
    }
    if (fresh.length === 0) return;

    if (listed.length >= CAMERA_HISTORY && fresh.length === listed.length && state.seen.length > 0) {
      this.log.warn(
        `The camera listed ${listed.length} reads and all are new: older ones may have been missed`
      );
    }

    // A car was just read: correct its time with a measurement of right now.
    await this.checkClock();
    fresh.sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const item of fresh) this.hold(item);
    this.save();
  }

  hold(item) {
    const { state } = this;
    const now = Date.now();
    state.seen.push(item.id);
    if (state.seen.length > SEEN_LIMIT) state.seen.splice(0, state.seen.length - SEEN_LIMIT);
    if (picTimeToWall(item.picName) !== null && item.picName > state.cursor) {
      state.cursor = item.picName;
    }

    const key = plateKey(item.plateNumber);
    this.log.info(`Read ${item.plateNumber} (${item.direction || "no direction"}) ${item.id}`);
    // No plate is made of letters only: it read something else, such as the
    // slats of the ramp ("TTTT").
    if (!/\d/.test(key)) {
      this.log.info(`Skipped ${item.plateNumber} ${item.id}: no digits, not a plate`);
      return;
    }
    const captured = parseCameraTime(item.captureTime);
    const corrected = captured ? captured.ms - state.clock.offsetMs : now;
    if (!captured) this.log.warn(`Read ${item.id} has no usable time; using the current time`);
    state.pending.push({
      id: item.id,
      picName: item.picName,
      plate: item.plateNumber,
      key,
      capturedAt: Math.min(corrected, now),
      utcOffsetMin: captured?.utcOffsetMin ?? state.clock.utcOffsetMin,
      receivedAt: now,
    });
  }

  settleReads() {
    const { state, config } = this;
    if (state.pending.length === 0) return;
    const result = settle({
      pending: state.pending,
      history: state.history,
      now: Date.now(),
      settleMs: config.settleMs,
      duplicateWindowMs: config.duplicateWindowMs,
    });
    if (result.send.length + result.dropped.length === 0) return;

    for (const { read, reason } of result.dropped) {
      this.log.info(`Skipped ${read.plate} ${read.id}: ${reason}`);
    }
    state.pending = result.pending;
    state.history = result.history;
    for (const read of result.send) {
      state.queue.push({
        id: read.id,
        picName: read.picName,
        plate: read.plate,
        key: read.key,
        // Fixed here, once: PALOT recognises a resent read by plate and time.
        dateTime: formatCaptureTime(read.capturedAt, read.utcOffsetMin),
      });
    }
    this.save();
  }

  // ---- sender ----

  async senderStep() {
    const read = this.state.queue[0];
    if (!read) return 250;

    let result;
    try {
      result = await this.palot.sendRead(read);
    } catch (error) {
      result = { outcome: "retry", reason: describeError(error) };
    }
    if (result.outcome === "retry") {
      this.palotFailures += 1;
      this.palotProblem.report(`${result.reason}; ${this.state.queue.length} read(s) kept`);
      return Math.max(backoff(this.palotFailures, PALOT_MAX_WAIT_MS), result.retryAfterMs || 0);
    }
    this.palotFailures = 0;
    this.palotProblem.clear();
    this.checkPcClock();

    this.state.queue.shift();
    if (result.leaving) {
      this.log.info(
        `Ignored ${read.plate} ${read.dateTime}: vehicle ${result.autoId} driving out after its exit`
      );
      this.forgetSent(read.key);
    } else if (result.outcome === "accepted") {
      this.log.info(`Sent ${read.plate} ${read.dateTime} -> vehicle ${result.autoId ?? "?"}`);
      const queued = this.state.photos.some((job) => job.autoId === result.autoId);
      if (result.photoNeeded && result.autoId && read.picName && !queued) {
        this.state.photos.push({ autoId: result.autoId, picName: read.picName, since: Date.now() });
      }
    } else {
      this.log.warn(`PALOT refused ${read.plate} ${read.dateTime}: ${result.reason}`);
      this.forgetSent(read.key);
    }
    this.save();
    return 0;
  }

  // Not registered, so the next read of this car must not count as a repeat.
  forgetSent(key) {
    this.state.history = this.state.history.filter((item) => item.key !== key);
  }

  // Entry times follow this PC's clock and exit times the server's.
  checkPcClock() {
    const ahead = this.palot.serverAheadMs;
    if (Math.abs(ahead) <= PC_CLOCK_TOLERANCE_MS) return this.pcClockProblem.clear();
    this.pcClockProblem.report(
      `about ${Math.round(Math.abs(ahead) / 60000)} min ${ahead > 0 ? "behind" : "ahead of"} ` +
        "the server; stays are charged wrongly until it is set right"
    );
  }

  // ---- photos ----

  async photoStep() {
    const now = Date.now();
    const job = this.state.photos.find(
      ({ autoId }) => (this.photoRetries.get(autoId)?.notBefore || 0) <= now
    );
    if (!job) return 500;

    const failures = (this.photoRetries.get(job.autoId)?.failures || 0) + 1;
    let result;
    let minWait = 0;
    try {
      const jpeg = await this.camera.photo(job.picName);
      result = await this.palot.sendPhoto(job.autoId, jpeg);
    } catch (error) {
      // The camera answered, but without the photo: it will not appear later.
      if (isBadLogin(error)) minWait = CAMERA_LOGIN_WAIT_MS;
      const gone = error instanceof CameraError && error.status === 404;
      result = {
        outcome: gone && failures >= PHOTO_CAMERA_TRIES ? "rejected" : "retry",
        reason: describeError(error),
      };
    }

    if (result.outcome === "retry" && now - job.since < PHOTO_LIFE_MS) {
      const wait = Math.max(
        backoff(failures, PALOT_MAX_WAIT_MS),
        result.retryAfterMs || 0,
        minWait
      );
      this.photoRetries.set(job.autoId, { failures, notBefore: now + wait });
      return 0;
    }
    if (result.outcome === "accepted") this.log.info(`Photo of vehicle ${job.autoId} sent`);
    else this.log.warn(`No photo for vehicle ${job.autoId}: ${result.reason}`);
    this.photoRetries.delete(job.autoId);
    this.state.photos = this.state.photos.filter((other) => other !== job);
    this.save();
    return 0;
  }
}

module.exports = { Agent };
