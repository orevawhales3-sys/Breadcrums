import { NextResponse } from "next/server";
import {
  isValidForensicVisionResult,
  type ForensicVisionResult,
} from "../../../../lib/ai/agents/forensic-vision";
import {
  SpatialTemporalError,
  matchLostAndFoundItems,
  type MatchItemReport,
  type SpatialTemporalMatchResult,
} from "../../../../lib/ai/agents/spatial-temporal";
import { GeminiConfigError } from "../../../../lib/ai/gemini";
import { GeminiJsonError } from "../../../../lib/ai/generate-json";
import {
  GuestSessionConfigError,
  GuestSessionCsrfError,
  assertSameOriginRequest,
  getGuestSessionFromCookies,
} from "../../../../lib/auth/guest-session";
import { createSupabaseAdminClient } from "../../../../lib/supabase/admin";
import type { Json, MatchRecord } from "../../../../lib/types";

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

function toSafeVisionAnalysis(raw: Json | null | undefined): ForensicVisionResult | null {
  if (!raw || !isValidForensicVisionResult(raw)) {
    return null;
  }

  const vision: ForensicVisionResult = raw;
  // Strip distinct_marks so private verification evidence is never passed to the matcher.
  return {
    ...vision,
    distinct_marks: [],
  };
}

function formatStoredMatchResponse(match: MatchRecord, alreadyExists: boolean): NextResponse {
  return NextResponse.json(
    {
      success: true,
      already_exists: alreadyExists,
      match_id: match.id,
      lost_item_id: match.lost_item_id,
      found_item_id: match.found_item_id,
      status: match.status,
      match_score: Number(match.total_score),
      visual_similarity: Number(match.visual_score),
      path_time_plausibility: Number(match.path_score),
      summary: match.matching_reasons,
    },
    { status: alreadyExists ? 200 : 201 }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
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

  // 2. Parse and validate JSON body.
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
  const lostItemId =
    typeof payload.lost_item_id === "string"
      ? payload.lost_item_id.trim()
      : "";
  const foundItemId =
    typeof payload.found_item_id === "string"
      ? payload.found_item_id.trim()
      : "";

  if (!UUID_PATTERN.test(lostItemId) || !UUID_PATTERN.test(foundItemId)) {
    return errorResponse(
      400,
      "Both lost_item_id and found_item_id must be valid UUIDs.",
      "INVALID_ITEM_IDS"
    );
  }

  if (lostItemId === foundItemId) {
    return errorResponse(
      400,
      "lost_item_id and found_item_id must refer to distinct items.",
      "IDENTICAL_ITEM_IDS"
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

  // 3. Load both items (public fields only) and verify kinds, ownership, and hub.
  const { data: items, error: itemsError } = await supabaseAdmin
    .from("items")
    .select(
      "id, user_id, kind, title, category, brand, color, public_description, hub_id, zone_id, occurred_at, status"
    )
    .in("id", [lostItemId, foundItemId]);

  if (itemsError) {
    return errorResponse(500, "Failed to load item reports.", "DATABASE_ERROR");
  }

  const lostItem = items?.find((item) => item.id === lostItemId);
  const foundItem = items?.find((item) => item.id === foundItemId);

  if (!lostItem || !foundItem) {
    return errorResponse(
      404,
      "One or both item reports were not found.",
      "ITEM_NOT_FOUND"
    );
  }

  if (lostItem.kind !== "lost" || foundItem.kind !== "found") {
    return errorResponse(
      400,
      "lost_item_id must reference a 'lost' item and found_item_id must reference a 'found' item.",
      "INVALID_ITEM_KINDS"
    );
  }

  if (lostItem.user_id !== guestId) {
    return errorResponse(
      403,
      "You are not authorized to match another user's lost item.",
      "FORBIDDEN"
    );
  }

  if (lostItem.hub_id !== foundItem.hub_id) {
    return errorResponse(
      400,
      "Lost and found items must belong to the same hub.",
      "HUB_MISMATCH"
    );
  }

  if (lostItem.status === "recovered" || foundItem.status === "recovered") {
    return errorResponse(
      409,
      "One or both items have already been recovered.",
      "ITEM_ALREADY_RECOVERED"
    );
  }

  // 4. Prevent duplicate match records before invoking Gemini.
  const { data: existingMatch, error: existingMatchError } = await supabaseAdmin
    .from("matches")
    .select(
      "id, lost_item_id, found_item_id, visual_score, path_score, total_score, matching_reasons, status, created_at"
    )
    .eq("lost_item_id", lostItemId)
    .eq("found_item_id", foundItemId)
    .maybeSingle();

  if (existingMatchError) {
    return errorResponse(
      500,
      "Failed to check existing matches.",
      "DATABASE_ERROR"
    );
  }

  if (existingMatch) {
    return formatStoredMatchResponse(existingMatch, true);
  }

  // 5. Retrieve ONLY safe vision_extraction fields.
  const { data: privateRows, error: privateError } = await supabaseAdmin
    .from("item_private_details")
    .select("item_id, vision_extraction")
    .in("item_id", [lostItemId, foundItemId]);

  if (privateError) {
    return errorResponse(
      500,
      "Failed to load item analysis metadata.",
      "DATABASE_ERROR"
    );
  }

  const lostVision = toSafeVisionAnalysis(
    privateRows?.find((row) => row.item_id === lostItemId)?.vision_extraction
  );
  const foundVision = toSafeVisionAnalysis(
    privateRows?.find((row) => row.item_id === foundItemId)?.vision_extraction
  );

  const lostReport: MatchItemReport = {
    id: lostItem.id,
    title: lostItem.title,
    category: lostItem.category,
    brand: lostItem.brand,
    color: lostItem.color,
    public_description: lostItem.public_description,
    hub_id: lostItem.hub_id,
    zone_id: lostItem.zone_id,
    occurred_at: lostItem.occurred_at,
    vision_analysis: lostVision,
  };

  const foundReport: MatchItemReport = {
    id: foundItem.id,
    title: foundItem.title,
    category: foundItem.category,
    brand: foundItem.brand,
    color: foundItem.color,
    public_description: foundItem.public_description,
    hub_id: foundItem.hub_id,
    zone_id: foundItem.zone_id,
    occurred_at: foundItem.occurred_at,
    vision_analysis: foundVision,
  };

  // 6. Invoke Spatial-Temporal Path Matcher.
  let matchResult: SpatialTemporalMatchResult;
  try {
    matchResult = await matchLostAndFoundItems({
      lostItem: lostReport,
      foundItem: foundReport,
    });
  } catch (error) {
    if (error instanceof SpatialTemporalError) {
      return errorResponse(400, error.message, "INVALID_MATCH_INPUT");
    }
    if (error instanceof GeminiConfigError) {
      return errorResponse(
        503,
        "Matching AI service is not configured.",
        "AI_CONFIG_ERROR"
      );
    }
    if (error instanceof GeminiJsonError) {
      return errorResponse(
        502,
        "Matching AI failed to produce a valid similarity assessment.",
        "AI_MATCHING_FAILED"
      );
    }
    return errorResponse(502, "Matching AI request failed.", "AI_MATCHING_FAILED");
  }

  if (
    matchResult.match_status !== "complete" ||
    matchResult.match_score === null ||
    matchResult.path_time_plausibility === null
  ) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INCOMPLETE_MATCH_DATA",
          message: matchResult.spatial_temporal_explanation,
        },
        match_status: matchResult.match_status,
        visual_similarity: matchResult.visual_similarity,
        path_time_plausibility: matchResult.path_time_plausibility,
      },
      { status: 422 }
    );
  }

  const matchingReasons: Json = {
    similarity_explanation: matchResult.similarity_explanation,
    spatial_temporal_explanation: matchResult.spatial_temporal_explanation,
    matching_attributes: matchResult.matching_attributes,
    conflicting_attributes: matchResult.conflicting_attributes,
    estimated_walking_minutes: matchResult.estimated_walking_minutes,
    time_difference_minutes: matchResult.time_difference_minutes,
  };

  // 7. Persist match in `public.matches`.
  const { data: insertedMatch, error: insertError } = await supabaseAdmin
    .from("matches")
    .insert({
      lost_item_id: lostItemId,
      found_item_id: foundItemId,
      visual_score: matchResult.visual_similarity,
      path_score: matchResult.path_time_plausibility,
      total_score: matchResult.match_score,
      matching_reasons: matchingReasons,
      status: "pending",
    })
    .select(
      "id, lost_item_id, found_item_id, visual_score, path_score, total_score, matching_reasons, status, created_at"
    )
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      const { data: racedMatch } = await supabaseAdmin
        .from("matches")
        .select(
          "id, lost_item_id, found_item_id, visual_score, path_score, total_score, matching_reasons, status, created_at"
        )
        .eq("lost_item_id", lostItemId)
        .eq("found_item_id", foundItemId)
        .maybeSingle();

      if (racedMatch) {
        return formatStoredMatchResponse(racedMatch, true);
      }
    }

    return errorResponse(500, "Failed to store match record.", "DATABASE_ERROR");
  }

  if (!insertedMatch) {
    return errorResponse(500, "Failed to store match record.", "DATABASE_ERROR");
  }

  return NextResponse.json(
    {
      success: true,
      already_exists: false,
      match_id: insertedMatch.id,
      lost_item_id: insertedMatch.lost_item_id,
      found_item_id: insertedMatch.found_item_id,
      status: insertedMatch.status,
      match_score: Number(insertedMatch.total_score),
      visual_similarity: Number(insertedMatch.visual_score),
      path_time_plausibility: Number(insertedMatch.path_score),
      estimated_walking_minutes: matchResult.estimated_walking_minutes,
      time_difference_minutes: matchResult.time_difference_minutes,
      summary: {
        similarity_explanation: matchResult.similarity_explanation,
        spatial_temporal_explanation: matchResult.spatial_temporal_explanation,
        matching_attributes: matchResult.matching_attributes,
        conflicting_attributes: matchResult.conflicting_attributes,
      },
    },
    { status: 201 }
  );
}
