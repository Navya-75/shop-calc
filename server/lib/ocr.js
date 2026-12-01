const pageSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    documentType: { type: "string", enum: ["daily_register", "supplier_invoice", "other", "unknown"] },
    registerDate: { type: ["string", "null"] },
    category: { type: ["string", "null"] },
    handwrittenPageTotal: { type: ["number", "null"] },
    dailySummary: {
      type: ["object", "null"],
      additionalProperties: false,
      properties: {
        counterRows: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              paymentType: { type: "string" },
              counter1: { type: ["number", "null"] },
              counter2: { type: ["number", "null"] },
              confidence: { type: "number", minimum: 0, maximum: 1 },
              reviewNotes: { type: "array", items: { type: "string" } },
            },
            required: ["paymentType", "counter1", "counter2", "confidence", "reviewNotes"],
          },
        },
        otherCash: { type: ["number", "null"] },
        expenditure: { type: ["number", "null"] },
        balance: { type: ["number", "null"] },
        cash: { type: ["number", "null"] },
        total: { type: ["number", "null"] },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        reviewNotes: { type: "array", items: { type: "string" } },
      },
      required: ["counterRows", "otherCash", "expenditure", "balance", "cash", "total", "confidence", "reviewNotes"],
    },
    rows: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          brand: { type: ["string", "null"] },
          size: { type: ["string", "null"] },
          ob: { type: ["number", "null"] },
          rb: { type: ["number", "null"] },
          cb: { type: ["number", "null"] },
          gb: { type: ["number", "null"] },
          rate: { type: ["number", "null"] },
          sold: { type: ["number", "null"] },
          amount: { type: ["number", "null"] },
          quantityDelivered: { type: ["number", "null"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          reviewNotes: { type: "array", items: { type: "string" } },
          bbox: {
            type: "object",
            additionalProperties: false,
            properties: {
              x: { type: "number", minimum: 0, maximum: 1 },
              y: { type: "number", minimum: 0, maximum: 1 },
              width: { type: "number", minimum: 0, maximum: 1 },
              height: { type: "number", minimum: 0, maximum: 1 },
            },
            required: ["x", "y", "width", "height"],
          },
        },
        required: ["brand", "size", "ob", "rb", "cb", "gb", "rate", "sold", "amount", "quantityDelivered", "confidence", "reviewNotes", "bbox"],
      },
    },
    pageNotes: { type: "array", items: { type: "string" } },
  },
  required: ["documentType", "registerDate", "category", "handwrittenPageTotal", "dailySummary", "rows", "pageNotes"],
};
const GEMINI_REQUEST_TIMEOUT_MS = 60_000;
const GEMINI_REQUEST_ATTEMPTS = 2;

const registerInstructions = "Read one photographed or scanned page from a wine shop register. This is transcription only. Never calculate, fill an unclear number, or silently choose between overwritten readings. Keep a blank printed cell as 0; use null and add a review note only when a mark is present but unreadable. Return one row per product-size line, preserving page order. Keep the printed brand label separate from the SIZE column. On continuation lines, copy the brand shown by the section and transcribe the size printed on that exact line; do not repeat another line's size. Do not let a label or number from one line shift onto its neighbor. A handwritten dash is not a number; use null and add a review note. The printed column headings vary by section; GB appears on beer pages. Return only rows that visibly contain a product or handwritten data, not empty printed rows. Preserve the writing as seen even when it looks mathematically wrong. Give an OCR confidence estimate for each row, 0 to 1, and include uncertainty in reviewNotes. bbox is a normalized rectangle around the row from the whole page image. Detect whether this is a daily_register, supplier_invoice, other, or unknown document. A handwritten amount at the bottom is handwrittenPageTotal. On page 8, read the CASH summary into dailySummary. Always include exactly these payment types in counterRows and in this order: PhonePe, Paytm, Bharath Pay, Swipe Card, even when both counter cells are blank. Blank payment or cash cells are 0; unreadable handwriting is null with a review note. Transcribe Other Cash, Expenditure, Balance, Cash, and TOTAL, but do not add or calculate them. The date should be YYYY-MM-DD only when the writing is clear; otherwise null.";

function ocrConfiguration() {
  return process.env.GEMINI_API_KEY
    ? {
      configured: true,
      provider: "Google Gemini",
      model: process.env.GEMINI_VISION_MODEL || "gemini-3.1-flash-lite",
      keyName: "GEMINI_API_KEY",
    }
    : {
    configured: false,
    provider: "Google Gemini",
    model: process.env.GEMINI_VISION_MODEL || "gemini-3.1-flash-lite",
    keyName: "GEMINI_API_KEY",
  };
}

function normalizedRows(result) {
  if (!result || !Array.isArray(result.rows)) throw new Error("The handwriting service returned an invalid page result.");
  return {
    ...result,
    rows: result.rows.map(row => ({
      ...row,
      confidence: Math.max(0, Math.min(1, Number(row.confidence) || 0)),
      reviewNotes: Array.isArray(row.reviewNotes) ? row.reviewNotes : [],
    })),
  };
}

function apiError(payload, response, provider) {
  const message = payload?.error?.message || provider + " returned " + response.status + ".";
  const error = new Error(message);
  const code = String(payload?.error?.status || payload?.error?.code || payload?.error?.type || "").toLowerCase();
  if (response.status === 429 || code.includes("resource_exhausted") || code.includes("quota")) {
    error.code = "OCR_QUOTA_EXHAUSTED";
    error.message = provider === "Google Gemini"
      ? "The Google Gemini free-tier request limit has been reached."
      : (payload?.error?.message || "The OpenAI API quota has been reached.");
  } else if (response.status === 401 || response.status === 403) {
    error.message = "The " + provider + " API key was rejected. Check the server's " + ocrConfiguration().keyName + " setting.";
  } else if ([500, 502, 503, 504].includes(response.status) || code.includes("unavailable")) {
    error.code = "OCR_TEMPORARY_UNAVAILABLE";
    error.message = "Google's handwriting service is temporarily busy (high demand).";
  }
  return error;
}

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function readWithGemini(imageBytes, { filename, pageNumber, model }) {
  const key = process.env.GEMINI_API_KEY;
  const selectedModel = model || process.env.GEMINI_VISION_MODEL || "gemini-3.1-flash-lite";
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(selectedModel) + ":generateContent";
  const body = JSON.stringify({
      systemInstruction: { parts: [{ text: registerInstructions }] },
      contents: [{
        role: "user",
        parts: [
          { text: "Transcribe " + filename + ", page " + pageNumber + ". Read the table structure on this page; do not assume the category or columns from another page." },
          { inlineData: { mimeType: "image/jpeg", data: imageBytes.toString("base64") } },
        ],
      }],
      generationConfig: {
        temperature: 0,
        candidateCount: 1,
        maxOutputTokens: 8192,
        responseMimeType: "application/json",
        responseJsonSchema: pageSchema,
      },
    });
  let response;
  let payload;
  let lastError;
  for (let attempt = 0; attempt < GEMINI_REQUEST_ATTEMPTS; attempt++) {
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        signal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
        body,
      });
    } catch (error) {
      if (error.name !== "TimeoutError" && error.name !== "AbortError") throw error;
      lastError = new Error("Google Gemini did not respond within 60 seconds.");
      lastError.code = "OCR_TEMPORARY_UNAVAILABLE";
      if (attempt + 1 < GEMINI_REQUEST_ATTEMPTS) {
        await wait(800);
        continue;
      }
      throw lastError;
    }
    try {
      payload = await response.json();
    } catch (error) {
      if (error.name === "TimeoutError" || error.name === "AbortError") {
        lastError = new Error("Google Gemini did not respond within 60 seconds.");
        lastError.code = "OCR_TEMPORARY_UNAVAILABLE";
        if (attempt + 1 < GEMINI_REQUEST_ATTEMPTS) {
          await wait(800);
          continue;
        }
        throw lastError;
      }
      payload = {};
    }
    if (response.ok) break;
    lastError = apiError(payload, response, "Google Gemini");
    if (lastError.code !== "OCR_TEMPORARY_UNAVAILABLE") throw lastError;
    if (attempt + 1 < GEMINI_REQUEST_ATTEMPTS) await wait(800);
  }
  if (!response?.ok) {
    lastError.message = "Google Gemini is still busy after one retry. The unread pages are saved so you can retry them later.";
    throw lastError;
  }
  const candidate = payload.candidates?.[0];
  const text = (candidate?.content?.parts || []).map(part => part.text || "").join("");
  if (!text) throw new Error("Google Gemini returned no readable result for this page.");
  try {
    return normalizedRows(JSON.parse(text));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Google Gemini returned data that could not be read as a register page.");
    throw error;
  }
}

async function readRegisterPage(imageBytes, { filename, pageNumber, model }) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("Google Gemini is not configured. Add GEMINI_API_KEY to the Render service's Environment settings, then redeploy.");
  }
  return readWithGemini(imageBytes, { filename, pageNumber, model });
}

module.exports = { readRegisterPage, ocrConfiguration };

