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

function textFromResponse(response) {
  if (typeof response.output_text === "string") return response.output_text;
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const content of item.content ?? []) {
      if (content.type === "output_text" && content.text) return content.text;
      if (content.type === "refusal") throw new Error("The handwriting service declined to read this page.");
    }
  }
  throw new Error("The handwriting service returned no readable result.");
}

const registerInstructions = "Read one photographed or scanned page from a wine shop register. This is transcription only. Never calculate, fill an unclear number, or silently choose between overwritten readings. Keep a blank printed cell as 0; use null and add a review note only when a mark is present but unreadable. Return one row per product-size line, preserving page order. Keep the printed brand label separate from the SIZE column. On continuation lines, copy the brand shown by the section and transcribe the size printed on that exact line; do not repeat another line's size. Do not let a label or number from one line shift onto its neighbor. A handwritten dash is not a number; use null and add a review note. The printed column headings vary by section; GB appears on beer pages. Return only rows that visibly contain a product or handwritten data, not empty printed rows. Preserve the writing as seen even when it looks mathematically wrong. Give an OCR confidence estimate for each row, 0 to 1, and include uncertainty in reviewNotes. bbox is a normalized rectangle around the row from the whole page image. Detect whether this is a daily_register, supplier_invoice, other, or unknown document. A handwritten amount at the bottom is handwrittenPageTotal. On page 8, read the CASH summary into dailySummary. Always include exactly these payment types in counterRows and in this order: PhonePe, Paytm, Bharath Pay, Swipe Card, even when both counter cells are blank. Blank payment or cash cells are 0; unreadable handwriting is null with a review note. Transcribe Other Cash, Expenditure, Balance, Cash, and TOTAL, but do not add or calculate them. The date should be YYYY-MM-DD only when the writing is clear; otherwise null.";

function ocrConfiguration() {
  if (process.env.GEMINI_API_KEY) {
    return {
      configured: true,
      provider: "Google Gemini",
      model: process.env.GEMINI_VISION_MODEL || "gemini-3.1-flash-lite",
      keyName: "GEMINI_API_KEY",
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      configured: true,
      provider: "OpenAI",
      model: process.env.OPENAI_VISION_MODEL || "gpt-6.2-astra",
      keyName: "OPENAI_API_KEY",
    };
  }
  return {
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
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      signal: AbortSignal.timeout(180_000),
      body,
    });
    payload = await response.json().catch(() => ({}));
    if (response.ok) break;
    lastError = apiError(payload, response, "Google Gemini");
    if (lastError.code !== "OCR_TEMPORARY_UNAVAILABLE") throw lastError;
    if (attempt < 3) await wait(1200 * (2 ** attempt));
  }
  if (!response?.ok) {
    lastError.message = "Google's handwriting service is still busy after 3 automatic retries. The unread pages are saved to retry later.";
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

async function readRegisterPage(imageBytes, { filename, pageNumber, model, provider }) {
  const selectedProvider = provider || ocrConfiguration().provider;
  if (selectedProvider === "Google Gemini") return readWithGemini(imageBytes, { filename, pageNumber, model });
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OCR is not set up. Add GEMINI_API_KEY or OPENAI_API_KEY to the server environment, then restart the website.");
  }
  const dataUrl = "data:image/jpeg;base64," + imageBytes.toString("base64");
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({
      model: model || process.env.OPENAI_VISION_MODEL || "gpt-6.2-astra",
      store: false,
      input: [
        {
          role: "system",
          content: registerInstructions,
        },
        {
          role: "user",
          content: [
            { type: "input_text", text: "Transcribe " + filename + ", page " + pageNumber + ". Read the table structure on this page; do not assume the category or columns from another page." },
            { type: "input_image", image_url: dataUrl, detail: "high" },
          ],
        },
      ],
      text: { format: { type: "json_schema", name: "register_page", strict: true, schema: pageSchema } },
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || "The handwriting service returned " + response.status + ".";
    const error = new Error(message);
    const code = String(payload?.error?.code || payload?.error?.type || "").toLowerCase();
    if (response.status === 402 || response.status === 429 || code.includes("quota") || code.includes("billing") || /no credits? remaining|insufficient[_ ]quota|billing hard limit|exceeded your current quota|credit balance/i.test(message)) {
      error.code = "OCR_QUOTA_EXHAUSTED";
    }
    throw error;
  }
  if (payload.status === "incomplete") throw new Error("The handwriting service stopped before finishing this page.");
  const result = JSON.parse(textFromResponse(payload));
  return normalizedRows(result);
}

module.exports = { readRegisterPage, ocrConfiguration };

