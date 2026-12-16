"use strict";
const fs = require("fs");
const path = require("path");

const REPEAT_MS = 10 * 60 * 1000;

const pad = (value) => String(value).padStart(2, "0");
function stamp(date = new Date()) {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

// Writes to the console and to a file that is rotated at maxBytes, keeping one
// old file: the log never takes more than twice maxBytes. Secrets are blanked
// out of every line, whatever the message came from. Logging never throws.
class Logger {
  constructor(file, { secrets = [], maxBytes = 2 * 1024 * 1024 } = {}) {
    this.file = file;
    this.maxBytes = maxBytes;
    this.secrets = secrets.filter(Boolean);
  }

  write(level, message) {
    let line = `${stamp()} ${level} ${String(message).replace(/\s*[\r\n]+\s*/g, " | ")}`;
    for (const secret of this.secrets) line = line.split(secret).join("***");
    console.log(line);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const size = fs.statSync(this.file, { throwIfNoEntry: false })?.size || 0;
      if (size + line.length > this.maxBytes) fs.renameSync(this.file, `${this.file}.1`);
      fs.appendFileSync(this.file, line + "\n");
    } catch (_) {
      /* a full disk must not stop the agent */
    }
  }

  info(message) {
    this.write("INFO ", message);
  }
  warn(message) {
    this.write("WARN ", message);
  }
  error(message) {
    this.write("ERROR", message);
  }
}

// A lasting problem, logged when it starts or changes, then every ten minutes,
// and once when it is over.
class Problem {
  constructor(log, name) {
    this.log = log;
    this.name = name;
    this.since = null;
  }

  report(message) {
    const now = Date.now();
    if (this.since && message === this.last && now - this.loggedAt < REPEAT_MS) return;
    this.since ??= now;
    this.last = message;
    this.loggedAt = now;
    this.log.warn(`${this.name}: ${message}`);
  }

  clear() {
    if (!this.since) return;
    const seconds = Math.round((Date.now() - this.since) / 1000);
    this.log.info(`${this.name}: working again after ${seconds} s`);
    this.since = null;
  }
}

module.exports = { Logger, Problem };
