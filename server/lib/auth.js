const crypto = require("node:crypto");

const SESSION_COOKIE = "wine_shop_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const sessions = new Map();
const loginAttempts = new Map();

function authEnabled() {
  return Boolean(process.env.APP_PASSWORD);
}

function configuredUsername() {
  return String(process.env.APP_USERNAME || "manager").trim() || "manager";
}

function constantTimeEqual(left, right) {
  const leftHash = crypto.createHash("sha256").update(String(left)).digest();
  const rightHash = crypto.createHash("sha256").update(String(right)).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

function credentialsMatch(username, password) {
  const expectedPassword = process.env.APP_PASSWORD || "";
  const usernameMatches = constantTimeEqual(username, configuredUsername());
  const passwordMatches = constantTimeEqual(password, expectedPassword);
  return Boolean(expectedPassword) && usernameMatches && passwordMatches;
}

function cookieValue(request) {
  const cookies = String(request.headers.cookie || "").split(";");
  for (const cookie of cookies) {
    const [name, ...parts] = cookie.trim().split("=");
    if (name === SESSION_COOKIE) return parts.join("=");
  }
  return "";
}

function cleanupSessions(now = Date.now()) {
  for (const [token, expiresAt] of sessions) if (expiresAt <= now) sessions.delete(token);
}

function sessionToken(request, now = Date.now()) {
  cleanupSessions(now);
  const token = cookieValue(request);
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const expiresAt = sessions.get(token);
  if (!expiresAt || expiresAt <= now) {
    sessions.delete(token);
    return null;
  }
  return token;
}

function isAuthenticated(request) {
  return !authEnabled() || sessionToken(request) !== null;
}

function createSession() {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  cleanupSessions();
  return token;
}

function invalidateSession(request) {
  const token = cookieValue(request);
  if (token) sessions.delete(token);
}

function sessionCookie(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
}

function clearedSessionCookie() {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`;
}

function clientKey(request) {
  const forwarded = request.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) return forwarded.split(",").at(-1).trim();
  return request.socket.remoteAddress || "unknown";
}

function loginRateLimit(request, now = Date.now()) {
  const key = clientKey(request);
  let attempt = loginAttempts.get(key);
  if (!attempt || attempt.resetAt <= now) {
    attempt = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    loginAttempts.set(key, attempt);
  }
  return { allowed: attempt.count < MAX_LOGIN_ATTEMPTS, retryAfterSeconds: Math.max(1, Math.ceil((attempt.resetAt - now) / 1000)) };
}

function recordFailedLogin(request, now = Date.now()) {
  const key = clientKey(request);
  const current = loginRateLimit(request, now);
  const attempt = loginAttempts.get(key);
  if (current.allowed && attempt) attempt.count++;
}

function clearLoginFailures(request) {
  loginAttempts.delete(clientKey(request));
}

module.exports = {
  authEnabled,
  credentialsMatch,
  isAuthenticated,
  createSession,
  invalidateSession,
  sessionCookie,
  clearedSessionCookie,
  loginRateLimit,
  recordFailedLogin,
  clearLoginFailures,
};
