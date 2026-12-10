import "server-only";

import type { Part } from "@google/genai";
import { createGeminiClient, getGeminiModel } from "./gemini";

export type JsonSchema = Record<string, unknown>;

export type GeminiJsonErrorCode =
  | "API_ERROR"
  | "EMPTY_RESPONSE"
  | "INVALID_JSON"
  | "SCHEMA_VALIDATION_FAILED";

export class GeminiJsonError extends Error {
  readonly code: GeminiJsonErrorCode;

  constructor(
    code: GeminiJsonErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GeminiJsonError";
    this.code = code;
  }
}

export interface GenerateJsonOptions<T> {
  systemInstruction: string;
  prompt: string;
  schema: JsonSchema;
  parts?: Part[];
  temperature?: number;
  validate?: (data: unknown) => data is T;
}

function matchesJsonType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  path = "$"
): string[] {
  const errors: string[] = [];

  if (Array.isArray(schema.enum)) {
    const isAllowed = schema.enum.some((entry) => Object.is(entry, value));
    if (!isAllowed) {
      errors.push(`${path}: value is not in allowed enum values`);
      return errors;
    }
  }

  const schemaType = schema.type;
  if (typeof schemaType === "string") {
    if (!matchesJsonType(value, schemaType)) {
      errors.push(`${path}: expected type "${schemaType}"`);
      return errors;
    }
  } else if (Array.isArray(schemaType)) {
    const validTypes = schemaType.filter(
      (entry): entry is string => typeof entry === "string"
    );
    if (
      validTypes.length > 0 &&
      !validTypes.some((entry) => matchesJsonType(value, entry))
    ) {
      errors.push(`${path}: expected one of types [${validTypes.join(", ")}]`);
      return errors;
    }
  }

  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  ) {
    const record = value as Record<string, unknown>;

    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === "string" && !(reqKey in record)) {
          errors.push(`${path}.${reqKey}: missing required property`);
        }
      }
    }

    if (
      typeof schema.properties === "object" &&
      schema.properties !== null &&
      !Array.isArray(schema.properties)
    ) {
      const properties = schema.properties as Record<string, unknown>;
      for (const [key, propSchema] of Object.entries(properties)) {
        if (
          key in record &&
          typeof propSchema === "object" &&
          propSchema !== null &&
          !Array.isArray(propSchema)
        ) {
          errors.push(
            ...validateAgainstSchema(
              record[key],
              propSchema as JsonSchema,
              `${path}.${key}`
            )
          );
        }
      }
    }
  }

  if (
    Array.isArray(value) &&
    typeof schema.items === "object" &&
    schema.items !== null &&
    !Array.isArray(schema.items)
  ) {
    const itemSchema = schema.items as JsonSchema;
    value.forEach((item, index) => {
      errors.push(
        ...validateAgainstSchema(item, itemSchema, `${path}[${index}]`)
      );
    });
  }

  return errors;
}

/**
 * Generates and validates structured JSON output from Gemini using the official
 * `@google/genai` SDK. Never fabricates fallback data on failure.
 */
export async function generateStructuredJson<T>(
  options: GenerateJsonOptions<T>
): Promise<T> {
  const client = createGeminiClient();
  const model = getGeminiModel();

  const contents =
    options.parts && options.parts.length > 0
      ? [{ text: options.prompt }, ...options.parts]
      : options.prompt;

  let rawText: string | undefined;

  try {
    const response = await client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: options.systemInstruction,
        responseMimeType: "application/json",
        responseJsonSchema: options.schema,
        ...(options.temperature !== undefined
          ? { temperature: options.temperature }
          : {}),
      },
    });

    rawText = response.text;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new GeminiJsonError(
      "API_ERROR",
      `Gemini API request failed for model "${model}": ${detail}`,
      { cause: error }
    );
  }

  const trimmed = rawText?.trim();
  if (!trimmed) {
    throw new GeminiJsonError(
      "EMPTY_RESPONSE",
      `Gemini returned an empty response for model "${model}".`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new GeminiJsonError(
      "INVALID_JSON",
      "Gemini returned a response that could not be parsed as valid JSON.",
      { cause: error }
    );
  }

  const schemaErrors = validateAgainstSchema(parsed, options.schema);
  if (schemaErrors.length > 0) {
    throw new GeminiJsonError(
      "SCHEMA_VALIDATION_FAILED",
      `Gemini JSON response failed schema validation: ${schemaErrors.join("; ")}`
    );
  }

  if (options.validate && !options.validate(parsed)) {
    throw new GeminiJsonError(
      "SCHEMA_VALIDATION_FAILED",
      "Gemini JSON response failed custom runtime validation."
    );
  }

  return parsed as T;
}
