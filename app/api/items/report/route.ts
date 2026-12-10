import { NextResponse } from "next/server";
import {
  GuestSessionConfigError,
  GuestSessionCsrfError,
  assertSameOriginRequest,
  getGuestSessionFromCookies,
} from "../../../../lib/auth/guest-session";
import { isValidHubId, isValidZoneForHub } from "../../../../lib/hubs";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ImageUploadError,
  MAX_IMAGE_SIZE_BYTES,
  PREVIEWS_BUCKET,
  deleteItemImages,
  uploadItemImage,
} from "../../../../lib/storage/images";
import { createSupabaseAdminClient } from "../../../../lib/supabase/admin";
import type { ItemKind, UploadedItemImages } from "../../../../lib/types";

export const runtime = "nodejs";

const MAX_TITLE_LENGTH = 160;
const MAX_CATEGORY_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_OPTIONAL_ATTR_LENGTH = 80;
const MAX_CONTACT_NAME_LENGTH = 120;
const MAX_CONTACT_EMAIL_LENGTH = 254;
const FUTURE_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function readTrimmedFormString(
  formData: FormData,
  key: string
): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isAllowedImageMime(mimeType: string): boolean {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(
    mimeType.trim().toLowerCase()
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  // 1. Validate same-origin CSRF protection and require an already-initialized
  // signed guest session cookie so writes can never race with bootstrap cookie minting.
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
    return errorResponse(
      500,
      "Unable to verify guest session.",
      "SESSION_ERROR"
    );
  }

  if (!guestId) {
    return errorResponse(
      401,
      "Guest session is not initialized or has expired. Please reload the dashboard and try again.",
      "GUEST_SESSION_REQUIRED"
    );
  }

  // 2. Parse multipart/form-data payload.
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return errorResponse(
      400,
      "Request must use multipart/form-data.",
      "INVALID_CONTENT_TYPE"
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse(
      400,
      "Unable to parse multipart/form-data request body.",
      "INVALID_FORM_DATA"
    );
  }

  // 3. Validate required fields (never trust any form-supplied user_id).
  const rawKind = readTrimmedFormString(formData, "kind")?.toLowerCase();
  if (rawKind !== "lost" && rawKind !== "found") {
    return errorResponse(
      400,
      "Field 'kind' must be either 'lost' or 'found'.",
      "INVALID_KIND"
    );
  }
  const kind: ItemKind = rawKind;

  const title = readTrimmedFormString(formData, "title");
  if (!title || title.length > MAX_TITLE_LENGTH) {
    return errorResponse(
      400,
      `Field 'title' is required and must be at most ${MAX_TITLE_LENGTH} characters.`,
      "INVALID_TITLE"
    );
  }

  const description = readTrimmedFormString(formData, "description");
  if (!description || description.length > MAX_DESCRIPTION_LENGTH) {
    return errorResponse(
      400,
      `Field 'description' is required and must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
      "INVALID_DESCRIPTION"
    );
  }

  const category = readTrimmedFormString(formData, "category");
  if (!category || category.length > MAX_CATEGORY_LENGTH) {
    return errorResponse(
      400,
      `Field 'category' is required and must be at most ${MAX_CATEGORY_LENGTH} characters.`,
      "INVALID_CATEGORY"
    );
  }

  const hubId = readTrimmedFormString(formData, "hub_id");
  if (!hubId || !isValidHubId(hubId)) {
    return errorResponse(
      400,
      "Field 'hub_id' is missing or not a valid configured hub.",
      "INVALID_HUB"
    );
  }

  const zoneId = readTrimmedFormString(formData, "zone_id");
  if (!zoneId || !isValidZoneForHub(hubId, zoneId)) {
    return errorResponse(
      400,
      "Field 'zone_id' is missing or not a valid zone for the selected hub.",
      "INVALID_ZONE"
    );
  }

  const occurredAtRaw = readTrimmedFormString(formData, "occurred_at");
  if (!occurredAtRaw) {
    return errorResponse(
      400,
      "Field 'occurred_at' is required.",
      "INVALID_TIMESTAMP"
    );
  }

  const occurredAtDate = new Date(occurredAtRaw);
  const occurredAtMs = occurredAtDate.getTime();
  if (!Number.isFinite(occurredAtMs)) {
    return errorResponse(
      400,
      "Field 'occurred_at' must be a valid ISO timestamp.",
      "INVALID_TIMESTAMP"
    );
  }

  if (occurredAtMs > Date.now() + FUTURE_CLOCK_SKEW_TOLERANCE_MS) {
    return errorResponse(
      400,
      "Field 'occurred_at' cannot be in the future.",
      "INVALID_TIMESTAMP"
    );
  }
  const occurredAtIso = occurredAtDate.toISOString();

  const brand = readTrimmedFormString(formData, "brand");
  if (brand && brand.length > MAX_OPTIONAL_ATTR_LENGTH) {
    return errorResponse(
      400,
      `Field 'brand' must be at most ${MAX_OPTIONAL_ATTR_LENGTH} characters.`,
      "INVALID_BRAND"
    );
  }

  const color = readTrimmedFormString(formData, "color");
  if (color && color.length > MAX_OPTIONAL_ATTR_LENGTH) {
    return errorResponse(
      400,
      `Field 'color' must be at most ${MAX_OPTIONAL_ATTR_LENGTH} characters.`,
      "INVALID_COLOR"
    );
  }

  const contactName = readTrimmedFormString(formData, "contact_name");
  if (!contactName || contactName.length > MAX_CONTACT_NAME_LENGTH) {
    return errorResponse(
      400,
      `Field 'contact_name' is required and must be at most ${MAX_CONTACT_NAME_LENGTH} characters.`,
      "MISSING_CONTACT_INFO"
    );
  }

  const contactEmail = readTrimmedFormString(formData, "contact_email");
  if (
    !contactEmail ||
    contactEmail.length > MAX_CONTACT_EMAIL_LENGTH ||
    !EMAIL_PATTERN.test(contactEmail)
  ) {
    return errorResponse(
      400,
      "A valid 'contact_email' is required to store private report details.",
      "MISSING_CONTACT_INFO"
    );
  }

  // 4. Validate uploaded image file.
  const imageEntry = formData.get("image");
  if (
    !imageEntry ||
    typeof imageEntry === "string" ||
    !(imageEntry instanceof Blob)
  ) {
    return errorResponse(
      400,
      "Field 'image' must be an uploaded image file.",
      "MISSING_IMAGE"
    );
  }

  if (imageEntry.size === 0) {
    return errorResponse(
      400,
      "Uploaded image file is empty.",
      "EMPTY_IMAGE"
    );
  }

  if (imageEntry.size > MAX_IMAGE_SIZE_BYTES) {
    return errorResponse(
      413,
      `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB.`,
      "IMAGE_TOO_LARGE"
    );
  }

  if (imageEntry.type && !isAllowedImageMime(imageEntry.type)) {
    return errorResponse(
      415,
      "Unsupported image type. Allowed formats: JPEG, PNG, and WEBP.",
      "UNSUPPORTED_IMAGE_TYPE"
    );
  }

  // 5. Process & upload original (private) and blurred WEBP preview (public).
  let uploaded: UploadedItemImages;
  try {
    uploaded = await uploadItemImage({
      file: imageEntry,
      mimeType: imageEntry.type || undefined,
      folder: `items/${guestId}`,
    });
  } catch (error) {
    if (error instanceof ImageUploadError) {
      if (error.code === "EMPTY_FILE") {
        return errorResponse(400, "Uploaded image file is empty.", "EMPTY_IMAGE");
      }
      if (error.code === "FILE_TOO_LARGE") {
        return errorResponse(
          413,
          `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB.`,
          "IMAGE_TOO_LARGE"
        );
      }
      if (error.code === "UNSUPPORTED_FORMAT") {
        return errorResponse(
          415,
          "Unsupported or invalid image file. Allowed formats: JPEG, PNG, and WEBP.",
          "UNSUPPORTED_IMAGE_TYPE"
        );
      }
    }

    return errorResponse(
      500,
      "Failed to process and store uploaded image.",
      "IMAGE_STORAGE_ERROR"
    );
  }

  // 6. Persist item and private details in Supabase; roll back storage/rows on failure.
  let supabaseAdmin: ReturnType<typeof createSupabaseAdminClient>;
  try {
    supabaseAdmin = createSupabaseAdminClient();
  } catch {
    await deleteItemImages(uploaded).catch(() => undefined);
    return errorResponse(
      500,
      "Storage and database service is not properly configured.",
      "SERVER_CONFIG_ERROR"
    );
  }

  const { data: insertedItem, error: itemInsertError } = await supabaseAdmin
    .from("items")
    .insert({
      user_id: guestId,
      kind,
      title,
      category,
      brand,
      color,
      public_description: description,
      hub_id: hubId,
      zone_id: zoneId,
      occurred_at: occurredAtIso,
      preview_image_path: uploaded.previewPath,
      status: "active",
    })
    .select("id, kind, status, public_description, preview_image_path")
    .single();

  if (itemInsertError || !insertedItem) {
    await deleteItemImages(uploaded).catch(() => undefined);
    return errorResponse(
      500,
      "Failed to save item report.",
      "DATABASE_INSERT_ERROR"
    );
  }

  const { error: privateInsertError } = await supabaseAdmin
    .from("item_private_details")
    .insert({
      item_id: insertedItem.id,
      original_image_path: uploaded.originalPath,
      private_identifying_details: {},
      vision_extraction: null,
      contact_name: contactName,
      contact_email: contactEmail,
    });

  if (privateInsertError) {
    await Promise.all([
      supabaseAdmin.from("items").delete().eq("id", insertedItem.id),
      deleteItemImages(uploaded),
    ]).catch(() => undefined);

    return errorResponse(
      500,
      "Failed to save private item details.",
      "DATABASE_INSERT_ERROR"
    );
  }

  // 7. Return safe HTTP 201 response (never expose original_image_path or private details).
  const previewUrl = insertedItem.preview_image_path
    ? supabaseAdmin.storage
        .from(PREVIEWS_BUCKET)
        .getPublicUrl(insertedItem.preview_image_path).data.publicUrl
    : null;

  return NextResponse.json(
    {
      success: true,
      item_id: insertedItem.id,
      kind: insertedItem.kind,
      status: insertedItem.status,
      public_description: insertedItem.public_description,
      preview_url: previewUrl,
    },
    { status: 201 }
  );
}
