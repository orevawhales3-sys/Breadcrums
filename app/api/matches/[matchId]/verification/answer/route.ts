import { NextResponse } from "next/server";
import {
  MicroDetailError,
  REQUIRED_VERIFICATION_QUESTIONS,
  verifyOwnershipAnswers,
  type SubmittedVerificationAnswer,
} from "../../../../../../lib/ai/agents/micro-detail";
import {
  GuestSessionConfigError,
  GuestSessionCsrfError,
  assertSameOriginRequest,
  getGuestSessionFromCookies,
} from "../../../../../../lib/auth/guest-session";
import { createSupabaseAdminClient } from "../../../../../../lib/supabase/admin";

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

  // 3. Parse and validate JSON body.
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Invalid JSON request body.", "INVALID_JSON");
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse(
      400,
      "Request body must be a JSON object.",
      "INVALID_BODY"
    );
  }

  const payload = body as Record<string, unknown>;
  const sessionId =
    typeof payload.session_id === "string" ? payload.session_id.trim() : "";

  if (!UUID_PATTERN.test(sessionId)) {
    return errorResponse(
      400,
      "Field 'session_id' must be a valid UUID.",
      "INVALID_SESSION_ID"
    );
  }

  if (
    !Array.isArray(payload.answers) ||
    payload.answers.length !== REQUIRED_VERIFICATION_QUESTIONS
  ) {
    return errorResponse(
      400,
      `Field 'answers' must be an array of exactly ${REQUIRED_VERIFICATION_QUESTIONS} answers.`,
      "INVALID_ANSWERS"
    );
  }

  const answers: SubmittedVerificationAnswer[] = [];
  for (const entry of payload.answers) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return errorResponse(
        400,
        "Each answer must be an object containing question_id and answer.",
        "INVALID_ANSWERS"
      );
    }
    const item = entry as Record<string, unknown>;
    if (
      typeof item.question_id !== "string" ||
      !item.question_id.trim() ||
      typeof item.answer !== "string"
    ) {
      return errorResponse(
        400,
        "Each answer must include a non-empty question_id and string answer.",
        "INVALID_ANSWERS"
      );
    }
    answers.push({
      question_id: item.question_id.trim(),
      answer: item.answer,
    });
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

  // 4. Verify match eligibility and confirm guest is the lost-item owner (never the finder).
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
      `Cannot verify ownership for a ${matchRecord.status} match.`,
      "INELIGIBLE_MATCH"
    );
  }

  const { data: items, error: itemsError } = await supabaseAdmin
    .from("items")
    .select("id, user_id, kind")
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
      "Only the owner of the lost item can submit verification answers.",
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

  // 5. Verify submitted answers via Micro-Detail Interrogator.
  try {
    const result = await verifyOwnershipAnswers({
      sessionId,
      claimantId: guestId,
      matchId,
      answers,
    });

    const nextStep = result.passed
      ? "proceed_to_recovery"
      : result.attempts_remaining > 0
        ? "retry_verification"
        : "verification_failed";

    return NextResponse.json(
      {
        success: true,
        session_id: result.session_id,
        match_id: matchId,
        passed: result.passed,
        status: result.status,
        attempts_used: result.attempts_used,
        attempts_remaining: result.attempts_remaining,
        next_step: nextStep,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof MicroDetailError) {
      if (error.code === "INVALID_INPUT" || error.code === "SESSION_MISMATCH") {
        return errorResponse(400, error.message, error.code);
      }
      if (error.code === "UNAUTHORIZED_CLAIMANT") {
        return errorResponse(403, error.message, error.code);
      }
      if (error.code === "SESSION_NOT_FOUND") {
        return errorResponse(404, error.message, error.code);
      }
      if (error.code === "SESSION_EXPIRED") {
        return errorResponse(410, error.message, error.code);
      }
      if (
        error.code === "SESSION_COMPLETED" ||
        error.code === "ATTEMPTS_EXHAUSTED" ||
        error.code === "CONCURRENT_ATTEMPT_CONFLICT"
      ) {
        return errorResponse(409, error.message, error.code);
      }
      return errorResponse(
        500,
        "Failed to verify ownership answers.",
        error.code
      );
    }

    return errorResponse(
      500,
      "Failed to verify ownership answers.",
      "INTERNAL_ERROR"
    );
  }
}
