"use strict";
// Same key as the backend (src/utils/plate.js): letters and digits only.
const plateKey = (value) =>
  String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// A truncated read loses characters anywhere, not only at the ends: the camera
// has read VBP384 as B384. So "contained" means the same characters in the
// same order, with gaps allowed.
function isPartialOf(short, long) {
  if (short.length >= long.length) return false;
  let found = 0;
  for (const char of long) if (char === short[found]) found += 1;
  return found === short.length;
}

/**
 * Decides what to do with the reads held so far. Pure: returns new lists.
 *
 * A read is held for settleMs after it arrives, so that the other reads of the
 * same car can arrive too. Then:
 *   - a key contained in a longer one captured within settleMs is a truncated
 *     read of that car: dropped, the longer one speaks for it;
 *   - a key already sent within the duplicate window is the same car standing
 *     there: dropped;
 *   - everything else is sent, however short it is.
 *
 * `history` holds the reads already decided, sent or not: a truncated read can
 * come right after a repeat that was itself not sent.
 *
 * Read: { id, plate, key, capturedAt, receivedAt, ... }; times in ms.
 */
function settle({ pending, history, now, settleMs, duplicateWindowMs }) {
  // abs(): a PC clock that was set back must not hold reads for hours.
  const isReady = (read) => Math.abs(now - read.receivedAt) >= settleMs;
  const apart = (a, b) => Math.abs(a.capturedAt - b.capturedAt);

  const ready = pending
    .filter(isReady)
    .sort((a, b) => a.capturedAt - b.capturedAt || (a.id < b.id ? -1 : 1));
  const waiting = pending.filter((read) => !isReady(read));
  const decided = [...history];
  const send = [];
  const dropped = [];

  for (const read of ready) {
    const fuller = [...pending, ...decided].find(
      (other) =>
        isPartialOf(read.key, other.key) && apart(other, read) <= settleMs
    );
    const repeated = decided.find(
      (other) =>
        other.sent &&
        other.key === read.key &&
        apart(other, read) <= Math.max(duplicateWindowMs, settleMs)
    );
    if (fuller) dropped.push({ read, reason: `partial read of ${fuller.key}` });
    else if (repeated) dropped.push({ read, reason: "same plate just sent" });
    else send.push(read);

    decided.push({
      key: read.key,
      capturedAt: read.capturedAt,
      sent: !fuller && !repeated,
    });
  }

  const oldest = Math.min(now, ...waiting.map((read) => read.capturedAt));
  const keepFrom = oldest - 2 * Math.max(duplicateWindowMs, settleMs);
  return {
    send,
    dropped,
    pending: waiting,
    history: decided.filter((item) => item.capturedAt >= keepFrom),
  };
}

module.exports = { plateKey, isPartialOf, settle };
