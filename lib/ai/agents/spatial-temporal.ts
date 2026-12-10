import "server-only";

import {
  getHubById,
  getTransitMinutes,
  getZoneById,
  isValidHubId,
  isValidZoneForHub,
} from "../../hubs";
import type { HubId } from "../../types";
import {
  generateStructuredJson,
  type JsonSchema,
} from "../generate-json";
import type { ForensicVisionResult } from "./forensic-vision";

export interface MatchItemReport {
  id?: string;
  title: string;
  category: string;
  brand?: string | null;
  color?: string | null;
  public_description: string;
  hub_id?: HubId | string | null;
  zone_id?: string | null;
  occurred_at?: string | Date | null;
  vision_analysis?: ForensicVisionResult | null;
}

export interface MatchLostAndFoundInput {
  lostItem: MatchItemReport;
  foundItem: MatchItemReport;
  now?: string | Date;
}

export interface VisualSimilarityAssessment {
  visual_similarity: number;
  similarity_explanation: string;
  matching_attributes: string[];
  conflicting_attributes: string[];
}

export interface SpatialTemporalAssessment {
  same_hub: boolean | null;
  zones_connected: boolean | null;
  path_time_plausibility: number | null;
  estimated_walking_minutes: number | null;
  time_difference_minutes: number | null;
  spatial_temporal_explanation: string;
  is_complete: boolean;
}

export type MatchResultStatus = "complete" | "incomplete";

export interface SpatialTemporalMatchResult {
  match_score: number | null;
  match_status: MatchResultStatus;
  visual_similarity: number;
  similarity_explanation: string;
  matching_attributes: string[];
  conflicting_attributes: string[];
  path_time_plausibility: number | null;
  estimated_walking_minutes: number | null;
  time_difference_minutes: number | null;
  spatial_temporal_explanation: string;
}

export type SpatialTemporalErrorCode =
  | "SERVER_ONLY_VIOLATION"
  | "INVALID_INPUT";

export class SpatialTemporalError extends Error {
  readonly code: SpatialTemporalErrorCode;

  constructor(
    code: SpatialTemporalErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "SpatialTemporalError";
    this.code = code;
  }
}

const VISUAL_SIMILARITY_WEIGHT = 0.6;
const PATH_TIME_WEIGHT = 0.4;
const FUTURE_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

export const VISUAL_SIMILARITY_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "visual_similarity",
    "similarity_explanation",
    "matching_attributes",
    "conflicting_attributes",
  ],
  properties: {
    visual_similarity: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description:
        "Evidence-based similarity score between 0 and 1 indicating how plausibly both reports describe the same kind of object.",
    },
    similarity_explanation: {
      type: "string",
      description: "Concise evidence-based explanation of the visual/text comparison.",
    },
    matching_attributes: {
      type: "array",
      items: { type: "string" },
      description: "List of supported matching characteristics between both reports.",
    },
    conflicting_attributes: {
      type: "array",
      items: { type: "string" },
      description:
        "List of meaningful contradictions where both reports explicitly state incompatible details.",
    },
  },
};

const VISUAL_SIMILARITY_SYSTEM_INSTRUCTION = [
  "You are the Visual & Text Similarity Assessor for Breadcrumb, a Lost & Found matching system.",
  "Compare a lost-item report against a found-item report and any available visual analysis to assess whether they plausibly refer to the same kind of object.",
  "Follow these rules strictly:",
  "1. Compare category, object type, colors, material, brand, model, and factual descriptions when available.",
  "2. Missing or 'unknown' information on either side must NOT be treated as a contradiction.",
  "3. Do not invent attributes that are not explicitly present in the input.",
  "4. Do not use private ownership-verification answers or private identifying marks as matching evidence.",
  "5. Do not claim that a possible match establishes ownership.",
  "6. Return strictly valid JSON matching the schema with visual_similarity between 0 and 1.",
].join("\n");

function roundScore(value: number): number {
  if (!Number.isFinite(value)) {
    throw new SpatialTemporalError(
      "INVALID_INPUT",
      "Computed score must be a finite number."
    );
  }
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 10000) / 10000;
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

export function isValidVisualSimilarityAssessment(
  data: unknown
): data is VisualSimilarityAssessment {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }

  const record = data as Record<string, unknown>;

  return (
    typeof record.visual_similarity === "number" &&
    Number.isFinite(record.visual_similarity) &&
    record.visual_similarity >= 0 &&
    record.visual_similarity <= 1 &&
    isNonEmptyString(record.similarity_explanation) &&
    isStringArray(record.matching_attributes) &&
    isStringArray(record.conflicting_attributes)
  );
}

function sanitizeVisionForMatching(
  vision: ForensicVisionResult | null | undefined
): Record<string, unknown> | null {
  if (!vision) {
    return null;
  }

  // Intentionally omit `distinct_marks` so private verification details
  // are never used as matching evidence.
  return {
    category: vision.category,
    object_name: vision.object_name,
    description: vision.description,
    primary_color: vision.primary_color,
    secondary_colors: vision.secondary_colors,
    material: vision.material,
    brand: vision.brand,
    model: vision.model,
    public_description: vision.public_description,
    confidence: vision.confidence,
  };
}

function parseTimestampMs(value: string | Date | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

function computeProximityFactor(walkingMinutes: number): number {
  if (walkingMinutes === 0) {
    return 1.0;
  }
  if (walkingMinutes <= 4) {
    return 0.95;
  }
  if (walkingMinutes <= 7) {
    return 0.85;
  }
  return 0.75;
}

function computeTimeDecayFactor(elapsedMinutes: number): number {
  if (elapsedMinutes <= 120) {
    return 1.0;
  }
  if (elapsedMinutes <= 720) {
    return 0.9;
  }
  if (elapsedMinutes <= 2880) {
    return 0.75;
  }
  if (elapsedMinutes <= 10080) {
    return 0.55;
  }
  return 0.35;
}

/**
 * Deterministic spatial-temporal plausibility calculation using only the static
 * hub zone graph in `lib/hubs.ts` and report timestamps.
 */
export function evaluateSpatialTemporalPlausibility(
  lostItem: MatchItemReport,
  foundItem: MatchItemReport,
  referenceNow: Date = new Date()
): SpatialTemporalAssessment {
  const lostHubRaw = lostItem.hub_id?.trim() ?? "";
  const foundHubRaw = foundItem.hub_id?.trim() ?? "";
  const lostZoneRaw = lostItem.zone_id?.trim() ?? "";
  const foundZoneRaw = foundItem.zone_id?.trim() ?? "";

  if (!lostHubRaw || !foundHubRaw || !lostZoneRaw || !foundZoneRaw) {
    return {
      same_hub: null,
      zones_connected: null,
      path_time_plausibility: null,
      estimated_walking_minutes: null,
      time_difference_minutes: null,
      spatial_temporal_explanation:
        "Spatial-temporal plausibility is unknown because one or more hub or zone identifiers are missing.",
      is_complete: false,
    };
  }

  if (!isValidHubId(lostHubRaw) || !isValidHubId(foundHubRaw)) {
    return {
      same_hub: null,
      zones_connected: null,
      path_time_plausibility: null,
      estimated_walking_minutes: null,
      time_difference_minutes: null,
      spatial_temporal_explanation:
        "Spatial-temporal plausibility is unknown because one or more hub identifiers are not recognized in the configured hub graph.",
      is_complete: false,
    };
  }

  if (
    !isValidZoneForHub(lostHubRaw, lostZoneRaw) ||
    !isValidZoneForHub(foundHubRaw, foundZoneRaw)
  ) {
    return {
      same_hub: lostHubRaw === foundHubRaw,
      zones_connected: null,
      path_time_plausibility: null,
      estimated_walking_minutes: null,
      time_difference_minutes: null,
      spatial_temporal_explanation:
        "Spatial-temporal plausibility is unknown because one or more reported zones do not exist in their respective hubs.",
      is_complete: false,
    };
  }

  const lostMs = parseTimestampMs(lostItem.occurred_at);
  const foundMs = parseTimestampMs(foundItem.occurred_at);
  const nowMs = referenceNow.getTime();

  const hasValidTimestamps =
    lostMs !== null &&
    foundMs !== null &&
    lostMs <= nowMs + FUTURE_CLOCK_SKEW_TOLERANCE_MS &&
    foundMs <= nowMs + FUTURE_CLOCK_SKEW_TOLERANCE_MS;

  const timeDifferenceMinutes =
    hasValidTimestamps
      ? Math.round(((foundMs - lostMs) / 60000) * 100) / 100
      : null;

  if (!hasValidTimestamps || timeDifferenceMinutes === null) {
    return {
      same_hub: lostHubRaw === foundHubRaw,
      zones_connected: null,
      path_time_plausibility: null,
      estimated_walking_minutes: null,
      time_difference_minutes: null,
      spatial_temporal_explanation:
        "Spatial-temporal plausibility is unknown because one or both report timestamps are missing, invalid, or in the future.",
      is_complete: false,
    };
  }

  if (lostHubRaw !== foundHubRaw) {
    const lostHubName = getHubById(lostHubRaw).name;
    const foundHubName = getHubById(foundHubRaw).name;
    return {
      same_hub: false,
      zones_connected: false,
      path_time_plausibility: 0,
      estimated_walking_minutes: null,
      time_difference_minutes: timeDifferenceMinutes,
      spatial_temporal_explanation: `Reports belong to different hubs (${lostHubName} vs. ${foundHubName}), which are not connected in the static hub graph.`,
      is_complete: true,
    };
  }

  const walkingMinutes = getTransitMinutes(lostHubRaw, lostZoneRaw, foundZoneRaw);
  const lostZoneName = getZoneById(lostHubRaw, lostZoneRaw)?.name ?? lostZoneRaw;
  const foundZoneName = getZoneById(foundHubRaw, foundZoneRaw)?.name ?? foundZoneRaw;

  if (walkingMinutes === null) {
    return {
      same_hub: true,
      zones_connected: false,
      path_time_plausibility: 0,
      estimated_walking_minutes: null,
      time_difference_minutes: timeDifferenceMinutes,
      spatial_temporal_explanation: `Zones ${lostZoneName} and ${foundZoneName} are not connected in the hub transit graph.`,
      is_complete: true,
    };
  }

  let plausibility: number;
  let explanation: string;

  if (timeDifferenceMinutes < 0) {
    const minutesBefore = Math.abs(timeDifferenceMinutes);
    if (walkingMinutes === 0 && minutesBefore <= 5) {
      plausibility = 0.25;
      explanation = `Found report is ${minutesBefore} min before the reported lost time in ${lostZoneName}, which is heavily penalized despite falling within minor 5-minute clock-skew tolerance; walking time does not prove item transfer.`;
    } else if (minutesBefore <= 15) {
      plausibility = 0.1;
      explanation = `Found report is ${minutesBefore} min before the reported lost time between ${lostZoneName} and ${foundZoneName} (${walkingMinutes} min walk), making the timeline unlikely.`;
    } else {
      plausibility = 0.05;
      explanation = `Found report predates the reported lost time by ${minutesBefore} min, which is temporally implausible.`;
    }
  } else if (timeDifferenceMinutes < walkingMinutes) {
    const deficit = Math.round((walkingMinutes - timeDifferenceMinutes) * 100) / 100;
    if (deficit <= 5) {
      plausibility = 0.55;
      explanation = `Elapsed time (${timeDifferenceMinutes} min) is slightly below the ${walkingMinutes} min estimated walk from ${lostZoneName} to ${foundZoneName}, which is marginally plausible within reporting-time tolerance; walking time does not prove item transfer.`;
    } else {
      plausibility = 0.15;
      explanation = `Elapsed time (${timeDifferenceMinutes} min) is shorter than the ${walkingMinutes} min estimated walk from ${lostZoneName} to ${foundZoneName}, making transfer unlikely.`;
    }
  } else {
    const proximity = computeProximityFactor(walkingMinutes);
    const decay = computeTimeDecayFactor(timeDifferenceMinutes);
    plausibility = roundScore(proximity * decay);
    explanation = `Both reports are in the same hub (${lostZoneName} to ${foundZoneName}, estimated ${walkingMinutes} min walk) with a ${timeDifferenceMinutes} min elapsed window, which is spatially and temporally plausible; walking time is an estimate and does not prove transfer.`;
  }

  return {
    same_hub: true,
    zones_connected: true,
    path_time_plausibility: roundScore(plausibility),
    estimated_walking_minutes: walkingMinutes,
    time_difference_minutes: timeDifferenceMinutes,
    spatial_temporal_explanation: explanation,
    is_complete: true,
  };
}

/**
 * Matches a lost-item report against a found-item report using Gemini for
 * visual/text similarity and the static hub graph for spatial-temporal plausibility.
 * Server-only; computes the final combined score deterministically on the server.
 */
export async function matchLostAndFoundItems(
  input: MatchLostAndFoundInput
): Promise<SpatialTemporalMatchResult> {
  if (typeof window !== "undefined") {
    throw new SpatialTemporalError(
      "SERVER_ONLY_VIOLATION",
      "matchLostAndFoundItems must only be called in a server environment."
    );
  }

  if (!input?.lostItem || !input?.foundItem) {
    throw new SpatialTemporalError(
      "INVALID_INPUT",
      "Both lostItem and foundItem reports are required."
    );
  }

  if (
    !isNonEmptyString(input.lostItem.title) ||
    !isNonEmptyString(input.lostItem.category) ||
    !isNonEmptyString(input.lostItem.public_description)
  ) {
    throw new SpatialTemporalError(
      "INVALID_INPUT",
      "lostItem must include non-empty title, category, and public_description."
    );
  }

  if (
    !isNonEmptyString(input.foundItem.title) ||
    !isNonEmptyString(input.foundItem.category) ||
    !isNonEmptyString(input.foundItem.public_description)
  ) {
    throw new SpatialTemporalError(
      "INVALID_INPUT",
      "foundItem must include non-empty title, category, and public_description."
    );
  }

  const referenceNow =
    input.now !== undefined
      ? input.now instanceof Date
        ? input.now
        : new Date(input.now)
      : new Date();

  if (Number.isNaN(referenceNow.getTime())) {
    throw new SpatialTemporalError(
      "INVALID_INPUT",
      "Provided reference timestamp 'now' is invalid."
    );
  }

  const spatialTemporal = evaluateSpatialTemporalPlausibility(
    input.lostItem,
    input.foundItem,
    referenceNow
  );

  const comparisonPayload = {
    lost_item: {
      title: input.lostItem.title,
      category: input.lostItem.category,
      brand: input.lostItem.brand?.trim() || "unknown",
      color: input.lostItem.color?.trim() || "unknown",
      public_description: input.lostItem.public_description,
      vision_analysis: sanitizeVisionForMatching(input.lostItem.vision_analysis),
    },
    found_item: {
      title: input.foundItem.title,
      category: input.foundItem.category,
      brand: input.foundItem.brand?.trim() || "unknown",
      color: input.foundItem.color?.trim() || "unknown",
      public_description: input.foundItem.public_description,
      vision_analysis: sanitizeVisionForMatching(input.foundItem.vision_analysis),
    },
  };

  const prompt = [
    "Assess the visual and textual similarity between the following lost-item and found-item reports.",
    JSON.stringify(comparisonPayload, null, 2),
  ].join("\n\n");

  const visual = await generateStructuredJson<VisualSimilarityAssessment>({
    systemInstruction: VISUAL_SIMILARITY_SYSTEM_INSTRUCTION,
    prompt,
    schema: VISUAL_SIMILARITY_SCHEMA,
    temperature: 0.1,
    validate: isValidVisualSimilarityAssessment,
  });

  const normalizedVisualScore = roundScore(visual.visual_similarity);

  const isComplete =
    spatialTemporal.is_complete &&
    spatialTemporal.path_time_plausibility !== null;

  const matchScore = isComplete
    ? roundScore(
        VISUAL_SIMILARITY_WEIGHT * normalizedVisualScore +
          PATH_TIME_WEIGHT * (spatialTemporal.path_time_plausibility as number)
      )
    : null;

  return {
    match_score: matchScore,
    match_status: isComplete ? "complete" : "incomplete",
    visual_similarity: normalizedVisualScore,
    similarity_explanation: visual.similarity_explanation,
    matching_attributes: visual.matching_attributes,
    conflicting_attributes: visual.conflicting_attributes,
    path_time_plausibility: spatialTemporal.path_time_plausibility,
    estimated_walking_minutes: spatialTemporal.estimated_walking_minutes,
    time_difference_minutes: spatialTemporal.time_difference_minutes,
    spatial_temporal_explanation: spatialTemporal.spatial_temporal_explanation,
  };
}
