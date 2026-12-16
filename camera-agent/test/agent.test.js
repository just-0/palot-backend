"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Agent } = require("../lib/agent");
const { emptyState } = require("../lib/state");
const { wallToPicTime, formatCaptureTime } = require("../lib/time");

const LIMA = -300;
const silent = { info() {}, warn() {}, error() {} };

// A camera whose clock runs `ahead` ms off and that lists what is in `reads`.
class FakeCamera {
  constructor(ahead) {
    this.ahead = ahead;
    this.reads = [];
    this.count = 0;
  }
  wall(agoMs = 0) {
    return Date.now() - agoMs + this.ahead + LIMA * 60000;
  }
  see(plate, agoMs = 0) {
    const wall = this.wall(agoMs);
    const picName = wallToPicTime(wall).slice(0, 14) + String(++this.count).padStart(4, "0");
    const captureTime = formatCaptureTime(wall - LIMA * 60000, LIMA);
    this.reads.push({ picName, captureTime, plateNumber: plate, direction: "forward" });
  }
  async platesAfter(picTime) {
    return this.reads.filter((r) => r.picName >= picTime).slice(-20);
  }
  async measureClock() {
    return {
      measuredAt: Date.now(),
      offsetMs: this.ahead,
      wallOffsetMs: this.ahead + LIMA * 60000,
      utcOffsetMin: LIMA,
    };
  }
}

function build({ camera, palot, state = emptyState(), config = {} }) {
  const saved = { state: structuredClone(state) };
  const store = {
    load: () => ({ state: structuredClone(saved.state), damaged: [] }),
    save: (next) => (saved.state = structuredClone(next)),
  };
  const agent = new Agent({
    config: { pollIntervalMs: 500, settleMs: 0, duplicateWindowMs: 120000, clockCheckMs: 5000, ...config },
    camera,
    palot,
    store,
    log: silent,
  });
  return { agent, saved };
}

const MIN = 60 * 1000;

test("first run ignores what the camera already had, then sends corrected times", async () => {
  const camera = new FakeCamera(14 * MIN);
  camera.see("OLD111", 5 * MIN);
  const { agent, saved } = build({ camera });
  await agent.cameraStep();
  assert.equal(saved.state.queue.length, 0);

  camera.see("NEW222", -1500); // just after the start
  await agent.cameraStep();
  assert.deepEqual(saved.state.queue.map((r) => r.plate), ["NEW222"]);
  const sent = saved.state.queue[0].dateTime;
  const expected = [0, 1000, 2000].map((ms) => formatCaptureTime(Date.now() - ms, LIMA));
  assert.ok(expected.includes(sent), `${sent} is not now`);

  await agent.cameraStep();
  assert.equal(saved.state.queue.length, 1, "the same read is not queued twice");
});

test("reads without digits are discarded; other odd or short reads go through", async () => {
  const camera = new FakeCamera(0);
  const { agent, saved } = build({ camera });
  await agent.cameraStep();
  for (const plate of ["TTTT", "NNGT34QB", "", "B384"]) camera.see(plate, -1500);
  await agent.cameraStep();
  assert.deepEqual(saved.state.queue.map((r) => r.plate), ["NNGT34QB", "B384"]);
});

test("a restart resumes: reads made meanwhile are sent, old ones are not repeated", async () => {
  const camera = new FakeCamera(0);
  const first = build({ camera });
  await first.agent.cameraStep();
  camera.see("AAA111", -1500);
  await first.agent.cameraStep();

  camera.see("BBB222", -2500);
  const second = build({ camera, state: first.saved.state });
  await second.agent.cameraStep();
  assert.deepEqual(second.saved.state.queue.map((r) => r.plate), ["AAA111", "BBB222"]);
});

test("a camera clock set back 14 minutes does not hide new cars", async () => {
  const camera = new FakeCamera(14 * MIN);
  camera.see("OLD111", 5 * MIN);
  const { agent, saved } = build({ camera });
  await agent.cameraStep();
  camera.see("AAA111", -1500);
  await agent.cameraStep();

  camera.ahead = 0;
  camera.see("BBB222", -1500);
  agent.clockCheckedAt = -Infinity; // the periodic check is due
  await agent.cameraStep();
  assert.deepEqual(saved.state.queue.map((r) => r.plate), ["AAA111", "BBB222"]);
});

test("a broken camera clock page does not stop the reads", async () => {
  const camera = new FakeCamera(14 * MIN);
  const { agent, saved } = build({ camera });
  await agent.cameraStep();
  camera.measureClock = async () => {
    throw new Error("HTTP 500");
  };
  camera.see("AAA111", -1500);
  await agent.cameraStep();
  assert.equal(saved.state.queue.length, 1);
});

test("a camera failure is survived and held reads still go out", async () => {
  const camera = new FakeCamera(0);
  const { agent, saved } = build({ camera, config: { settleMs: 50 } });
  await agent.cameraStep();
  camera.see("AAA111", -1500);
  await agent.cameraStep();
  assert.equal(saved.state.pending.length, 1);
  camera.platesAfter = async () => {
    throw new Error("ECONNREFUSED");
  };
  await new Promise((resolve) => setTimeout(resolve, 60));
  await agent.cameraStep();
  assert.equal(saved.state.queue.length, 1);
});

const queued = (...plates) => ({
  ...emptyState(),
  cursor: "202612150000000000",
  startedFrom: "202612150000000000",
  queue: plates.map((plate, i) => ({
    id: String(i),
    picName: String(i),
    plate,
    key: plate,
    dateTime: "20261215T120000-500",
  })),
});

test("the queue keeps its order through failures and is emptied once", async () => {
  const answers = [
    new Error("ECONNREFUSED"),
    { outcome: "retry", reason: "HTTP 503" },
    { outcome: "accepted", autoId: 1, photoNeeded: true },
    { outcome: "retry", reason: "HTTP 401", retryAfterMs: 90000 },
    { outcome: "accepted", autoId: 2, photoNeeded: false },
  ];
  const sent = [];
  const palot = {
    serverAheadMs: 0,
    async sendRead(read) {
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      if (answer.outcome === "accepted") sent.push(read.plate);
      return answer;
    },
  };
  const { agent, saved } = build({ palot, state: queued("AAA111", "BBB222") });
  assert.equal(await agent.senderStep(), 1000);
  assert.equal(await agent.senderStep(), 2000);
  assert.equal(await agent.senderStep(), 0);
  assert.deepEqual(saved.state.queue.map((r) => r.plate), ["BBB222"]);
  assert.equal(await agent.senderStep(), 90000);
  await agent.senderStep();
  assert.deepEqual(sent, ["AAA111", "BBB222"]);
  assert.equal(saved.state.queue.length, 0);
  assert.deepEqual(saved.state.photos.map((p) => p.autoId), [1]);
});

test("a car driving out is done with: no photo, and its next read is not a repeat", async () => {
  const palot = {
    serverAheadMs: 0,
    sendRead: async () => ({ outcome: "accepted", autoId: 7, photoNeeded: false, leaving: true }),
  };
  const state = queued("AAA111");
  state.history = [{ key: "AAA111", capturedAt: Date.now(), sent: true }];
  const { agent, saved } = build({ palot, state });
  await agent.senderStep();
  assert.deepEqual([saved.state.queue, saved.state.photos, saved.state.history], [[], [], []]);
});

test("a rejected read is discarded and its plate may be sent again at once", async () => {
  const palot = {
    serverAheadMs: 0,
    sendRead: async () => ({ outcome: "rejected", reason: "closed" }),
  };
  const state = queued("AAA111");
  state.history = [{ key: "AAA111", capturedAt: Date.now(), sent: true }];
  const { agent, saved } = build({ palot, state });
  await agent.senderStep();
  assert.equal(saved.state.queue.length, 0);
  assert.equal(saved.state.history.length, 0);
});
