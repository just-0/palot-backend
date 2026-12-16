"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePlates } = require("../lib/camera");
const { classifyDetection, classifyPhoto } = require("../lib/palot");
const { parseConfig } = require("../lib/config");

const xml = (code, sub) =>
  `<?xml version="1.0"?><ResponseStatus><requestURL>/x?a=1&b=2</requestURL>` +
  `<statusCode>${code}</statusCode><subStatusCode>${sub}</subStatusCode></ResponseStatus>`;
const answer = (status, body = "", headers = {}) =>
  classifyDetection({ status, headers, body: Buffer.from(body) });

test("plate lists: none, one, several, with attributes", () => {
  assert.deepEqual(parsePlates("<Plates></Plates>"), []);
  assert.deepEqual(parsePlates('<Plates version="2.0"/>'), []);
  const two = parsePlates(
    `<Plates version="2.0"><Plate><captureTime>20261215T133523-500</captureTime>
     <plateNumber>B384</plateNumber><picName>202612151335230001</picName><direction>forward</direction></Plate>
     <Plate><plateNumber>VBP384</plateNumber><picName>202612151335238710</picName></Plate></Plates>`
  );
  assert.equal(two.length, 2);
  assert.deepEqual(two[0], {
    captureTime: "20261215T133523-500",
    plateNumber: "B384",
    picName: "202612151335230001",
    direction: "forward",
  });
  assert.equal(two[1].plateNumber, "VBP384");
});

test("a page that is not a plate list is an error, not an empty list", () => {
  assert.throws(() => parsePlates("<html>login</html>"));
});

test("accepted: vehicle id and photo request come from the headers", () => {
  const headers = { "x-palot-auto-id": "42", "x-palot-photo": "needed" };
  assert.deepEqual(answer(200, xml(1, "ok"), headers), {
    outcome: "accepted",
    autoId: 42,
    photoNeeded: true,
    leaving: false,
  });
  assert.equal(answer(200, xml(1, "ok"), { ...headers, "x-palot-read": "leaving" }).leaving, true);
});

test("rejected only by PALOT itself", () => {
  assert.deepEqual(answer(400, xml(2, "Playa X cerrada")), {
    outcome: "rejected",
    reason: "Playa X cerrada",
  });
  assert.equal(answer(400, "<html>Bad Request</html>").outcome, "retry");
});

test("everything else is retried", () => {
  assert.equal(answer(200, "<html>Welcome to the hotel wifi</html>").outcome, "retry");
  for (const status of [301, 401, 403, 404, 408, 429, 500, 502, 503, 504]) {
    assert.equal(answer(status, xml(3, "x")).outcome, "retry", String(status));
  }
  assert.equal(answer(429, "", { "retry-after": "7" }).retryAfterMs, 7000);
});

test("photos: a refusal of the photo is final, an outage is not", () => {
  for (const status of [400, 404, 413, 415]) {
    assert.equal(classifyPhoto({ status, headers: {} }).outcome, "rejected");
  }
  for (const status of [401, 429, 500, 503]) {
    assert.equal(classifyPhoto({ status, headers: {} }).outcome, "retry");
  }
});

const settings = {
  cameraUrl: "http://192.168.1.64/",
  cameraUser: "admin",
  cameraPassword: "s3cret",
  palotUrl: "https://palot.example.com/app/",
  cameraToken: "abc",
};

test("settings: defaults, trailing slashes and BOM", () => {
  const config = parseConfig("﻿" + JSON.stringify(settings));
  assert.equal(config.cameraUrl, "http://192.168.1.64");
  assert.equal(config.palotUrl, "https://palot.example.com/app");
  assert.equal(config.pollIntervalMs, 2000);
  assert.equal(config.settleMs, 3000);
  assert.equal(config.duplicateWindowMs, 120000);
});

test("settings: mistakes are explained without quoting the file", () => {
  const bad = (change) => () => parseConfig(JSON.stringify({ ...settings, ...change }));
  assert.throws(bad({ cameraToken: "" }), /cameraToken/);
  assert.throws(bad({ palotUrl: "palot" }), /palotUrl/);
  assert.throws(bad({ cameraUrl: "http://a:s3cret@b" }), /cameraUrl/);
  assert.throws(bad({ pollIntervalMs: 5 }), /pollIntervalMs/);
  assert.throws(
    () => parseConfig('{"cameraPassword": "s3cret" oops'),
    (error) => !error.message.includes("s3cret")
  );
});
