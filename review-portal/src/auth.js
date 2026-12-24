// Password login and signed session cookies.
//
// Reviewers live in the REVIEWERS_JSON secret:
//   {"alex": {"name": "Alex", "password": "...", "role": "reviewer"}, ...}
// The session cookie is `<reviewerId>.<expiresAtMs>.<hmac>` signed with SESSION_SECRET.

export const ROLE_ADMIN = "admin";

const SESSION_COOKIE = "review_session";
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;
const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const FAILED_LOGIN_RETENTION_MS = 24 * 60 * 60 * 1000;
const CLIENT_IP_HEADER = "CF-Connecting-IP";
const UNKNOWN_IP = "unknown";

const encoder = new TextEncoder();

function toBase64Url(buffer) {
  const binary = String.fromCharCode(...new Uint8Array(buffer));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toBase64Url(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

// Comparing two HMACs of the inputs (instead of the inputs) keeps the check
// constant-time with respect to the secret value.
async function isSameSecret(secret, expected, supplied) {
  const [expectedMac, suppliedMac] = await Promise.all([sign(secret, expected), sign(secret, supplied)]);
  return expectedMac === suppliedMac;
}

function loadReviewers(env) {
  return JSON.parse(env.REVIEWERS_JSON);
}

function toPublicReviewer(id, reviewer) {
  return { id, name: reviewer.name, role: reviewer.role };
}

export function clientIp(request) {
  return request.headers.get(CLIENT_IP_HEADER) ?? UNKNOWN_IP;
}

export async function isLoginBlocked(env, ip) {
  const windowStart = Date.now() - FAILED_LOGIN_WINDOW_MS;
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS failures FROM login_attempts WHERE ip = ? AND attempted_at > ?",
  )
    .bind(ip, windowStart)
    .first();
  return row.failures >= MAX_FAILED_LOGINS;
}

async function recordFailedLogin(env, ip) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO login_attempts (ip, attempted_at) VALUES (?, ?)").bind(ip, now),
    env.DB.prepare("DELETE FROM login_attempts WHERE attempted_at < ?").bind(now - FAILED_LOGIN_RETENTION_MS),
  ]);
}

/** Returns the reviewer for a correct id + password, otherwise null (and counts the failure). */
export async function verifyLogin(env, ip, reviewerId, password) {
  const reviewers = loadReviewers(env);
  const reviewer = Object.hasOwn(reviewers, reviewerId) ? reviewers[reviewerId] : null;
  // Still run the comparison for an unknown id so response time does not reveal which ids exist.
  const expectedPassword = reviewer ? reviewer.password : env.SESSION_SECRET;
  const isPasswordCorrect = await isSameSecret(env.SESSION_SECRET, expectedPassword, password);
  if (!reviewer || !isPasswordCorrect) {
    await recordFailedLogin(env, ip);
    return null;
  }
  return toPublicReviewer(reviewerId, reviewer);
}

export async function createSessionCookie(env, reviewerId) {
  const expiresAt = Date.now() + SESSION_LIFETIME_MS;
  const payload = `${reviewerId}.${expiresAt}`;
  const signature = await sign(env.SESSION_SECRET, payload);
  const maxAgeSeconds = Math.floor(SESSION_LIFETIME_MS / 1000);
  return `${SESSION_COOKIE}=${payload}.${signature}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
}

/** Returns the signed-in reviewer, or null when there is no valid session. */
export async function readSession(env, request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [reviewerId, expiresAt, signature] = parts;
  const expectedSignature = await sign(env.SESSION_SECRET, `${reviewerId}.${expiresAt}`);
  if (signature !== expectedSignature) return null;
  if (Number(expiresAt) < Date.now()) return null;
  const reviewers = loadReviewers(env);
  if (!Object.hasOwn(reviewers, reviewerId)) return null;
  return toPublicReviewer(reviewerId, reviewers[reviewerId]);
}
