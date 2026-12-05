const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");

const ADMIN_COOKIE = "pk_admin_session";
const GUEST_COOKIE = "pk_guest_session";
const ADMIN_TTL_MS = 1000 * 60 * 60 * 24 * 5; // 5 days
const GUEST_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function getSecret() {
  return (
    process.env.SESSION_SECRET ||
    "pooja-karn-jaipur-royal-wedding-2026-secret-key"
  );
}

function parseCookies(cookieHeader = "") {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function signToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  try {
    if (!token || typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expected = crypto
      .createHmac("sha256", getSecret())
      .update(encoded)
      .digest("base64url");

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || typeof payload.exp !== "number" || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function createAdminToken(username) {
  return signToken({
    role: "admin",
    username,
    iat: Date.now(),
    exp: Date.now() + ADMIN_TTL_MS,
  });
}

function createGuestToken(passwordVersion) {
  return signToken({
    role: "guest",
    v: passwordVersion,
    iat: Date.now(),
    exp: Date.now() + GUEST_TTL_MS,
  });
}

function verifyAdminCredentials(username, password) {
  const expectedUser = (process.env.ADMIN_USERNAME || "admin").trim();
  const expectedPass = process.env.ADMIN_PASSWORD || "PoojaKarnAdmin2026";

  const userBuf = Buffer.from(String(username || "").trim());
  const expUserBuf = Buffer.from(expectedUser);
  const passBuf = Buffer.from(String(password || ""));
  const expPassBuf = Buffer.from(expectedPass);

  const userMatch =
    userBuf.length === expUserBuf.length &&
    crypto.timingSafeEqual(userBuf, expUserBuf);
  const passMatch =
    passBuf.length === expPassBuf.length &&
    crypto.timingSafeEqual(passBuf, expPassBuf);

  return userMatch && passMatch;
}

async function verifyGuestPassword(password, hash) {
  if (!password || !hash) return false;
  return bcrypt.compare(password, hash);
}

function getSessionFromRequest(req, currentPasswordVersion) {
  const cookies = parseCookies(req.headers.cookie || "");
  const adminPayload = verifyToken(cookies[ADMIN_COOKIE]);
  if (adminPayload && adminPayload.role === "admin") {
    return { authenticated: true, role: "admin", username: adminPayload.username };
  }

  const guestPayload = verifyToken(cookies[GUEST_COOKIE]);
  if (
    guestPayload &&
    guestPayload.role === "guest" &&
    (currentPasswordVersion === undefined ||
      guestPayload.v === currentPasswordVersion)
  ) {
    return { authenticated: true, role: "guest" };
  }

  return { authenticated: false, role: null };
}

function setAuthCookie(res, name, value, maxAgeMs) {
  res.cookie(name, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeMs,
  });
}

function clearAuthCookie(res, name) {
  res.clearCookie(name, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
}

module.exports = {
  ADMIN_COOKIE,
  GUEST_COOKIE,
  ADMIN_TTL_MS,
  GUEST_TTL_MS,
  createAdminToken,
  createGuestToken,
  verifyToken,
  verifyAdminCredentials,
  verifyGuestPassword,
  getSessionFromRequest,
  setAuthCookie,
  clearAuthCookie,
};
