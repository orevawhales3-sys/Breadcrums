import "server-only";

import type { Part } from "@google/genai";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_SIZE_BYTES,
  type AllowedImageMimeType,
} from "../../storage/images";
import {
  generateStructuredJson,
  type JsonSchema,
} from "../generate-json";

export interface ForensicVisionResult {
  category: string;
  object_name: string;
  description: string;
  primary_color: string;
  secondary_colors: string[];
  material: string;
  brand: string;
  model: string;
  distinct_marks: string[];
  public_description: string;
  confidence: number;
}

export type ForensicVisionErrorCode =
  | "SERVER_ONLY_VIOLATION"
  | "EMPTY_IMAGE"
  | "IMAGE_TOO_LARGE"
  | "UNSUPPORTED_MIME_TYPE";

export class ForensicVisionError extends Error {
  readonly code: ForensicVisionErrorCode;

  constructor(
    code: ForensicVisionErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "ForensicVisionError";
    this.code = code;
  }
}

export const FORENSIC_VISION_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "category",
    "object_name",
    "description",
    "primary_color",
    "secondary_colors",
    "material",
    "brand",
    "model",
    "distinct_marks",
    "public_description",
    "confidence",
  ],
  properties: {
    category: {
      type: "string",
      description: "Concise object category (e.g., electronics, bag, wallet, keys, bottle).",
    },
    object_name: {
      type: "string",
      description: "Recognizable object name based on visible evidence.",
    },
    description: {
      type: "string",
      description: "Factual visual description of the item as shown in the image.",
    },
    primary_color: {
      type: "string",
      description: "Dominant visible color of the item, or 'unknown' if unclear.",
    },
    secondary_colors: {
      type: "array",
      items: { type: "string" },
      description: "Other visible colors on the item; empty array if none.",
    },
    material: {
      type: "string",
      description: "Visible or cautiously inferred material; use 'unknown' when uncertain.",
    },
    brand: {
      type: "string",
      description: "Identifiable brand visible on the item, or 'unknown'.",
    },
    model: {
      type: "string",
      description: "Identifiable model visible on the item, or 'unknown'.",
    },
    distinct_marks: {
      type: "array",
      items: { type: "string" },
      description:
        "Distinctive visible characteristics for private verification (stickers, patterns, scratches, engravings, wear, or unusual features).",
    },
    public_description: {
      type: "string",
      description:
        "Short, generic, safe description for the public gallery that omits all distinctive private marks.",
    },
    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description: "Overall visual extraction confidence score between 0 and 1.",
    },
  },
};

const FORENSIC_VISION_SYSTEM_INSTRUCTION = [
  "You are the Forensic Vision Inspector for Breadcrumb, a Lost & Found verification system.",
  "Analyze the provided photograph of a lost or found item and return strictly valid JSON matching the schema.",
  "Follow these rules strictly:",
  "1. Describe only details directly supported by visual evidence in the image.",
  "2. Never invent or guess brands, models, materials, or identifying marks.",
  "3. Use \"unknown\" for any string field (such as material, brand, model, or primary_color) that cannot be determined from the image.",
  "4. Do not infer ownership, personal identity, demographics, or personal characteristics.",
  "5. Do not claim the image proves an item's ownership or identity.",
  "6. Keep public_description short, generic, and safe for a public gallery. Never include distinctive private marks, stickers, scratches, engravings, serial numbers, or unique damage in public_description.",
  "7. Extract useful distinctive visible marks into distinct_marks for private ownership verification only, without revealing them in public_description.",
].join("\n");

const FORENSIC_VISION_USER_PROMPT =
  "Inspect this item image and extract its structured visual attributes, private distinct_marks, and a generic public_description.";

function isAllowedImageMimeType(value: string): value is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === "string" && entry.trim().length > 0)
  );
}

export function isValidForensicVisionResult(
  data: unknown
): data is ForensicVisionResult {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }

  const record = data as Record<string, unknown>;

  return (
    isNonEmptyString(record.category) &&
    isNonEmptyString(record.object_name) &&
    isNonEmptyString(record.description) &&
    isNonEmptyString(record.primary_color) &&
    isStringArray(record.secondary_colors) &&
    isNonEmptyString(record.material) &&
    isNonEmptyString(record.brand) &&
    isNonEmptyString(record.model) &&
    isStringArray(record.distinct_marks) &&
    isNonEmptyString(record.public_description) &&
    typeof record.confidence === "number" &&
    Number.isFinite(record.confidence) &&
    record.confidence >= 0 &&
    record.confidence <= 1
  );
}

/**
 * Inspects an item photograph using Gemini structured JSON output.
 * Server-only; validates image size/MIME and returned schema without fallback data.
 */
export async function inspectItemImage(
  imageBuffer: Buffer | Uint8Array,
  mimeType: string
): Promise<ForensicVisionResult> {
  if (typeof window !== "undefined") {
    throw new ForensicVisionError(
      "SERVER_ONLY_VIOLATION",
      "inspectItemImage must only be called in a server environment."
    );
  }

  const buffer = Buffer.isBuffer(imageBuffer)
    ? imageBuffer
    : Buffer.from(imageBuffer);

  if (buffer.byteLength === 0) {
    throw new ForensicVisionError(
      "EMPTY_IMAGE",
      "Image buffer is empty and cannot be inspected."
    );
  }

  if (buffer.byteLength > MAX_IMAGE_SIZE_BYTES) {
    throw new ForensicVisionError(
      "IMAGE_TOO_LARGE",
      `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB.`
    );
  }

  const normalizedMimeType = mimeType.trim().toLowerCase();
  if (!isAllowedImageMimeType(normalizedMimeType)) {
    throw new ForensicVisionError(
      "UNSUPPORTED_MIME_TYPE",
      `Unsupported image MIME type "${mimeType}". Allowed types: JPEG, PNG, WEBP.`
    );
  }

  const imagePart: Part = {
    inlineData: {
      data: buffer.toString("base64"),
      mimeType: normalizedMimeType,
    },
  };

  return generateStructuredJson<ForensicVisionResult>({
    systemInstruction: FORENSIC_VISION_SYSTEM_INSTRUCTION,
    prompt: FORENSIC_VISION_USER_PROMPT,
    schema: FORENSIC_VISION_SCHEMA,
    parts: [imagePart],
    temperature: 0.1,
    validate: isValidForensicVisionResult,
  });
}
