import "server-only";

import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createSupabaseAdminClient } from "../supabase/admin";
import type { UploadedItemImages } from "../types";

export const ORIGINALS_BUCKET = "item-originals";
export const PREVIEWS_BUCKET = "item-previews";
export const MAX_IMAGE_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

const FORMAT_TO_MIME_AND_EXT: Record<
  string,
  { mimeType: AllowedImageMimeType; extension: "jpg" | "png" | "webp" }
> = {
  jpeg: { mimeType: "image/jpeg", extension: "jpg" },
  jpg: { mimeType: "image/jpeg", extension: "jpg" },
  png: { mimeType: "image/png", extension: "png" },
  webp: { mimeType: "image/webp", extension: "webp" },
};

export type ImageUploadErrorCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_FORMAT"
  | "PROCESSING_FAILED"
  | "ORIGINAL_UPLOAD_FAILED"
  | "PREVIEW_UPLOAD_FAILED";

export class ImageUploadError extends Error {
  readonly code: ImageUploadErrorCode;

  constructor(code: ImageUploadErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ImageUploadError";
    this.code = code;
  }
}

export interface UploadItemImageInput {
  file: Buffer | Uint8Array | ArrayBuffer | Blob;
  mimeType?: string;
  folder?: string;
}

async function toBuffer(
  file: Buffer | Uint8Array | ArrayBuffer | Blob
): Promise<Buffer> {
  if (Buffer.isBuffer(file)) {
    return file;
  }
  if (file instanceof Uint8Array) {
    return Buffer.from(file);
  }
  if (file instanceof ArrayBuffer) {
    return Buffer.from(file);
  }
  const arrayBuffer = await file.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

function sanitizeFolder(folder?: string): string {
  const cleaned = (folder ?? "items")
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\/+|\/+$/g, "");

  return cleaned.length > 0 ? cleaned : "items";
}

function isAllowedMimeType(mimeType: string): mimeType is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

async function encodeNormalizedOriginal(
  buffer: Buffer,
  extension: "jpg" | "png" | "webp"
): Promise<Buffer> {
  const pipeline = sharp(buffer).rotate().resize({
    width: 1600,
    height: 1600,
    fit: "inside",
    withoutEnlargement: true,
  });

  if (extension === "jpg") {
    return pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  }
  if (extension === "png") {
    return pipeline.png({ compressionLevel: 8 }).toBuffer();
  }
  return pipeline.webp({ quality: 88 }).toBuffer();
}

async function encodeBlurredPreview(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer)
    .rotate()
    .resize({
      width: 640,
      height: 640,
      fit: "inside",
      withoutEnlargement: true,
    })
    .blur(24)
    .webp({ quality: 68 })
    .toBuffer();
}

/**
 * Validates, resizes, and blurs an item image, uploading the original to the
 * private `item-originals` bucket and the blurred WEBP preview to the public
 * `item-previews` bucket. Returns storage paths only.
 */
export async function uploadItemImage(
  input: UploadItemImageInput
): Promise<UploadedItemImages> {
  const rawBuffer = await toBuffer(input.file);

  if (rawBuffer.byteLength === 0) {
    throw new ImageUploadError("EMPTY_FILE", "Uploaded image file is empty.");
  }

  if (rawBuffer.byteLength > MAX_IMAGE_SIZE_BYTES) {
    throw new ImageUploadError(
      "FILE_TOO_LARGE",
      `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB.`
    );
  }

  const normalizedDeclaredMime = input.mimeType?.trim().toLowerCase();
  if (normalizedDeclaredMime && !isAllowedMimeType(normalizedDeclaredMime)) {
    throw new ImageUploadError(
      "UNSUPPORTED_FORMAT",
      `Unsupported image MIME type "${input.mimeType}". Allowed types: JPEG, PNG, WEBP.`
    );
  }

  let detectedFormat: string | undefined;
  try {
    const metadata = await sharp(rawBuffer).metadata();
    detectedFormat = metadata.format?.toLowerCase();
  } catch (error) {
    throw new ImageUploadError(
      "UNSUPPORTED_FORMAT",
      "Unable to decode uploaded image. Only valid JPEG, PNG, and WEBP images are supported.",
      { cause: error }
    );
  }

  const formatInfo = detectedFormat
    ? FORMAT_TO_MIME_AND_EXT[detectedFormat]
    : undefined;

  if (!formatInfo) {
    throw new ImageUploadError(
      "UNSUPPORTED_FORMAT",
      `Unsupported image format "${detectedFormat ?? "unknown"}". Allowed formats: JPEG, PNG, WEBP.`
    );
  }

  let originalBuffer: Buffer;
  let previewBuffer: Buffer;

  try {
    [originalBuffer, previewBuffer] = await Promise.all([
      encodeNormalizedOriginal(rawBuffer, formatInfo.extension),
      encodeBlurredPreview(rawBuffer),
    ]);
  } catch (error) {
    throw new ImageUploadError(
      "PROCESSING_FAILED",
      "Failed to process and generate blurred preview for the uploaded image.",
      { cause: error }
    );
  }

  const uuid = randomUUID();
  const folder = sanitizeFolder(input.folder);
  const originalPath = `${folder}/${uuid}.${formatInfo.extension}`;
  const previewPath = `${folder}/${uuid}-preview.webp`;

  const supabase = createSupabaseAdminClient();

  const { error: originalError } = await supabase.storage
    .from(ORIGINALS_BUCKET)
    .upload(originalPath, originalBuffer, {
      contentType: formatInfo.mimeType,
      upsert: false,
    });

  if (originalError) {
    throw new ImageUploadError(
      "ORIGINAL_UPLOAD_FAILED",
      `Failed to upload original image to private storage: ${originalError.message}`,
      { cause: originalError }
    );
  }

  const { error: previewError } = await supabase.storage
    .from(PREVIEWS_BUCKET)
    .upload(previewPath, previewBuffer, {
      contentType: "image/webp",
      upsert: false,
    });

  if (previewError) {
    // Clean up the private original if the public preview upload fails.
    await supabase.storage
      .from(ORIGINALS_BUCKET)
      .remove([originalPath])
      .catch(() => undefined);

    throw new ImageUploadError(
      "PREVIEW_UPLOAD_FAILED",
      `Failed to upload blurred preview image: ${previewError.message}`,
      { cause: previewError }
    );
  }

  return {
    originalPath,
    previewPath,
  };
}

/**
 * Removes an item's original and preview images from their respective buckets.
 */
export async function deleteItemImages(paths: {
  originalPath?: string | null;
  previewPath?: string | null;
}): Promise<void> {
  const supabase = createSupabaseAdminClient();
  const tasks: Promise<unknown>[] = [];

  if (paths.originalPath) {
    tasks.push(
      supabase.storage.from(ORIGINALS_BUCKET).remove([paths.originalPath])
    );
  }

  if (paths.previewPath) {
    tasks.push(
      supabase.storage.from(PREVIEWS_BUCKET).remove([paths.previewPath])
    );
  }

  await Promise.all(tasks);
}
