const crypto = require("node:crypto");

function safeEquals(expected, actual) {
  const expectedBytes = Buffer.from(String(expected));
  const actualBytes = Buffer.from(String(actual));
  return expectedBytes.length === actualBytes.length && crypto.timingSafeEqual(expectedBytes, actualBytes);
}

function isBasicAuthAuthorized(header, expectedUsername, expectedPassword) {
  if (!expectedUsername || !expectedPassword || typeof header !== "string" || !header.startsWith("Basic ")) return false;
  let decoded;
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return false;
  }
  const separator = decoded.indexOf(":");
  if (separator < 0) return false;
  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  return safeEquals(expectedUsername, username) && safeEquals(expectedPassword, password);
}

module.exports = { isBasicAuthAuthorized };
