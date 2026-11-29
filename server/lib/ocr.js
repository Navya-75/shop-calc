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

async function readRegisterPage(imageBytes, { filename, pageNumber, model }) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    const setup = process.env.NODE_ENV === "production"
      ? "Add OPENAI_API_KEY to the Render service's Environment settings, then restart or redeploy."
      : "Add OPENAI_API_KEY to the private .env file, then restart the website.";
    throw new Error("OCR is not set up. " + setup);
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
          content: "Read one photographed or scanned page from a wine shop register. This is transcription only. Never calculate, fill a blank, infer an unclear digit, or silently choose between overwritten readings. Use null for unreadable or absent values. The printed column headings vary by section; GB appears on beer pages. Return only rows that visibly contain a product or handwritten data, not empty printed rows. A handwritten dash is not a number; use null and add a review note. Preserve the writing as seen even when it looks mathematically wrong. Give an OCR confidence estimate for each row, 0 to 1, and include uncertainty in reviewNotes. bbox is a normalized rectangle around the row from the whole page image. Detect whether this is a daily_register, supplier_invoice, other, or unknown document. A handwritten amount at the bottom is handwrittenPageTotal. On a page with COUNTER 1, COUNTER 2, or CASH headings, transcribe the payment and cash summary into dailySummary; do not total or calculate it. Keep unreadable values null. The date should be YYYY-MM-DD only when the writing is clear; otherwise null.",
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
    throw new Error(message);
  }
  if (payload.status === "incomplete") throw new Error("The handwriting service stopped before finishing this page.");
  const result = JSON.parse(textFromResponse(payload));
  return {
    ...result,
    rows: result.rows.map(row => ({
      ...row,
      confidence: Math.max(0, Math.min(1, Number(row.confidence) || 0)),
      reviewNotes: Array.isArray(row.reviewNotes) ? row.reviewNotes : [],
    })),
  };
}

module.exports = { readRegisterPage };

