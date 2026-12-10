import { NextResponse } from "next/server";
import { isValidForensicVisionResult } from "../../../../../../lib/ai/agents/forensic-vision";
import {
  MAX_VERIFICATION_ATTEMPTS,
  MicroDetailError,
  generateVerificationQuestions,
  type PublicVerificationQuestion,
} from "../../../../../../lib/ai/agents/micro-detail";
import { GeminiConfigError } from "../../../../../../lib/ai/gemini";
import { GeminiJsonError } from "../../../../../../lib/ai/generate-json";
import {
  GuestSessionConfigError,
  GuestSessionCsrfError,
  assertSameOriginRequest,
  getGuestSessionFromCookies,
} from "../../../../../../lib/auth/guest-session";
import { createSupabaseAdminClient } from "../../../../../../lib/supabase/admin";
import type { Json } from "../../../../../../lib/types";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorResponse(
  status: number,
  message: string,
  code: string
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code,
        message,
      },
    },
    { status }
  );
}

function sanitizeStoredQuestions(raw: Json): PublicVerificationQuestion[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }

  const questions: PublicVerificationQuestion[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return null;
    }
    const record = entry as Record<string, unknown>;
    if (
      typeof record.question_id !== "string" ||
      !record.question_id.trim() ||
      typeof record.question !== "string" ||
      !record.question.trim()
    ) {
      return null;
    }
    questions.push({
      question_id: record.question_id.trim(),
      question: record.question.trim(),
    });
  }

  return questions.length > 0 ? questions : null;
}

function hasNonEmptyClaimantDetails(
  value: unknown
): value is string | Record<string, unknown> {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return Object.keys(value).length > 0;
  }
  return false;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ matchId: string }> }
): Promise<NextResponse> {
  // 1. Validate same-origin CSRF protection and verified guest cookie identity.
  let guestId: string | null;
  try {
    assertSameOriginRequest(request);
    guestId = await getGuestSessionFromCookies();
  } catch (error) {
    if (error instanceof GuestSessionCsrfError) {
      return errorResponse(403, error.message, "CSRF_REJECTED");
    }
    if (error instanceof GuestSessionConfigError) {
      return errorResponse(
        500,
        "Guest session service is not properly configured.",
        "SESSION_CONFIG_ERROR"
      );
    }
    return errorResponse(500, "Unable to verify guest session.", "SESSION_ERROR");
  }

  if (!guestId) {
    return errorResponse(
      401,
      "Valid guest session required.",
      "GUEST_SESSION_REQUIRED"
    );
  }

  // 2. Validate matchId path parameter.
  const { matchId: rawMatchId } = await context.params;
  const matchId = rawMatchId?.trim() ?? "";
  if (!UUID_PATTERN.test(matchId)) {
    return errorResponse(400, "Invalid match ID format.", "INVALID_MATCH_ID");
  }

  // 3. Parse optional JSON body for claimant_private_details.
  let bodyPayload: Record<string, unknown> = {};
  const rawBodyText = await request.text();
  if (rawBodyText.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBodyText);
    } catch {
      return errorResponse(400, "Invalid JSON request body.", "INVALID_JSON");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return errorResponse(
        400,
        "Request body must be a JSON object.",
        "INVALID_BODY"
      );
    }
    bodyPayload = parsed as Record<string, unknown>;
  }

  let supabaseAdmin: ReturnType<typeof createSupabaseAdminClient>;
  try {
    supabaseAdmin = createSupabaseAdminClient();
  } catch {
    return errorResponse(
      500,
      "Database service is not properly configured.",
      "SERVER_CONFIG_ERROR"
    );
  }

  // 4. Verify match and item ownership / roles.
  const { data: matchRecord, error: matchError } = await supabaseAdmin
    .from("matches")
    .select("id, lost_item_id, found_item_id, status")
    .eq("id", matchId)
    .maybeSingle();

  if (matchError) {
    return errorResponse(500, "Failed to load match record.", "DATABASE_ERROR");
  }

  if (!matchRecord) {
    return errorResponse(404, "Match not found.", "MATCH_NOT_FOUND");
  }

  if (matchRecord.status === "rejected" || matchRecord.status === "expired") {
    return errorResponse(
      409,
      `Cannot start verification for a ${matchRecord.status} match.`,
      "INELIGIBLE_MATCH"
    );
  }

  const { data: items, error: itemsError } = await supabaseAdmin
    .from("items")
    .select("id, user_id, kind, status")
    .in("id", [matchRecord.lost_item_id, matchRecord.found_item_id]);

  if (itemsError) {
    return errorResponse(500, "Failed to load matched items.", "DATABASE_ERROR");
  }

  const lostItem = items?.find((item) => item.id === matchRecord.lost_item_id);
  const foundItem = items?.find((item) => item.id === matchRecord.found_item_id);

  if (
    !lostItem ||
    !foundItem ||
    lostItem.kind !== "lost" ||
    foundItem.kind !== "found"
  ) {
    return errorResponse(
      404,
      "Associated lost or found item was not found.",
      "ITEM_NOT_FOUND"
    );
  }

  if (lostItem.user_id !== guestId) {
    return errorResponse(
      403,
      "Only the owner of the lost item can start ownership verification.",
      "FORBIDDEN"
    );
  }

  if (foundItem.user_id === guestId) {
    return errorResponse(
      403,
      "A finder cannot verify an ownership claim on their own found item.",
      "SELF_VERIFICATION_FORBIDDEN"
    );
  }

  if (lostItem.status === "recovered" || foundItem.status === "recovered") {
    return errorResponse(
      409,
      "One or both matched items have already been recovered.",
      "ITEM_ALREADY_RECOVERED"
    );
  }

  // 5. Check existing verification sessions for this match and claimant.
  const { data: existingSessions, error: sessionFetchError } =
    await supabaseAdmin
      .from("verification_sessions")
      .select("id, match_id, questions, attempts, status, expires_at")
      .eq("match_id", matchId)
      .eq("claimant_id", guestId)
      .order("created_at", { ascending: false });

  if (sessionFetchError) {
    return errorResponse(
      500,
      "Failed to check existing verification sessions.",
      "DATABASE_ERROR"
    );
  }

  const nowMs = Date.now();
  for (const existing of existingSessions ?? []) {
    if (existing.status === "passed") {
      return errorResponse(
        409,
        "Ownership verification has already passed for this match.",
        "ALREADY_VERIFIED"
      );
    }

    if (existing.status === "failed") {
      return errorResponse(
        409,
        "Maximum verification attempts have already been exhausted for this match.",
        "ATTEMPTS_EXHAUSTED"
      );
    }

    if (existing.status === "pending") {
      const expiresMs = new Date(existing.expires_at).getTime();
      if (
        Number.isFinite(expiresMs) &&
        expiresMs > nowMs &&
        existing.attempts < MAX_VERIFICATION_ATTEMPTS
      ) {
        const safeQuestions = sanitizeStoredQuestions(existing.questions);
        if (safeQuestions) {
          return NextResponse.json(
            {
              success: true,
              already_exists: true,
              session_id: existing.id,
              match_id: existing.match_id,
              questions: safeQuestions,
              expires_at: existing.expires_at,
              attempts_remaining: Math.max(
                0,
                MAX_VERIFICATION_ATTEMPTS - existing.attempts
              ),
            },
            { status: 200 }
          );
        }
      } else {
        await supabaseAdmin
          .from("verification_sessions")
          .update({
            status:
              existing.attempts >= MAX_VERIFICATION_ATTEMPTS
                ? "failed"
                : "expired",
          })
          .eq("id", existing.id)
          .eq("status", "pending");

        if (existing.attempts >= MAX_VERIFICATION_ATTEMPTS) {
          return errorResponse(
            409,
            "Maximum verification attempts have already been exhausted for this match.",
            "ATTEMPTS_EXHAUSTED"
          );
        }
      }
    }
  }

  // 6. Load found item's forensic vision extraction and optional lost-item private context.
  const { data: privateRows, error: privateError } = await supabaseAdmin
    .from("item_private_details")
    .select("item_id, vision_extraction, private_identifying_details")
    .in("item_id", [foundItem.id, lostItem.id]);

  if (privateError) {
    return errorResponse(
      500,
      "Failed to load item verification metadata.",
      "DATABASE_ERROR"
    );
  }

  const foundPrivate = privateRows?.find((row) => row.item_id === foundItem.id);
  const lostPrivate = privateRows?.find((row) => row.item_id === lostItem.id);

  if (
    !foundPrivate?.vision_extraction ||
    !isValidForensicVisionResult(foundPrivate.vision_extraction)
  ) {
    return errorResponse(
      422,
      "Found item must undergo forensic vision analysis before starting verification.",
      "VISION_ANALYSIS_REQUIRED"
    );
  }

  const claimantDetailsCandidate =
    bodyPayload.claimant_private_details ??
    lostPrivate?.private_identifying_details;

  if (!hasNonEmptyClaimantDetails(claimantDetailsCandidate)) {
    return errorResponse(
      400,
      "Field 'claimant_private_details' is required to start ownership verification.",
      "MISSING_CLAIMANT_DETAILS"
    );
  }

  // 7. Generate three questions and persist session via Micro-Detail Interrogator.
  try {
    const session = await generateVerificationQuestions({
      foundItemId: foundItem.id,
      matchId,
      claimantId: guestId,
      visionResult: foundPrivate.vision_extraction,
      claimantPrivateDetails: claimantDetailsCandidate,
    });

    return NextResponse.json(
      {
        success: true,
        already_exists: false,
        session_id: session.session_id,
        match_id: session.match_id,
        questions: session.questions,
        expires_at: session.expires_at,
        attempts_remaining: session.attempts_remaining,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof MicroDetailError) {
      if (error.code === "INSUFFICIENT_EVIDENCE") {
        return errorResponse(422, error.message, error.code);
      }
      if (error.code === "UNAUTHORIZED_CLAIMANT") {
        return errorResponse(403, error.message, error.code);
      }
      if (error.code === "MATCH_NOT_FOUND") {
        return errorResponse(404, error.message, error.code);
      }
      if (error.code === "INVALID_INPUT" || error.code === "SESSION_MISMATCH") {
        return errorResponse(400, error.message, error.code);
      }
      if (error.code === "INVALID_QUESTION_SET") {
        return errorResponse(
          502,
          "Verification question generation failed validation.",
          error.code
        );
      }
      return errorResponse(
        500,
        "Failed to create verification session.",
        "DATABASE_ERROR"
      );
    }

    if (error instanceof GeminiConfigError) {
      return errorResponse(
        503,
        "Verification AI service is not configured.",
        "AI_CONFIG_ERROR"
      );
    }

    if (error instanceof GeminiJsonError) {
      return errorResponse(
        502,
        "Verification AI failed to generate valid questions.",
        "AI_GENERATION_FAILED"
      );
    }

    return errorResponse(
      500,
      "Failed to start ownership verification.",
      "INTERNAL_ERROR"
    );
  }
}
