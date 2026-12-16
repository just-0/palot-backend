"use strict";
const fs = require("fs");

const NUMBERS = {
  pollIntervalMs: { default: 2000, min: 500, max: 60000 },
  settleMs: { default: 3000, min: 0, max: 30000 },
  duplicateWindowMs: { default: 120000, min: 0, max: 3600000 },
  clockCheckMs: { default: 60000, min: 5000, max: 3600000 },
};
const TEXTS = ["cameraUser", "cameraPassword", "cameraToken"];

function parseUrl(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch (_) {
    throw new Error(`"${name}" is not a valid URL`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`"${name}" must start with http:// or https://`);
  }
  if (url.username || url.password) {
    throw new Error(`"${name}" must not contain a user or password`);
  }
  return (url.origin + url.pathname).replace(/\/+$/, "");
}

function parseConfig(text) {
  let raw;
  try {
    // Notepad and PowerShell may save a BOM.
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch (_) {
    // The parser's own message quotes the file, which holds the password.
    throw new Error("the file is not valid JSON");
  }

  const config = {
    cameraUrl: parseUrl("cameraUrl", raw.cameraUrl),
    palotUrl: parseUrl("palotUrl", raw.palotUrl),
  };
  for (const name of TEXTS) {
    if (typeof raw[name] !== "string" || raw[name].trim() === "") {
      throw new Error(`"${name}" is required`);
    }
    config[name] = raw[name];
  }
  config.cameraToken = config.cameraToken.trim();
  if (!/^[\x21-\x7e]+$/.test(config.cameraToken)) {
    throw new Error('"cameraToken" contains invalid characters');
  }
  for (const [name, rule] of Object.entries(NUMBERS)) {
    const value = raw[name] ?? rule.default;
    if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
      throw new Error(`"${name}" must be a number from ${rule.min} to ${rule.max}`);
    }
    config[name] = value;
  }
  return config;
}

const loadConfig = (file) => parseConfig(fs.readFileSync(file, "utf8"));

module.exports = { loadConfig, parseConfig };
