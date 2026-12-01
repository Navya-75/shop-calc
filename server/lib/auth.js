const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = "wine_shop_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const REMEMBERED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const MAX_SIGNUPS_PER_WINDOW = 10;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,30}$/;
const PASSWORD_MIN_LENGTH = 6;
const PASSWORD_MAX_BYTES = 1024;
const DUMMY_SALT = Buffer.from("hanuman-wines-login-check", "utf8");
const sessions = new Map();
const loginAttempts = new Map();
const signupAttempts = new Map();

function authEnabled() { return true; }

function validateAccount(username, password) {
  const cleanUsername = String(username ?? "").trim();
  const cleanPassword = String(password ?? "");
  if (!USERNAME_PATTERN.test(cleanUsername)) return { error: "Choose a username with 3–30 letters, numbers, dots, underscores, or hyphens." };
  if (cleanPassword.length < PASSWORD_MIN_LENGTH) return { error: "Choose a password with at least 6 characters." };
  if (Buffer.byteLength(cleanPassword, "utf8") > PASSWORD_MAX_BYTES) return { error: "That password is too long. Choose one under 1,024 bytes." };
  return { username: cleanUsername, password: cleanPassword };
}

async function registerAccount(db, username, password) {
  const validated = validateAccount(username, password);
  if (validated.error) {
    const error = new Error(validated.error);
    error.status = 400;
    throw error;
  }
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(validated.password, salt, 64);
  const account = { id: crypto.randomUUID(), username: validated.username };
  try {
    db.prepare("INSERT INTO users(id,username,password_salt,password_hash,created_at) VALUES(?,?,?,?,?)")
      .run(account.id, account.username, salt.toString("hex"), Buffer.from(hash).toString("hex"), new Date().toISOString());
  } catch (cause) {
    if (String(cause.message).includes("users.username")) {
      const error = new Error("That username is already in use. Choose another one.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
  return account;
}

async function authenticateAccount(db, username, password) {
  const cleanUsername = String(username ?? "").trim();
  const cleanPassword = String(password ?? "");
  if (!cleanUsername || Buffer.byteLength(cleanPassword, "utf8") > PASSWORD_MAX_BYTES) return null;
  const account = db.prepare("SELECT id,username,password_salt,password_hash FROM users WHERE username=? COLLATE NOCASE")
    .get(cleanUsername);
  const salt = account ? Buffer.from(account.password_salt, "hex") : DUMMY_SALT;
  const expected = account ? Buffer.from(account.password_hash, "hex") : Buffer.alloc(64);
  const actual = Buffer.from(await scrypt(cleanPassword, salt, 64));
  return account && crypto.timingSafeEqual(actual, expected)
    ? { id: account.id, username: account.username }
    : null;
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
  for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
}

function sessionUser(request, now = Date.now()) {
  cleanupSessions(now);
  const token = cookieValue(request);
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const session = sessions.get(token);
  return session && session.expiresAt > now ? { id: session.id, username: session.username } : null;
}

function isAuthenticated(request) { return sessionUser(request) !== null; }

function createSession(account, rememberMe = false) {
  const token = crypto.randomBytes(32).toString("hex");
  const ttl = rememberMe ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
  sessions.set(token, { id: account.id, username: account.username, expiresAt: Date.now() + ttl });
  cleanupSessions();
  return token;
}

function invalidateSession(request) {
  const token = cookieValue(request);
  if (token) sessions.delete(token);
}

function sessionCookie(token, rememberMe = false) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const maxAge = rememberMe ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAge / 1000)}${secure}`;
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

function rateStatus(map, key, limit, windowMs, now = Date.now()) {
  let record = map.get(key);
  if (!record || record.resetAt <= now) {
    record = { count: 0, resetAt: now + windowMs };
    map.set(key, record);
  }
  return { allowed: record.count < limit, retryAfterSeconds: Math.max(1, Math.ceil((record.resetAt - now) / 1000)) };
}

function loginRateLimit(request, now = Date.now()) {
  return rateStatus(loginAttempts, clientKey(request), MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS, now);
}

function recordFailedLogin(request, now = Date.now()) {
  const key = clientKey(request);
  const current = loginRateLimit(request, now);
  const record = loginAttempts.get(key);
  if (current.allowed && record) record.count++;
}

function clearLoginFailures(request) { loginAttempts.delete(clientKey(request)); }

function signupRateLimit(request, now = Date.now()) {
  return rateStatus(signupAttempts, clientKey(request), MAX_SIGNUPS_PER_WINDOW, SIGNUP_WINDOW_MS, now);
}

function recordSignupAttempt(request, now = Date.now()) {
  const key = clientKey(request);
  const record = signupAttempts.get(key);
  if (record && record.resetAt > now) record.count++;
}

module.exports = {
  authEnabled,
  validateAccount,
  registerAccount,
  authenticateAccount,
  isAuthenticated,
  sessionUser,
  createSession,
  invalidateSession,
  sessionCookie,
  clearedSessionCookie,
  loginRateLimit,
  recordFailedLogin,
  clearLoginFailures,
  signupRateLimit,
  recordSignupAttempt,
};
