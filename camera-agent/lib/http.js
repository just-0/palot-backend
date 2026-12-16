"use strict";
const http = require("http");
const https = require("https");

// One request, one connection. Resolves with any HTTP status; rejects on
// network errors, on an answer over maxBytes, and when the whole exchange
// takes longer than timeoutMs. Redirects are not followed: a redirected POST
// would silently become a GET.
function request(url, options = {}) {
  const {
    method = "GET",
    headers = {},
    body = null,
    timeoutMs = 10000,
    maxBytes = 1024 * 1024,
    lenient = false,
  } = options;
  const payload = body === null ? null : Buffer.from(body);
  const target = new URL(url);
  const transport = target.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    const req = transport.request(
      target,
      {
        method,
        agent: false,
        // Camera firmware is sloppy about HTTP; only used on the LAN.
        insecureHTTPParser: lenient,
        headers: {
          Connection: "close",
          ...(method === "GET" ? {} : { "Content-Length": payload ? payload.length : 0 }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBytes) return req.destroy(new Error("answer too large"));
          chunks.push(chunk);
        });
        res.on("error", finish(reject));
        res.on("aborted", () => finish(reject)(new Error("connection lost")));
        res.on("end", () =>
          finish(resolve)({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );
    const timer = setTimeout(
      () => req.destroy(new Error(`no answer in ${timeoutMs} ms`)),
      timeoutMs
    );
    function finish(settle) {
      return (value) => {
        clearTimeout(timer);
        settle(value);
      };
    }
    req.on("error", finish(reject));
    req.end(payload ?? undefined);
  });
}

// Short text for the log; Node leaves `message` empty on some failures.
const describeError = (error) =>
  error?.message || error?.code || error?.errors?.[0]?.message || String(error);

const isJpeg = (buffer) =>
  buffer.length > 12 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

module.exports = { request, describeError, isJpeg };
