import { NextResponse } from "next/server";
import {
  ForensicVisionError,
  inspectItemImage,
  isValidForensicVisionResult,
  type ForensicVisionResult,
} from "../../../../../lib/ai/agents/forensic-vision";
import { GeminiConfigError } from "../../../../../lib/ai/gemini";
import { GeminiJsonError } from "../../../../../lib/ai/generate-json";
import {
  GuestSessionConfigError,
  GuestSessionCsrfError,
  assertSameOriginRequest,
  getGuestSessionFromCookies,
} from "../../../../../lib/auth/guest-session";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ORIGINALS_BUCKET,
  type AllowedImageMimeType,
} from "../../../../../lib/storage/images";
import { createSupabaseAdminClient } from "../../../../../lib/supabase/admin";
import type { Database, Json } from "../../../../../lib/types";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PublicVisionSummary {
  category: string;
  object_name: string;
  primary_color: string;
  secondary_colors: string[];
  material: string;
  brand: string;
  model: string;
  public_description: string;
  confidence: number;
}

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

function isAllowedImageMime(value: string): value is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

function resolveMimeType(
  blobType: string | undefined,
  storagePath: string
): AllowedImageMimeType | null {
  const normalizedBlobType = blobType?.trim().toLowerCase() ?? "";
  if (isAllowedImageMime(normalizedBlobType)) {
    return normalizedBlobType;
  }

  const lowerPath = storagePath.trim().toLowerCase();
  if (lowerPath.endsWith(".jpg") || lowerPath.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lowerPath.endsWith(".png")) {
    return "image/png";
  }
  if (lowerPath.endsWith(".webp")) {
    return "image/webp";
  }

  return null;
}

function normalizeForLeakCheck(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function doesPublicDescriptionLeakMarks(
  publicDescription: string,
  distinctMarks: string[]
): boolean {
  const descNorm = normalizeForLeakCheck(publicDescription);
  if (!descNorm) {
    return true;
  }

  for (const mark of distinctMarks) {
    const markNorm = normalizeForLeakCheck(mark);
    if (markNorm.length >= 4 && descNorm.includes(markNorm)) {
      return true;
    }
  }

  return false;
}

function toPublicVisionSummary(
  vision: ForensicVisionResult,
  safePublicDescription: string
): PublicVisionSummary {
  // Intentionally omits `distinct_marks` and detailed private `description`.
  return {
    category: vision.category,
    object_name: vision.object_name,
    primary_color: vision.primary_color,
    secondary_colors: vision.secondary_colors,
    material: vision.material,
    brand: vision.brand,
    model: vision.model,
    public_description: safePublicDescription,
    confidence: vision.confidence,
  };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ itemId: string }> }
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

  // 2. Validate itemId path parameter.
  const { itemId: rawItemId } = await context.params;
  const itemId = rawItemId?.trim() ?? "";
  if (!UUID_PATTERN.test(itemId)) {
    return errorResponse(400, "Invalid item ID format.", "INVALID_ITEM_ID");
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

  // 3. Load item and verify ownership against verified guestId.
  const { data: item, error: itemError } = await supabaseAdmin
    .from("items")
    .select("id, user_id, brand, color, public_description")
    .eq("id", itemId)
    .maybeSingle();

  if (itemError) {
    return errorResponse(500, "Failed to load item record.", "DATABASE_ERROR");
  }

  if (!item) {
    return errorResponse(404, "Item not found.", "ITEM_NOT_FOUND");
  }

  if (item.user_id !== guestId) {
    return errorResponse(
      403,
      "You are not authorized to analyze this item.",
      "FORBIDDEN"
    );
  }

  // 4. Load private details and avoid duplicate analysis if already completed.
  const { data: privateDetails, error: privateError } = await supabaseAdmin
    .from("item_private_details")
    .select(
      "item_id, original_image_path, private_identifying_details, vision_extraction"
    )
    .eq("item_id", itemId)
    .maybeSingle();

  if (privateError) {
    return errorResponse(
      500,
      "Failed to load private item details.",
      "DATABASE_ERROR"
    );
  }

  if (!privateDetails) {
    return errorResponse(
      404,
      "Private item details not found for this item.",
      "PRIVATE_DETAILS_NOT_FOUND"
    );
  }

  if (
    privateDetails.vision_extraction !== null &&
    isValidForensicVisionResult(privateDetails.vision_extraction)
  ) {
    return NextResponse.json(
      {
        success: true,
        item_id: item.id,
        already_analyzed: true,
        analysis: toPublicVisionSummary(
          privateDetails.vision_extraction,
          item.public_description
        ),
      },
      { status: 200 }
    );
  }

  if (!privateDetails.original_image_path) {
    return errorResponse(
      404,
      "No original image is stored for this item.",
      "IMAGE_NOT_FOUND"
    );
  }

  // 5. Download original image from private `item-originals` bucket.
  const { data: imageBlob, error: downloadError } = await supabaseAdmin.storage
    .from(ORIGINALS_BUCKET)
    .download(privateDetails.original_image_path);

  if (downloadError || !imageBlob) {
    return errorResponse(
      404,
      "Original item image could not be retrieved from private storage.",
      "IMAGE_DOWNLOAD_FAILED"
    );
  }

  const mimeType = resolveMimeType(
    imageBlob.type,
    privateDetails.original_image_path
  );
  if (!mimeType) {
    return errorResponse(
      415,
      "Stored original image has an unsupported format.",
      "UNSUPPORTED_IMAGE_TYPE"
    );
  }

  const imageBuffer = Buffer.from(await imageBlob.arrayBuffer());

  // 6. Run Forensic Vision Inspector via existing server-only agent.
  let visionResult: ForensicVisionResult;
  try {
    visionResult = await inspectItemImage(imageBuffer, mimeType);
  } catch (error) {
    if (error instanceof ForensicVisionError) {
      if (error.code === "IMAGE_TOO_LARGE") {
        return errorResponse(
          413,
          "Stored image exceeds maximum analysis size.",
          "IMAGE_TOO_LARGE"
        );
      }
      if (error.code === "UNSUPPORTED_MIME_TYPE") {
        return errorResponse(
          415,
          "Stored image format is not supported for vision analysis.",
          "UNSUPPORTED_IMAGE_TYPE"
        );
      }
      return errorResponse(
        400,
        "Stored image is invalid for vision analysis.",
        "INVALID_IMAGE"
      );
    }

    if (error instanceof GeminiConfigError) {
      return errorResponse(
        503,
        "Vision analysis service is not configured.",
        "AI_CONFIG_ERROR"
      );
    }

    if (error instanceof GeminiJsonError) {
      return errorResponse(
        502,
        "Vision analysis failed to produce a valid structured result.",
        "AI_ANALYSIS_FAILED"
      );
    }

    return errorResponse(
      502,
      "Vision analysis failed.",
      "AI_ANALYSIS_FAILED"
    );
  }

  // 7. Persist full analysis and distinct_marks privately in `item_private_details`.
  const existingPrivateMap =
    typeof privateDetails.private_identifying_details === "object" &&
    privateDetails.private_identifying_details !== null &&
    !Array.isArray(privateDetails.private_identifying_details)
      ? (privateDetails.private_identifying_details as Record<string, Json | undefined>)
      : {};

  const updatedPrivateDetails: Json = {
    ...existingPrivateMap,
    distinct_marks: visionResult.distinct_marks,
  };

  const { data: updatedPrivate, error: updatePrivateError } = await supabaseAdmin
    .from("item_private_details")
    .update({
      vision_extraction: visionResult as unknown as Json,
      private_identifying_details: updatedPrivateDetails,
    })
    .eq("item_id", item.id)
    .is("vision_extraction", null)
    .select("item_id, vision_extraction")
    .maybeSingle();

  if (updatePrivateError) {
    return errorResponse(
      500,
      "Failed to store vision analysis.",
      "DATABASE_UPDATE_ERROR"
    );
  }

  if (!updatedPrivate) {
    const { data: latestPrivate } = await supabaseAdmin
      .from("item_private_details")
      .select("vision_extraction")
      .eq("item_id", item.id)
      .maybeSingle();

    if (
      latestPrivate?.vision_extraction &&
      isValidForensicVisionResult(latestPrivate.vision_extraction)
    ) {
      return NextResponse.json(
        {
          success: true,
          item_id: item.id,
          already_analyzed: true,
          analysis: toPublicVisionSummary(
            latestPrivate.vision_extraction,
            item.public_description
          ),
        },
        { status: 200 }
      );
    }

    return errorResponse(
      409,
      "Item analysis was updated concurrently.",
      "CONCURRENT_UPDATE_CONFLICT"
    );
  }

  // 8. Update only safe public fields on `items` if no private marks leak into public_description.
  const safePublicDescription = doesPublicDescriptionLeakMarks(
    visionResult.public_description,
    visionResult.distinct_marks
  )
    ? item.public_description
    : visionResult.public_description.trim();

  const itemUpdates: Database["public"]["Tables"]["items"]["Update"] = {};
  if (safePublicDescription !== item.public_description) {
    itemUpdates.public_description = safePublicDescription;
  }
  if (
    !item.brand &&
    visionResult.brand.trim().toLowerCase() !== "unknown"
  ) {
    itemUpdates.brand = visionResult.brand.trim().slice(0, 80);
  }
  if (
    !item.color &&
    visionResult.primary_color.trim().toLowerCase() !== "unknown"
  ) {
    itemUpdates.color = visionResult.primary_color.trim().slice(0, 80);
  }

  if (Object.keys(itemUpdates).length > 0) {
    await supabaseAdmin
      .from("items")
      .update(itemUpdates)
      .eq("id", item.id)
      .eq("user_id", guestId);
  }

  return NextResponse.json(
    {
      success: true,
      item_id: item.id,
      already_analyzed: false,
      analysis: toPublicVisionSummary(visionResult, safePublicDescription),
    },
    { status: 200 }
  );
}
