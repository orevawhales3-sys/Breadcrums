import "server-only";

import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";

export const GUEST_SESSION_COOKIE_NAME = "bc_guest_session";
export const GUEST_SESSION_VERSION = "v2";
export const LEGACY_GUEST_SESSION_VERSION = "v1";
export const GUEST_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const MIN_SECRET_LENGTH = 32;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_PATTERN = /^\d+$/;

export class GuestSessionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuestSessionConfigError";
  }
}

export class GuestSessionCsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuestSessionCsrfError";
  }
}

function assertServerEnvironment(): void {
  if (typeof window !== "undefined") {
    throw new GuestSessionConfigError(
      "Guest session utilities must only be called in a server environment."
    );
  }
}

function getGuestSessionSecret(): string {
  assertServerEnvironment();

  const secret = process.env.GUEST_SESSION_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new GuestSessionConfigError(
      `Missing or too-short GUEST_SESSION_SECRET environment variable. Configure a random secret of at least ${MIN_SECRET_LENGTH} characters in .env.local.`
    );
  }

  return secret;
}

function computeSignature(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function verifySignatureConstantTime(
  providedSig: string,
  expectedSig: string
): boolean {
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

function signV2GuestToken(
  guestId: string,
  secret: string,
  nowMs: number = Date.now()
): string {
  const expiresAtUnix =
    Math.floor(nowMs / 1000) + GUEST_SESSION_MAX_AGE_SECONDS;
  const payload = `${GUEST_SESSION_VERSION}.${guestId}.${expiresAtUnix}`;
  const signature = computeSignature(payload, secret);
  return `${payload}.${signature}`;
}

/**
 * Generates a fresh server-assigned guest UUID and signs it with HMAC-SHA256
 * including a server-verified expiration timestamp.
 * Format: `v2.<uuid>.<expiresAtUnixSeconds>.<base64url_hmac_sha256>`
 */
export function createSignedGuestToken(): {
  guestId: string;
  token: string;
} {
  const secret = getGuestSessionSecret();
  const guestId = randomUUID();
  const token = signV2GuestToken(guestId, secret);

  return {
    guestId,
    token,
  };
}

export interface VerifiedGuestToken {
  guestId: string;
  version: "v1" | "v2";
  expiresAtUnix: number | null;
}

/**
 * Validates a signed guest session cookie value using constant-time comparison.
 * Supports `v2` tokens (with server-verified expiration) and legacy `v1` tokens
 * for backwards compatibility. Returns `null` if missing, malformed, expired, or tampered.
 */
export function verifySignedGuestTokenDetailed(
  token: string | null | undefined,
  nowMs: number = Date.now()
): VerifiedGuestToken | null {
  if (!token || typeof token !== "string") {
    return null;
  }

  const secret = getGuestSessionSecret();
  const parts = token.trim().split(".");

  // v2.<uuid>.<expiresAtUnix>.<signature>
  if (parts.length === 4) {
    const [version, guestId, expiresRaw, providedSig] = parts;
    if (
      version !== GUEST_SESSION_VERSION ||
      !UUID_PATTERN.test(guestId) ||
      !DIGITS_PATTERN.test(expiresRaw) ||
      !providedSig
    ) {
      return null;
    }

    const expiresAtUnix = Number.parseInt(expiresRaw, 10);
    const nowUnix = Math.floor(nowMs / 1000);
    if (!Number.isSafeInteger(expiresAtUnix) || expiresAtUnix <= nowUnix) {
      return null;
    }

    const payload = `${version}.${guestId}.${expiresRaw}`;
    const expectedSig = computeSignature(payload, secret);
    if (!verifySignatureConstantTime(providedSig, expectedSig)) {
      return null;
    }

    return {
      guestId,
      version: "v2",
      expiresAtUnix,
    };
  }

  // Legacy compatibility: v1.<uuid>.<signature>
  if (parts.length === 3) {
    const [version, guestId, providedSig] = parts;
    if (
      version !== LEGACY_GUEST_SESSION_VERSION ||
      !UUID_PATTERN.test(guestId) ||
      !providedSig
    ) {
      return null;
    }

    const payload = `${version}.${guestId}`;
    const expectedSig = computeSignature(payload, secret);
    if (!verifySignatureConstantTime(providedSig, expectedSig)) {
      return null;
    }

    return {
      guestId,
      version: "v1",
      expiresAtUnix: null,
    };
  }

  return null;
}

/**
 * Validates a signed guest session cookie value and returns the verified guest
 * UUID or `null` if missing, malformed, expired, or tampered.
 */
export function verifySignedGuestToken(
  token: string | null | undefined
): string | null {
  return verifySignedGuestTokenDetailed(token)?.guestId ?? null;
}

/**
 * Reads and verifies the existing `bc_guest_session` cookie, returning the
 * guest UUID or `null` if absent, expired, or invalid.
 * State-changing endpoints should use this helper so they never mint competing
 * guest identities during writes.
 */
export async function getGuestSessionFromCookies(): Promise<string | null> {
  assertServerEnvironment();

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;
  return verifySignedGuestToken(rawToken);
}

/**
 * Retrieves an existing verified guest identity from cookies or mints a new
 * signed `v2` guest identity when none is present or valid.
 * Transparently upgrades legacy `v1` cookies to `v2` while preserving the same
 * `guestId` so ownership is never lost.
 * Intended for idempotent bootstrap endpoints (e.g., `GET /api/dashboard`).
 */
export async function getOrCreateGuestSession(): Promise<{
  guestId: string;
  token: string;
  isNew: boolean;
  shouldSetCookie: boolean;
}> {
  assertServerEnvironment();

  const secret = getGuestSessionSecret();
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;
  const verified = verifySignedGuestTokenDetailed(rawToken);

  if (verified && rawToken) {
    if (verified.version === "v1") {
      // Preserve existing guestId while upgrading to server-expiring v2 token.
      const upgradedToken = signV2GuestToken(verified.guestId, secret);
      return {
        guestId: verified.guestId,
        token: upgradedToken,
        isNew: false,
        shouldSetCookie: true,
      };
    }

    return {
      guestId: verified.guestId,
      token: rawToken,
      isNew: false,
      shouldSetCookie: false,
    };
  }

  const created = createSignedGuestToken();
  return {
    guestId: created.guestId,
    token: created.token,
    isNew: true,
    shouldSetCookie: true,
  };
}

/**
 * Attaches the signed `bc_guest_session` HttpOnly cookie to a NextResponse.
 */
export function attachGuestSessionCookie(
  response: NextResponse,
  token: string
): NextResponse {
  response.cookies.set(GUEST_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: GUEST_SESSION_MAX_AGE_SECONDS,
  });

  return response;
}

function getExpectedOrigin(request: Request): string {
  const configuredOrigin =
    process.env.APP_ORIGIN?.trim() ||
    process.env.NEXT_PUBLIC_APP_ORIGIN?.trim();

  if (configuredOrigin) {
    try {
      return new URL(configuredOrigin).origin;
    } catch {
      throw new GuestSessionConfigError(
        "Configured APP_ORIGIN (or NEXT_PUBLIC_APP_ORIGIN) is not a valid URL."
      );
    }
  }

  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    try {
      const normalized = vercelUrl.startsWith("http")
        ? vercelUrl
        : `https://${vercelUrl}`;
      return new URL(normalized).origin;
    } catch {
      throw new GuestSessionConfigError(
        "Deployment VERCEL_URL environment variable is not a valid host."
      );
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new GuestSessionConfigError(
      "Missing APP_ORIGIN (or NEXT_PUBLIC_APP_ORIGIN) environment variable for CSRF origin validation in production."
    );
  }

  return new URL(request.url).origin;
}

/**
 * Validates that a state-changing cookie-authenticated request originates from
 * the canonical application origin (mitigating CSRF). Does not trust
 * client-supplied X-Forwarded-* headers. Throws `GuestSessionCsrfError` on mismatch.
 */
export function assertSameOriginRequest(request: Request): void {
  assertServerEnvironment();

  const expectedOrigin = getExpectedOrigin(request);

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    if (originHeader === "null") {
      throw new GuestSessionCsrfError(
        "Cross-site request rejected: Origin header is null."
      );
    }

    let normalizedOrigin: string;
    try {
      normalizedOrigin = new URL(originHeader).origin;
    } catch {
      throw new GuestSessionCsrfError(
        "Cross-site request rejected: malformed Origin header."
      );
    }

    if (normalizedOrigin !== expectedOrigin) {
      throw new GuestSessionCsrfError(
        "Cross-site request rejected: Origin header does not match application origin."
      );
    }
    return;
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    let refererOrigin: string;
    try {
      refererOrigin = new URL(refererHeader).origin;
    } catch {
      throw new GuestSessionCsrfError(
        "Cross-site request rejected: malformed Referer header."
      );
    }

    if (refererOrigin !== expectedOrigin) {
      throw new GuestSessionCsrfError(
        "Cross-site request rejected: Referer origin does not match application origin."
      );
    }
    return;
  }

  // Reject state-changing browser-cookie requests that omit both Origin and Referer.
  throw new GuestSessionCsrfError(
    "Cross-site request rejected: missing Origin or Referer header."
  );
}
