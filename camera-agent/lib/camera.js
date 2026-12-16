"use strict";
const { request, isJpeg } = require("./http");
const { parseCameraTime } = require("./time");

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function tag(xml, name) {
  const match = xml.match(new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`));
  return match
    ? match[1].replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]).trim()
    : "";
}

// Throws when the answer is not a plate list, so that a login or error page is
// never taken for "no new cars".
function parsePlates(xml) {
  if (!/<Plates\b/.test(xml)) throw new Error("the answer is not a plate list");
  return [...xml.matchAll(/<Plate\b[^>]*>([\s\S]*?)<\/Plate>/g)].map(([, item]) => ({
    captureTime: tag(item, "captureTime"),
    plateNumber: tag(item, "plateNumber"),
    picName: tag(item, "picName"),
    direction: tag(item, "direction"),
  }));
}

class CameraError extends Error {
  constructor(status) {
    const hint = status === 401 || status === 403 ? " (check the camera user and password)" : "";
    super(`HTTP ${status}${hint}`);
    this.status = status;
  }
}

class Camera {
  constructor(config) {
    this.base = config.cameraUrl;
    this.headers = {
      Authorization:
        "Basic " +
        Buffer.from(`${config.cameraUser}:${config.cameraPassword}`).toString("base64"),
    };
  }

  async call(path, options = {}) {
    const response = await request(this.base + path, {
      ...options,
      lenient: true,
      headers: { ...this.headers, ...options.headers },
    });
    if (response.status !== 200) throw new CameraError(response.status);
    return response.body;
  }

  async platesAfter(picTime) {
    const body = await this.call("/ISAPI/Traffic/channels/1/vehicleDetect/plates", {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: `<AfterTime><picTime>${picTime}</picTime></AfterTime>`,
    });
    return parsePlates(body.toString("utf8"));
  }

  // The camera's clock against this PC's:
  //   offsetMs      camera time minus PC time; what capture times are wrong by
  //   wallOffsetMs  camera wall-clock minus PC time; places picture names
  async measureClock() {
    const before = Date.now();
    const body = await this.call("/ISAPI/System/time");
    const after = Date.now();
    const time = parseCameraTime(tag(body.toString("utf8"), "localTime"));
    if (!time) throw new Error("the camera clock could not be read");
    // Taken at the middle of the exchange; the camera truncates to the second.
    const pcMs = Math.round((before + after) / 2);
    const offsetMs = time.ms + 500 - pcMs;
    return {
      measuredAt: pcMs,
      offsetMs,
      wallOffsetMs: offsetMs + time.utcOffsetMin * 60000,
      utcOffsetMin: time.utcOffsetMin,
    };
  }

  async photo(picName) {
    const body = await this.call(`/doc/ui/images/plate/${encodeURIComponent(picName)}.jpg`);
    if (!isJpeg(body)) throw new Error("the photo is not a JPEG");
    return body;
  }
}

module.exports = { Camera, CameraError, parsePlates };
