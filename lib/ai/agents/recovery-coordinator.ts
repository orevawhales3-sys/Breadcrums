import "server-only";

import {
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  getHubById,
  getSafeDropZonesForHub,
  getTransitMinutes,
  isValidHubId,
  isValidZoneForHub,
} from "../../hubs";
import { createSupabaseAdminClient } from "../../supabase/admin";
import type {
  HubId,
  MatchStatus,
  RecoverySessionStatus,
  VerificationSessionStatus,
} from "../../types";
import { generateStructuredJson, type JsonSchema } from "../generate-json";

export const MAX_PIN_ATTEMPTS = 3;
export const MAX_EXPIRED_RECOVERY_SESSIONS = 2;
export const DEFAULT_RECOVERY_TTL_MINUTES = 24 * 60; // 24 hours

export interface CoordinateRecoveryInput {
  matchId: string;
  lostItemId: string;
  foundItemId: string;
  claimantId: string;
  finderId: string;
  actorId: string;
  matchStatus?: MatchStatus;
  verificationStatus?: VerificationSessionStatus;
  hubId?: HubId | string | null;
  foundZoneId?: string | null;
  existingRecoverySessionId?: string | null;
  ttlMinutes?: number;
}

export interface SafeDropSelection {
  safe_drop_available: boolean;
  safe_drop_name: string | null;
  safe_drop_zone_id: string | null;
  estimated_walking_minutes: number | null;
}

export interface RecoveryInstructions {
  summary: string;
  finder_steps: string[];
  owner_steps: string[];
  safety_notes: string[];
}

export interface RecoveryCoordinationResult {
  recovery_session_id: string;
  match_id: string;
  recovery_status: RecoverySessionStatus;
  safe_drop_available: boolean;
  safe_drop_name: string | null;
  safe_drop_zone_id: string | null;
  estimated_walking_minutes: number | null;
  recovery_instructions: RecoveryInstructions;
  expires_at: string;
  handover_pin?: string;
}

export interface VerifyRecoveryPinInput {
  recoverySessionId: string;
  matchId: string;
  finderId: string;
  claimantId: string;
  pin: string;
}

export interface VerifyRecoveryPinResult {
  recovery_session_id: string;
  match_id: string;
  verified: boolean;
  recovery_status: RecoverySessionStatus;
  attempts_remaining: number;
}

export interface ConfirmRecoveryHandoverInput {
  recoverySessionId: string;
  matchId: string;
  finderId: string;
  claimantId: string;
}

export interface ConfirmRecoveryHandoverResult {
  recovery_session_id: string;
  match_id: string;
  recovery_status: RecoverySessionStatus;
  match_status: MatchStatus;
  items_status: "recovered";
  handover_confirmed: boolean;
}

export type RecoveryCoordinatorErrorCode =
  | "SERVER_ONLY_VIOLATION"
  | "INVALID_INPUT"
  | "MATCH_NOT_FOUND"
  | "UNAUTHORIZED_PARTICIPANT"
  | "VERIFICATION_NOT_PASSED"
  | "INVALID_RECOVERY_STATE"
  | "SAFE_DROP_UNAVAILABLE"
  | "RECOVERY_SESSION_ALREADY_ACTIVE"
  | "SESSION_NOT_FOUND"
  | "SESSION_EXPIRED"
  | "SESSION_COMPLETED"
  | "ATTEMPTS_EXHAUSTED"
  | "CONCURRENT_ATTEMPT_CONFLICT"
  | "DATABASE_ERROR";

export class RecoveryCoordinatorError extends Error {
  readonly code: RecoveryCoordinatorErrorCode;

  constructor(
    code: RecoveryCoordinatorErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "RecoveryCoordinatorError";
    this.code = code;
  }
}

export const RECOVERY_INSTRUCTIONS_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "finder_steps", "owner_steps", "safety_notes"],
  properties: {
    summary: {
      type: "string",
      description:
        "Concise summary of the safe-drop handover plan at the selected hub location.",
    },
    finder_steps: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string" },
      description: "Actionable steps for the finder to drop off the item safely.",
    },
    owner_steps: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string" },
      description:
        "Actionable steps for the verified owner to collect the item using the handover PIN.",
    },
    safety_notes: {
      type: "array",
      minItems: 1,
      maxItems: 3,
      items: { type: "string" },
      description:
        "Safety and privacy reminders (e.g., use the safe-drop desk, do not share personal phone numbers or IDs).",
    },
  },
};

const RECOVERY_SYSTEM_INSTRUCTION = [
  "You are the Recovery Coordinator for Breadcrumb, a Lost & Found safe-handover system.",
  "Generate concise, practical handover instructions for the finder and verified owner using the provided safe-drop location and generic item context.",
  "Follow these rules strictly:",
  "1. Recommend practical, clear next steps for dropping off and collecting the item at the selected safe-drop location.",
  "2. Never request or mention phone numbers, Aadhaar numbers, government IDs, passwords, or unnecessary personal information.",
  "3. Never expose private identifying marks, verification questions, or verification answers.",
  "4. Never independently declare ownership or bypass the safe-drop desk, PIN verification, and handover confirmation process.",
  "5. Return strictly valid JSON matching the schema.",
].join("\n");

const FORBIDDEN_SENSITIVE_PATTERN = /\b(aadhaar|aadhar|password|passcode|otp|phone\s*number|mobile\s*number|whatsapp)\b/i;

function assertServerEnvironment(): void {
  if (typeof window !== "undefined") {
    throw new RecoveryCoordinatorError(
      "SERVER_ONLY_VIOLATION",
      "Recovery Coordinator utilities must only be called in a server environment."
    );
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArrayInRange(
  value: unknown,
  min: number,
  max: number
): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every(
      (entry) =>
        isNonEmptyString(entry) && !FORBIDDEN_SENSITIVE_PATTERN.test(entry)
    )
  );
}

export function isValidRecoveryInstructions(
  data: unknown
): data is RecoveryInstructions {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }

  const record = data as Record<string, unknown>;

  return (
    isNonEmptyString(record.summary) &&
    !FORBIDDEN_SENSITIVE_PATTERN.test(record.summary) &&
    isStringArrayInRange(record.finder_steps, 2, 4) &&
    isStringArrayInRange(record.owner_steps, 2, 4) &&
    isStringArrayInRange(record.safety_notes, 1, 3)
  );
}

function generateHandoverPin(): string {
  return randomInt(0, 10000).toString().padStart(4, "0");
}

function hashHandoverPin(pin: string, salt: string): string {
  return scryptSync(pin, salt, 64).toString("hex");
}

function verifyPinHash(pin: string, salt: string, expectedHexHash: string): boolean {
  const actualBuf = Buffer.from(hashHandoverPin(pin, salt), "hex");
  const expectedBuf = Buffer.from(expectedHexHash, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Deterministically selects the nearest explicitly designated safe-drop desk
 * within the configured hub graph in `lib/hubs.ts`. Never invents desks,
 * zones, or travel estimates.
 */
export function selectSafeDropLocation(
  hubId: HubId | string | null | undefined,
  foundZoneId: string | null | undefined
): SafeDropSelection {
  const normalizedHub = hubId?.trim() ?? "";
  const normalizedZone = foundZoneId?.trim() ?? "";

  if (
    !normalizedHub ||
    !normalizedZone ||
    !isValidHubId(normalizedHub) ||
    !isValidZoneForHub(normalizedHub, normalizedZone)
  ) {
    return {
      safe_drop_available: false,
      safe_drop_name: null,
      safe_drop_zone_id: null,
      estimated_walking_minutes: null,
    };
  }

  const hub = getHubById(normalizedHub);
  const eligibleDesks = getSafeDropZonesForHub(normalizedHub);
  if (eligibleDesks.length === 0) {
    return {
      safe_drop_available: false,
      safe_drop_name: null,
      safe_drop_zone_id: null,
      estimated_walking_minutes: null,
    };
  }

  let bestDesk: (typeof eligibleDesks)[number] | null = null;
  let bestMinutes = Infinity;

  for (const candidate of eligibleDesks) {
    const minutes = getTransitMinutes(normalizedHub, normalizedZone, candidate.id);
    if (minutes !== null && minutes < bestMinutes) {
      bestMinutes = minutes;
      bestDesk = candidate;
    }
  }

  if (!bestDesk || !bestDesk.safeDropDeskName || !Number.isFinite(bestMinutes)) {
    return {
      safe_drop_available: false,
      safe_drop_name: null,
      safe_drop_zone_id: null,
      estimated_walking_minutes: null,
    };
  }

  return {
    safe_drop_available: true,
    safe_drop_name: `${bestDesk.safeDropDeskName} (${hub.name})`,
    safe_drop_zone_id: bestDesk.id,
    estimated_walking_minutes: bestMinutes,
  };
}

async function verifyAuthorizedMatchParticipants(
  matchId: string,
  claimantId: string,
  finderId: string
): Promise<{
  matchStatus: MatchStatus;
  lostItem: {
    id: string;
    user_id: string;
    kind: string;
    status: string;
  };
  foundItem: {
    id: string;
    user_id: string;
    kind: string;
    category: string;
    public_description: string;
    hub_id: string;
    zone_id: string;
    status: string;
  };
}> {
  const supabase = createSupabaseAdminClient();

  const { data: matchRecord, error: matchError } = await supabase
    .from("matches")
    .select("id, lost_item_id, found_item_id, status")
    .eq("id", matchId)
    .maybeSingle();

  if (matchError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to load match record: ${matchError.message}`,
      { cause: matchError }
    );
  }

  if (!matchRecord) {
    throw new RecoveryCoordinatorError(
      "MATCH_NOT_FOUND",
      "Match record not found."
    );
  }

  if (matchRecord.status === "rejected" || matchRecord.status === "expired") {
    throw new RecoveryCoordinatorError(
      "INVALID_RECOVERY_STATE",
      `Match is ${matchRecord.status} and not eligible for recovery.`
    );
  }

  const { data: items, error: itemsError } = await supabase
    .from("items")
    .select(
      "id, user_id, kind, category, public_description, hub_id, zone_id, status"
    )
    .in("id", [matchRecord.lost_item_id, matchRecord.found_item_id]);

  if (itemsError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to load matched items: ${itemsError.message}`,
      { cause: itemsError }
    );
  }

  const lostItem = items?.find((item) => item.id === matchRecord.lost_item_id);
  const foundItem = items?.find((item) => item.id === matchRecord.found_item_id);

  if (
    !lostItem ||
    !foundItem ||
    lostItem.kind !== "lost" ||
    foundItem.kind !== "found"
  ) {
    throw new RecoveryCoordinatorError(
      "MATCH_NOT_FOUND",
      "Associated lost or found item record is missing or invalid."
    );
  }

  if (lostItem.user_id !== claimantId) {
    throw new RecoveryCoordinatorError(
      "UNAUTHORIZED_PARTICIPANT",
      "Claimant is not the authorized owner of the lost item."
    );
  }

  if (foundItem.user_id !== finderId) {
    throw new RecoveryCoordinatorError(
      "UNAUTHORIZED_PARTICIPANT",
      "Finder is not the authorized reporter of the found item."
    );
  }

  if (lostItem.status === "recovered" || foundItem.status === "recovered") {
    throw new RecoveryCoordinatorError(
      "INVALID_RECOVERY_STATE",
      "One or both items have already been marked as recovered."
    );
  }

  return {
    matchStatus: matchRecord.status,
    lostItem,
    foundItem,
  };
}

/**
 * Coordinates safe recovery for a verified match: verifies match/item/claimant/
 * finder authorization, caller identity (`actorId`), and passed ownership
 * verification from Supabase, selects an explicitly designated safe-drop desk,
 * generates structured recovery instructions, and creates a salted-PIN
 * `recovery_sessions` record. Plaintext PIN is returned only to the
 * authenticated claimant.
 */
export async function coordinateRecovery(
  input: CoordinateRecoveryInput
): Promise<RecoveryCoordinationResult> {
  assertServerEnvironment();

  if (
    !input ||
    !isNonEmptyString(input.matchId) ||
    !isNonEmptyString(input.lostItemId) ||
    !isNonEmptyString(input.foundItemId) ||
    !isNonEmptyString(input.claimantId) ||
    !isNonEmptyString(input.finderId) ||
    !isNonEmptyString(input.actorId)
  ) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "matchId, lostItemId, foundItemId, claimantId, finderId, and actorId must be non-empty strings."
    );
  }

  const matchId = input.matchId.trim();
  const lostItemId = input.lostItemId.trim();
  const foundItemId = input.foundItemId.trim();
  const claimantId = input.claimantId.trim();
  const finderId = input.finderId.trim();
  const actorId = input.actorId.trim();

  if (lostItemId === foundItemId) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "lostItemId and foundItemId must reference distinct items."
    );
  }

  if (actorId !== claimantId && actorId !== finderId) {
    throw new RecoveryCoordinatorError(
      "UNAUTHORIZED_PARTICIPANT",
      "Authenticated actor must be either the claimant or the finder for this match."
    );
  }

  const ttlMinutes = input.ttlMinutes ?? DEFAULT_RECOVERY_TTL_MINUTES;
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0 || ttlMinutes > 10080) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "ttlMinutes must be a finite number between 1 and 10080."
    );
  }

  const supabase = createSupabaseAdminClient();
  const now = new Date();
  const nowMs = now.getTime();

  // 1. Verify match, item bindings, and participant ownership.
  const { lostItem, foundItem } = await verifyAuthorizedMatchParticipants(
    matchId,
    claimantId,
    finderId
  );

  if (lostItem.id !== lostItemId || foundItem.id !== foundItemId) {
    throw new RecoveryCoordinatorError(
      "INVALID_RECOVERY_STATE",
      "Supplied lostItemId or foundItemId does not match the stored match record."
    );
  }

  // 2. Verify ownership verification has passed in the database.
  const { data: passedVerification, error: verificationError } = await supabase
    .from("verification_sessions")
    .select("id, status")
    .eq("match_id", matchId)
    .eq("claimant_id", claimantId)
    .eq("status", "passed")
    .limit(1)
    .maybeSingle();

  if (verificationError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to verify ownership verification status: ${verificationError.message}`,
      { cause: verificationError }
    );
  }

  if (!passedVerification) {
    throw new RecoveryCoordinatorError(
      "VERIFICATION_NOT_PASSED",
      "Ownership verification has not passed for this match and claimant."
    );
  }

  // 3. Prevent duplicate active sessions and block PIN-attempt resets.
  const { data: existingSessions, error: existingError } = await supabase
    .from("recovery_sessions")
    .select("id, status, expires_at")
    .eq("match_id", matchId);

  if (existingError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to check existing recovery sessions: ${existingError.message}`,
      { cause: existingError }
    );
  }

  let expiredCount = 0;
  for (const existing of existingSessions ?? []) {
    if (existing.status === "completed") {
      throw new RecoveryCoordinatorError(
        "INVALID_RECOVERY_STATE",
        "Recovery has already been completed for this match."
      );
    }

    if (existing.status === "failed") {
      throw new RecoveryCoordinatorError(
        "ATTEMPTS_EXHAUSTED",
        "A previous recovery session for this match failed; creating a new session is not allowed."
      );
    }

    if (existing.status === "expired") {
      expiredCount += 1;
      continue;
    }

    if (existing.status === "pending" || existing.status === "verified") {
      const expiresMs = new Date(existing.expires_at).getTime();
      if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
        throw new RecoveryCoordinatorError(
          "RECOVERY_SESSION_ALREADY_ACTIVE",
          "An active recovery session already exists for this match."
        );
      }

      await supabase
        .from("recovery_sessions")
        .update({ status: "expired" })
        .eq("id", existing.id)
        .in("status", ["pending", "verified"]);

      expiredCount += 1;
    }
  }

  if (expiredCount >= MAX_EXPIRED_RECOVERY_SESSIONS) {
    throw new RecoveryCoordinatorError(
      "ATTEMPTS_EXHAUSTED",
      "Maximum expired recovery session limit reached for this match."
    );
  }

  // 4. Deterministically select an explicitly designated safe-drop location.
  if (
    input.hubId !== undefined &&
    input.hubId !== null &&
    input.hubId.trim() !== foundItem.hub_id
  ) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "Supplied hubId does not match the found item's hub."
    );
  }

  if (
    input.foundZoneId !== undefined &&
    input.foundZoneId !== null &&
    input.foundZoneId.trim() !== foundItem.zone_id
  ) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "Supplied foundZoneId does not match the found item's zone."
    );
  }

  const safeDrop = selectSafeDropLocation(foundItem.hub_id, foundItem.zone_id);
  if (
    !safeDrop.safe_drop_available ||
    !safeDrop.safe_drop_zone_id ||
    !safeDrop.safe_drop_name
  ) {
    throw new RecoveryCoordinatorError(
      "SAFE_DROP_UNAVAILABLE",
      "No explicitly designated safe-drop desk is available for the found item's hub and zone."
    );
  }

  // 5. Generate concise recovery instructions using only non-sensitive context.
  const promptPayload = {
    item_category: foundItem.category,
    item_public_description: foundItem.public_description,
    safe_drop_name: safeDrop.safe_drop_name,
    safe_drop_zone_id: safeDrop.safe_drop_zone_id,
    estimated_walking_minutes: safeDrop.estimated_walking_minutes,
    recovery_status: "pending",
  };

  const prompt = [
    "Generate practical safe-drop handover instructions for the finder and verified owner.",
    JSON.stringify(promptPayload, null, 2),
  ].join("\n\n");

  const instructions = await generateStructuredJson<RecoveryInstructions>({
    systemInstruction: RECOVERY_SYSTEM_INSTRUCTION,
    prompt,
    schema: RECOVERY_INSTRUCTIONS_SCHEMA,
    temperature: 0.2,
    validate: isValidRecoveryInstructions,
  });

  // 6. Re-check match eligibility immediately before insert to narrow TOCTOU window.
  await verifyAuthorizedMatchParticipants(matchId, claimantId, finderId);

  // 7. Generate cryptographically secure 4-digit PIN and store salted scrypt hash.
  const plaintextPin = generateHandoverPin();
  const pinSalt = randomBytes(16).toString("hex");
  const pinHash = hashHandoverPin(plaintextPin, pinSalt);
  const expiresAt = new Date(nowMs + ttlMinutes * 60 * 1000).toISOString();

  const { data: inserted, error: insertError } = await supabase
    .from("recovery_sessions")
    .insert({
      match_id: matchId,
      pin_hash: pinHash,
      pin_salt: pinSalt,
      attempts_remaining: MAX_PIN_ATTEMPTS,
      safe_drop_zone: safeDrop.safe_drop_zone_id,
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id, match_id, status, expires_at")
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      throw new RecoveryCoordinatorError(
        "RECOVERY_SESSION_ALREADY_ACTIVE",
        "An active recovery session already exists for this match.",
        { cause: insertError }
      );
    }

    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to create recovery session: ${insertError.message}`,
      { cause: insertError }
    );
  }

  if (!inserted) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      "Failed to create recovery session: no record returned."
    );
  }

  const isAuthorizedClaimant = actorId === claimantId;

  return {
    recovery_session_id: inserted.id,
    match_id: inserted.match_id,
    recovery_status: inserted.status,
    safe_drop_available: true,
    safe_drop_name: safeDrop.safe_drop_name,
    safe_drop_zone_id: safeDrop.safe_drop_zone_id,
    estimated_walking_minutes: safeDrop.estimated_walking_minutes,
    recovery_instructions: instructions,
    expires_at: inserted.expires_at,
    ...(isAuthorizedClaimant ? { handover_pin: plaintextPin } : {}),
  };
}

/**
 * Verifies the 4-digit handover PIN submitted by the authenticated finder.
 * Re-checks match eligibility and participant roles, enforces expiry and the
 * 3-attempt limit atomically, and transitions the session to `verified` (not
 * `completed`) upon success.
 */
export async function verifyRecoveryPin(
  input: VerifyRecoveryPinInput
): Promise<VerifyRecoveryPinResult> {
  assertServerEnvironment();

  if (
    !input ||
    !isNonEmptyString(input.recoverySessionId) ||
    !isNonEmptyString(input.matchId) ||
    !isNonEmptyString(input.finderId) ||
    !isNonEmptyString(input.claimantId) ||
    !isNonEmptyString(input.pin)
  ) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "recoverySessionId, matchId, finderId, claimantId, and pin must be non-empty strings."
    );
  }

  const recoverySessionId = input.recoverySessionId.trim();
  const matchId = input.matchId.trim();
  const finderId = input.finderId.trim();
  const claimantId = input.claimantId.trim();
  const pin = input.pin.trim();

  if (!/^\d{4}$/.test(pin)) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "Recovery handover PIN must be a 4-digit numeric code."
    );
  }

  await verifyAuthorizedMatchParticipants(matchId, claimantId, finderId);

  const supabase = createSupabaseAdminClient();
  const now = new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  const { data: session, error: sessionError } = await supabase
    .from("recovery_sessions")
    .select("id, match_id, pin_hash, pin_salt, attempts_remaining, status, expires_at")
    .eq("id", recoverySessionId)
    .maybeSingle();

  if (sessionError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to load recovery session: ${sessionError.message}`,
      { cause: sessionError }
    );
  }

  if (!session) {
    throw new RecoveryCoordinatorError(
      "SESSION_NOT_FOUND",
      "Recovery session not found."
    );
  }

  if (session.match_id !== matchId) {
    throw new RecoveryCoordinatorError(
      "INVALID_RECOVERY_STATE",
      "Recovery session does not belong to the specified match."
    );
  }

  if (session.status === "completed" || session.status === "failed") {
    throw new RecoveryCoordinatorError(
      "SESSION_COMPLETED",
      `Recovery session is already ${session.status}.`
    );
  }

  if (session.status === "verified") {
    throw new RecoveryCoordinatorError(
      "INVALID_RECOVERY_STATE",
      "Recovery PIN has already been verified; awaiting physical handover confirmation."
    );
  }

  if (session.status === "expired") {
    throw new RecoveryCoordinatorError(
      "SESSION_EXPIRED",
      "Recovery session has expired."
    );
  }

  const expiresMs = new Date(session.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    await supabase
      .from("recovery_sessions")
      .update({ status: "expired" })
      .eq("id", session.id)
      .eq("status", "pending");

    throw new RecoveryCoordinatorError(
      "SESSION_EXPIRED",
      "Recovery session has expired."
    );
  }

  if (session.attempts_remaining <= 0) {
    await supabase
      .from("recovery_sessions")
      .update({ status: "failed" })
      .eq("id", session.id)
      .eq("status", "pending");

    throw new RecoveryCoordinatorError(
      "ATTEMPTS_EXHAUSTED",
      "Maximum PIN verification attempts have been exhausted."
    );
  }

  // Re-check match eligibility right before state transition.
  await verifyAuthorizedMatchParticipants(matchId, claimantId, finderId);

  const pinMatches = verifyPinHash(pin, session.pin_salt, session.pin_hash);
  const nextAttemptsRemaining = pinMatches
    ? 0
    : Math.max(0, session.attempts_remaining - 1);
  const nextStatus: RecoverySessionStatus = pinMatches
    ? "verified"
    : nextAttemptsRemaining === 0
      ? "failed"
      : "pending";

  const { data: updated, error: updateError } = await supabase
    .from("recovery_sessions")
    .update({
      attempts_remaining: nextAttemptsRemaining,
      status: nextStatus,
    })
    .eq("id", session.id)
    .eq("match_id", matchId)
    .eq("status", "pending")
    .eq("attempts_remaining", session.attempts_remaining)
    .gt("attempts_remaining", 0)
    .gt("expires_at", nowIso)
    .select("id, match_id, status, attempts_remaining")
    .maybeSingle();

  if (updateError) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to update recovery session: ${updateError.message}`,
      { cause: updateError }
    );
  }

  if (!updated) {
    throw new RecoveryCoordinatorError(
      "CONCURRENT_ATTEMPT_CONFLICT",
      "Recovery session was modified or expired concurrently. Please retry."
    );
  }

  return {
    recovery_session_id: updated.id,
    match_id: updated.match_id,
    verified: pinMatches,
    recovery_status: updated.status,
    attempts_remaining: updated.attempts_remaining,
  };
}

/**
 * Confirms physical handover of the item by the authenticated finder after PIN
 * verification has succeeded (`status = 'verified'`). Atomically updates
 * `recovery_sessions.status = 'completed'`, `matches.status = 'verified'`, and
 * both associated `items.status = 'recovered'` via the PostgreSQL RPC
 * `public.complete_recovery_handover`.
 */
export async function confirmRecoveryHandover(
  input: ConfirmRecoveryHandoverInput
): Promise<ConfirmRecoveryHandoverResult> {
  assertServerEnvironment();

  if (
    !input ||
    !isNonEmptyString(input.recoverySessionId) ||
    !isNonEmptyString(input.matchId) ||
    !isNonEmptyString(input.finderId) ||
    !isNonEmptyString(input.claimantId)
  ) {
    throw new RecoveryCoordinatorError(
      "INVALID_INPUT",
      "recoverySessionId, matchId, finderId, and claimantId must be non-empty strings."
    );
  }

  const recoverySessionId = input.recoverySessionId.trim();
  const matchId = input.matchId.trim();
  const finderId = input.finderId.trim();
  const claimantId = input.claimantId.trim();

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase.rpc("complete_recovery_handover", {
    p_recovery_session_id: recoverySessionId,
    p_match_id: matchId,
    p_finder_id: finderId,
    p_claimant_id: claimantId,
  });

  if (error) {
    const rawMessage = error.message ?? "";

    if (rawMessage.startsWith("MATCH_NOT_FOUND:")) {
      throw new RecoveryCoordinatorError(
        "MATCH_NOT_FOUND",
        "Match or associated items were not found.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("UNAUTHORIZED_PARTICIPANT:")) {
      throw new RecoveryCoordinatorError(
        "UNAUTHORIZED_PARTICIPANT",
        "Only the authorized finder can confirm physical handover for this match.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("SESSION_NOT_FOUND:")) {
      throw new RecoveryCoordinatorError(
        "SESSION_NOT_FOUND",
        "Recovery session not found.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("SESSION_COMPLETED:")) {
      throw new RecoveryCoordinatorError(
        "SESSION_COMPLETED",
        "Recovery session is already completed or failed.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("SESSION_EXPIRED:")) {
      await supabase
        .from("recovery_sessions")
        .update({ status: "expired" })
        .eq("id", recoverySessionId)
        .eq("match_id", matchId)
        .eq("status", "verified");

      throw new RecoveryCoordinatorError(
        "SESSION_EXPIRED",
        "Recovery session has expired.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("CONCURRENT_ATTEMPT_CONFLICT:")) {
      throw new RecoveryCoordinatorError(
        "CONCURRENT_ATTEMPT_CONFLICT",
        "Recovery session was modified or expired concurrently. Please retry.",
        { cause: error }
      );
    }
    if (rawMessage.startsWith("INVALID_RECOVERY_STATE:")) {
      throw new RecoveryCoordinatorError(
        "INVALID_RECOVERY_STATE",
        "Recovery session or match is not in a valid state for handover confirmation.",
        { cause: error }
      );
    }

    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      `Failed to confirm recovery handover: ${rawMessage}`,
      { cause: error }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new RecoveryCoordinatorError(
      "DATABASE_ERROR",
      "Failed to confirm recovery handover: no result returned."
    );
  }

  return {
    recovery_session_id: row.recovery_session_id,
    match_id: row.match_id,
    recovery_status: row.recovery_status as RecoverySessionStatus,
    match_status: row.match_status as MatchStatus,
    items_status: "recovered",
    handover_confirmed: true,
  };
}
