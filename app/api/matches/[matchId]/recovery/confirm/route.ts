import { NextResponse } from "next/server";
import {
  RecoveryCoordinatorError,
  confirmRecoveryHandover,
} from "../../../../../../lib/ai/agents/recovery-coordinator";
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

function mapCoordinatorError(error: RecoveryCoordinatorError): NextResponse {
  switch (error.code) {
    case "INVALID_INPUT":
      return errorResponse(400, error.message, error.code);
    case "UNAUTHORIZED_PARTICIPANT":
      return errorResponse(403, error.message, error.code);
    case "MATCH_NOT_FOUND":
    case "SESSION_NOT_FOUND":
      return errorResponse(404, error.message, error.code);
    case "INVALID_RECOVERY_STATE":
    case "SESSION_COMPLETED":
    case "CONCURRENT_ATTEMPT_CONFLICT":
      return errorResponse(409, error.message, error.code);
    case "SESSION_EXPIRED":
      return errorResponse(410, error.message, error.code);
    default:
      return errorResponse(
        500,
        "Failed to confirm recovery handover.",
        "DATABASE_ERROR"
      );
  }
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

  // 2. Validate matchId path parameter and JSON body.
  const { matchId: rawMatchId } = await context.params;
  const matchId = rawMatchId?.trim() ?? "";
  if (!UUID_PATTERN.test(matchId)) {
    return errorResponse(400, "Invalid match ID format.", "INVALID_MATCH_ID");
  }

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
  const recoverySessionId =
    typeof payload.recovery_session_id === "string"
      ? payload.recovery_session_id.trim()
      : "";

  if (!UUID_PATTERN.test(recoverySessionId)) {
    return errorResponse(
      400,
      "Field 'recovery_session_id' must be a valid UUID.",
      "INVALID_SESSION_ID"
    );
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

  // 3. Load match & items; only the finder may confirm physical handover.
  const { data: matchRecord, error: matchError } = await supabaseAdmin
    .from("matches")
    .select("id, lost_item_id, found_item_id")
    .eq("id", matchId)
    .maybeSingle();

  if (matchError) {
    return errorResponse(500, "Failed to load match record.", "DATABASE_ERROR");
  }

  if (!matchRecord) {
    return errorResponse(404, "Match not found.", "MATCH_NOT_FOUND");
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

  if (foundItem.user_id !== guestId) {
    return errorResponse(
      403,
      "Only the finder can confirm physical handover.",
      "FORBIDDEN"
    );
  }

  if (lostItem.user_id === guestId) {
    return errorResponse(
      403,
      "A claimant cannot confirm their own physical handover.",
      "SELF_CONFIRMATION_FORBIDDEN"
    );
  }

  // 4. Confirm physical handover via Recovery Coordinator agent.
  try {
    const result = await confirmRecoveryHandover({
      recoverySessionId,
      matchId,
      finderId: guestId,
      claimantId: lostItem.user_id,
    });

    return NextResponse.json(
      {
        success: true,
        recovery_session_id: result.recovery_session_id,
        match_id: result.match_id,
        recovery_status: result.recovery_status,
        match_status: result.match_status,
        items_status: result.items_status,
        handover_confirmed: result.handover_confirmed,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof RecoveryCoordinatorError) {
      return mapCoordinatorError(error);
    }
    return errorResponse(
      500,
      "Failed to confirm recovery handover.",
      "INTERNAL_ERROR"
    );
  }
}
