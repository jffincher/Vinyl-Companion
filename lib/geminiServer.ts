import {
  GoogleGenAI,
  GenerateContentParameters,
  GenerateContentResponse,
} from "@google/genai";

export const GEMINI_MODEL = "gemini-4-hydrogen";
export const GEMINI_FALLBACK_MODEL = "gemini-3.1-flash-lite";
export const GEMINI_FAST_MODEL = "gemini-3.1-flash-lite";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function getServerAI(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets."
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

interface ParsedGeminiError {
  code?: number;
  status?: string;
  message: string;
}

function parseGeminiErrorPayload(error: unknown): ParsedGeminiError {
  const rawMessage =
    error instanceof Error ? error.message : String(error || "Unknown error");

  const maybeJsonStart = rawMessage.indexOf("{");
  if (maybeJsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(maybeJsonStart));
      const inner = parsed?.error || parsed;
      if (inner && typeof inner === "object") {
        return {
          code: typeof inner.code === "number" ? inner.code : undefined,
          status: typeof inner.status === "string" ? inner.status : undefined,
          message:
            typeof inner.message === "string" && inner.message.trim()
              ? inner.message.trim()
              : rawMessage,
        };
      }
    } catch {
      // Fall back to raw message parsing
    }
  }

  return { message: rawMessage };
}

function isUnavailableError(error: unknown): boolean {
  const parsed = parseGeminiErrorPayload(error);
  const lower = `${parsed.status || ""} ${parsed.message}`.toLowerCase();
  return (
    parsed.code === 503 ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("503")
  );
}

function isTransientError(error: unknown): boolean {
  const parsed = parseGeminiErrorPayload(error);
  const lower = `${parsed.status || ""} ${parsed.message}`.toLowerCase();
  return (
    isUnavailableError(error) ||
    parsed.code === 429 ||
    parsed.code === 504 ||
    parsed.code === 500 ||
    lower.includes("resource_exhausted") ||
    lower.includes("deadline_exceeded") ||
    lower.includes("timeout") ||
    lower.includes("econnreset") ||
    lower.includes("fetch failed")
  );
}

export async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  maxAttempts = 2
): Promise<GenerateContentResponse> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (error) {
      lastError = error;
      if (!isTransientError(error) || attempt === maxAttempts) {
        break;
      }
      const backoffMs = 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
      await delay(backoffMs);
    }
  }

  // If the primary model is experiencing temporary high demand (503 UNAVAILABLE),
  // retry once using the alternate active model.
  const alternateModel =
    params.model === GEMINI_FALLBACK_MODEL ? GEMINI_MODEL : GEMINI_FALLBACK_MODEL;
  if (isUnavailableError(lastError) && params.model && params.model !== alternateModel) {
    try {
      return await ai.models.generateContent({
        ...params,
        model: alternateModel,
      });
    } catch (fallbackError) {
      lastError = fallbackError;
    }
  }

  throw lastError;
}

export async function generateContentStreamWithRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  maxAttempts = 2
): Promise<AsyncGenerator<GenerateContentResponse>> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContentStream(params);
    } catch (error) {
      lastError = error;
      if (!isTransientError(error) || attempt === maxAttempts) {
        break;
      }
      const backoffMs = 450 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
      await delay(backoffMs);
    }
  }

  const alternateModel =
    params.model === GEMINI_FALLBACK_MODEL ? GEMINI_MODEL : GEMINI_FALLBACK_MODEL;
  if (isUnavailableError(lastError) && params.model && params.model !== alternateModel) {
    try {
      return await ai.models.generateContentStream({
        ...params,
        model: alternateModel,
      });
    } catch (fallbackError) {
      lastError = fallbackError;
    }
  }

  throw lastError;
}

export function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export function formatGeminiError(error: unknown): {
  status: number;
  message: string;
} {
  const parsed = parseGeminiErrorPayload(error);
  const lower = `${parsed.status || ""} ${parsed.message}`.toLowerCase();

  if (lower.includes("gemini_api_key is not configured")) {
    return { status: 500, message: parsed.message };
  }
  if (
    parsed.code === 400 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("invalid_argument")
  ) {
    return {
      status: 400,
      message:
        parsed.code === 400 && !lower.includes("api")
          ? parsed.message
          : "Invalid Gemini API key. Please check your GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (
    parsed.code === 403 ||
    lower.includes("permission_denied") ||
    lower.includes("403")
  ) {
    return {
      status: 403,
      message:
        "Gemini API permission denied. Please verify your API key in Settings > Secrets.",
    };
  }
  if (
    parsed.code === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("429") ||
    lower.includes("quota")
  ) {
    return {
      status: 429,
      message:
        "Gemini API rate limit or quota exceeded. Please try again shortly.",
    };
  }
  if (
    parsed.code === 404 ||
    lower.includes("not_found") ||
    lower.includes("404")
  ) {
    return {
      status: 404,
      message: "Requested Gemini model was not found.",
    };
  }
  if (
    parsed.code === 503 ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("503")
  ) {
    return {
      status: 503,
      message:
        "Gemini AI is currently experiencing high demand. Please try again in a moment.",
    };
  }
  if (
    parsed.code === 504 ||
    lower.includes("deadline_exceeded") ||
    lower.includes("timeout")
  ) {
    return {
      status: 504,
      message: "Gemini AI request timed out. Please try again.",
    };
  }

  return {
    status: 500,
    message: parsed.message || "Failed to process Gemini request.",
  };
}
