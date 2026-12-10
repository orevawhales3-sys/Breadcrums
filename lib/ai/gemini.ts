import "server-only";

import { GoogleGenAI } from "@google/genai";

export class GeminiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiConfigError";
  }
}

function assertServerEnvironment(): void {
  if (typeof window !== "undefined") {
    throw new GeminiConfigError(
      "Gemini client utilities must only be called in a server environment."
    );
  }
}

export function getGeminiApiKey(): string {
  assertServerEnvironment();

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      "Missing GEMINI_API_KEY environment variable. Set GEMINI_API_KEY in .env.local before calling Gemini."
    );
  }

  return apiKey;
}

export function getGeminiModel(): string {
  assertServerEnvironment();

  const model = process.env.GEMINI_MODEL?.trim();
  if (!model) {
    throw new GeminiConfigError(
      "Missing GEMINI_MODEL environment variable. Set GEMINI_MODEL in .env.local (no default model fallback is configured)."
    );
  }

  return model;
}

export function createGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  return new GoogleGenAI({ apiKey });
}
