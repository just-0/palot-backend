"use strict";
const { request } = require("./http");

const AGENT_VERSION = "1";

const xmlText = (body, name) =>
  (body.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1]?.trim() || "";

function retryAfterMs(headers) {
  const seconds = Number(headers["retry-after"]);
  return seconds > 0 ? Math.min(seconds, 300) * 1000 : 0;
}

/**
 * What an answer to a detection means:
 *   accepted  PALOT has the vehicle; `leaving` when it took the read for that
 *             vehicle driving out, so no new stay was opened
 *   rejected  PALOT looked at the read and refused it (playa closed, no plate)
 *   retry     anything else
 * Only PALOT's own XML can accept or reject. A proxy error page, a captive
 * portal, a wrong URL or a bad token says nothing about the car, so the read
 * is kept.
 */
function classifyDetection({ status, headers, body }) {
  const text = body.toString("utf8");
  const isPalot = text.includes("<ResponseStatus>");
  if (status === 200 && isPalot && xmlText(text, "statusCode") === "1") {
    const autoId = headers["x-palot-auto-id"];
    return {
      outcome: "accepted",
      autoId: /^\d+$/.test(autoId || "") ? Number(autoId) : null,
      photoNeeded: headers["x-palot-photo"] === "needed",
      leaving: headers["x-palot-read"] === "leaving",
    };
  }
  if (status === 400 && isPalot) {
    return { outcome: "rejected", reason: xmlText(text, "subStatusCode") || "HTTP 400" };
  }
  return { outcome: "retry", reason: explain(status), retryAfterMs: retryAfterMs(headers) };
}

// Photos are optional, so any refusal about the photo itself ends it.
function classifyPhoto({ status, headers }) {
  if (status === 200) return { outcome: "accepted" };
  if ([400, 404, 413, 415].includes(status)) {
    return { outcome: "rejected", reason: `HTTP ${status}` };
  }
  return { outcome: "retry", reason: explain(status), retryAfterMs: retryAfterMs(headers) };
}

function explain(status) {
  if (status === 401) return "HTTP 401 (PALOT does not accept the camera token)";
  if (status >= 300 && status < 400) return `HTTP ${status} (redirect; check palotUrl)`;
  if (status === 200 || status === 404) return `HTTP ${status}, not from PALOT (check palotUrl)`;
  return `HTTP ${status}`;
}

class Palot {
  constructor(config) {
    this.endpoint = `${config.palotUrl}/api/camera/vehicle-detection`;
    this.headers = {
      "x-camera-token": config.cameraToken,
      "x-palot-agent": AGENT_VERSION,
    };
    this.serverAheadMs = 0; // server clock minus PC clock, from the last answer
  }

  async post(url, options = {}) {
    const response = await request(url, {
      method: "POST",
      timeoutMs: 15000,
      ...options,
      headers: { ...this.headers, ...options.headers },
    });
    const serverTime = Date.parse(response.headers.date);
    if (!Number.isNaN(serverTime)) this.serverAheadMs = serverTime - Date.now();
    return response;
  }

  async sendRead({ plate, dateTime }) {
    const query = new URLSearchParams({
      licensePlate: plate,
      eventType: "vehicleDetection",
      dateTime,
    });
    return classifyDetection(await this.post(`${this.endpoint}?${query}`));
  }

  async sendPhoto(autoId, jpeg) {
    return classifyPhoto(
      await this.post(`${this.endpoint}/${autoId}/photo`, {
        headers: { "Content-Type": "image/jpeg" },
        body: jpeg,
      })
    );
  }

  // Goes through authentication but is an event type PALOT ignores, so it
  // proves URL and token without creating a vehicle.
  async ping() {
    const query = new URLSearchParams({ licensePlate: "CHECK", eventType: "agentCheck" });
    const result = classifyDetection(await this.post(`${this.endpoint}?${query}`));
    if (result.outcome !== "accepted") throw new Error(result.reason);
  }
}

module.exports = { Palot, classifyDetection, classifyPhoto };
