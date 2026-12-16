"use strict";
// Three notations meet here:
//   captureTime  20261215T133523-500          (camera reads, and what PALOT parses)
//   localTime    2026-12-15T13:36:48-05:00    (camera clock)
//   picTime      202612151335230000           (picture names; camera wall-clock,
//                                              no zone, so only comparable with
//                                              other picture names)
const DEFAULT_UTC_OFFSET_MIN = -300; // Lima, when the camera sends no zone

const pad = (value, length = 2) => String(value).padStart(length, "0");

// Both dated notations -> { ms: UTC epoch, utcOffsetMin } or null.
function parseCameraTime(text) {
  const match = String(text ?? "")
    .trim()
    .match(
      /^(\d{4})-?(\d{2})-?(\d{2})T(\d{2}):?(\d{2}):?(\d{2})(?:\.\d+)?(Z|[+-]\d{1,2}:?\d{2})?$/
    );
  if (!match) return null;

  const [, year, month, day, hour, minute, second, zone] = match;
  let utcOffsetMin = DEFAULT_UTC_OFFSET_MIN;
  if (zone === "Z") {
    utcOffsetMin = 0;
  } else if (zone) {
    const digits = zone.slice(1).replace(":", "").padStart(4, "0");
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
    utcOffsetMin = zone[0] === "-" ? -minutes : minutes;
  }

  const wall = Date.UTC(+year, month - 1, +day, +hour, +minute, +second);
  if (Number.isNaN(wall)) return null;
  return { ms: wall - utcOffsetMin * 60000, utcOffsetMin };
}

function wallParts(wallMs) {
  const iso = new Date(wallMs).toISOString();
  return {
    date: iso.slice(0, 10).replace(/-/g, ""),
    time: iso.slice(11, 19).replace(/:/g, ""),
  };
}

// UTC epoch -> captureTime notation, e.g. 20261215T133523-500.
function formatCaptureTime(ms, utcOffsetMin) {
  const { date, time } = wallParts(ms + utcOffsetMin * 60000);
  const abs = Math.abs(utcOffsetMin);
  const sign = utcOffsetMin < 0 ? "-" : "+";
  return `${date}T${time}${sign}${Math.floor(abs / 60)}${pad(abs % 60)}`;
}

// Camera wall-clock as a number, and back. "Wall" values carry no zone.
function wallToPicTime(wallMs) {
  const { date, time } = wallParts(wallMs);
  return `${date}${time}0000`;
}

function picTimeToWall(picTime) {
  const m = String(picTime).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\d{4}$/);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

module.exports = {
  DEFAULT_UTC_OFFSET_MIN,
  parseCameraTime,
  formatCaptureTime,
  wallToPicTime,
  picTimeToWall,
};
