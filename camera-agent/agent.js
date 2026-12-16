"use strict";
// PALOT camera agent. See README.md.
//   node agent.js           run
//   node agent.js --check   test the settings against camera and PALOT, then exit
const path = require("path");
const { loadConfig } = require("./lib/config");
const { Camera } = require("./lib/camera");
const { Palot } = require("./lib/palot");
const { StateStore } = require("./lib/state");
const { Logger } = require("./lib/logger");
const { Agent } = require("./lib/agent");
const { describeError } = require("./lib/http");

const CONFIG_FILE = path.join(__dirname, "config.json");
const DATA_DIR = path.join(__dirname, "data");

function readConfig() {
  try {
    return loadConfig(CONFIG_FILE);
  } catch (error) {
    const missing = error.code === "ENOENT";
    new Logger(path.join(DATA_DIR, "agent.log")).error(
      missing
        ? "config.json is missing: copy config.example.json and fill it in"
        : `config.json: ${describeError(error)}`
    );
    process.exit(1);
  }
}

async function check(config) {
  const camera = new Camera(config);
  let failed = false;
  const step = async (name, action) => {
    try {
      console.log(`OK      ${name}: ${await action()}`);
    } catch (error) {
      failed = true;
      console.log(`FAILED  ${name}: ${describeError(error)}`);
    }
  };
  await step("Camera", async () => {
    const { offsetMs } = await camera.measureClock();
    return `clock ${Math.abs(Math.round(offsetMs / 1000))} s ${offsetMs < 0 ? "behind" : "ahead of"} this PC`;
  });
  await step("PALOT", async () => {
    await new Palot(config).ping();
    return "address and camera token accepted";
  });
  process.exitCode = failed ? 1 : 0;
}

function main() {
  const config = readConfig();
  if (process.argv.includes("--check")) return check(config);

  const log = new Logger(path.join(DATA_DIR, "agent.log"), {
    secrets: [
      config.cameraPassword,
      config.cameraToken,
      Buffer.from(`${config.cameraUser}:${config.cameraPassword}`).toString("base64"),
    ],
  });
  // State on disk is complete at any moment, so stopping is just exiting; on a
  // crash the scheduled task starts a clean process.
  process.on("uncaughtException", (error) => {
    log.error(`Crash: ${error?.stack || error}`);
    process.exit(1);
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) {
    process.on(signal, () => {
      log.info("Stopped");
      process.exit(0);
    });
  }

  log.info(`Camera agent started (Node ${process.version})`);
  if (config.palotUrl.startsWith("http://") && !/\/\/(localhost|127\.)/.test(config.palotUrl)) {
    log.warn("palotUrl uses http: the camera token travels unencrypted");
  }
  new Agent({
    config,
    camera: new Camera(config),
    palot: new Palot(config),
    store: new StateStore(path.join(DATA_DIR, "state.json")),
    log,
  }).run();
}

main();
