const { calculateEntry, calculateDailySummary, toMinorUnits, fromMinorUnits } = require("./calculations");
const { listEntries, listRates, getFormulaSettings, getDocument, getPage, updateEntry, updatePageSummary } = require("./db");

function sumMoney(rows, getter) {
  let total = 0n;
  for (const row of rows) total += toMinorUnits(getter(row)) ?? 0n;
  return fromMinorUnits(total);
}

function buildReport(db, documentId) {
  const document = getDocument(db, documentId);
  if (!document) throw new Error("This PDF could not be found.");
  const rateData = listRates(db, document.rateVersionId || undefined);
  const settings = getFormulaSettings(db);
  const savedEntries = listEntries(db, documentId);
  const rows = [];

  for (const saved of savedEntries) {
    const fields = { ...saved.original, ...(saved.corrected || {}) };
    const pageRecord = getPage(db, documentId, saved.pageNumber);
    const isDailyRegister = pageRecord?.document_type === "daily_register";
    const checked = isDailyRegister
      ? calculateEntry({
          ...fields,
          id: saved.id,
          pageNumber: saved.pageNumber,
          category: saved.category,
          confirmed: saved.confirmed,
          original: saved.original,
          corrected: saved.corrected,
        }, rateData.rows, settings)
      : {
          brand: fields.brand ?? null,
          size: fields.size ?? null,
          ob: fields.ob ?? null,
          rb: fields.rb ?? null,
          gb: fields.gb ?? null,
          cb: fields.cb ?? null,
          rate: fields.rate ?? null,
          sold: fields.sold ?? null,
          amount: fields.amount ?? null,
          governmentRate: null,
          calculatedSold: null,
          expectedAmount: null,
          difference: null,
          stockValue: null,
          status: "NEEDS REVIEW",
          explanation: "This page is not identified as a daily wine-shop register. Register formulas were not applied.",
        };
    updateEntry(db, saved.id, {
      corrected: saved.corrected,
      confirmed: saved.confirmed,
      status: checked.status,
      result: checked,
    });
    rows.push({
      id: saved.id,
      pageNumber: saved.pageNumber,
      category: saved.category,
      original: saved.original,
      corrected: saved.corrected,
      confidence: saved.confidence,
      reviewNotes: saved.reviewNotes,
      bbox: saved.bbox,
      confirmed: saved.confirmed,
      ...checked,
    });
  }

  const pageNumbers = Array.from({ length: document.pageCount }, (_, index) => index + 1);
  const pages = pageNumbers.map(pageNumber => {
    const pageRecord = getPage(db, documentId, pageNumber);
    const pageRows = rows.filter(row => row.pageNumber === pageNumber);
    const allConfirmed = pageRows.length > 0 && pageRows.every(row => row.status === "CORRECT");
    const calculatedTotal = allConfirmed ? sumMoney(pageRows, row => row.expectedAmount) : null;
    const handwrittenTotal = pageRecord?.handwrittenTotal ?? null;
    let totalStatus = "NEEDS REVIEW";
    let totalExplanation = "Confirm every product on this page and the handwritten page total.";
    if (allConfirmed && handwrittenTotal !== null && calculatedTotal !== null) {
      const written = toMinorUnits(handwrittenTotal);
      const calculated = toMinorUnits(calculatedTotal);
      totalStatus = written === calculated ? "CORRECT" : "ERROR";
      totalExplanation = totalStatus === "CORRECT"
        ? "The page total matches the confirmed product amounts."
        : "The handwritten page total differs from the sum of confirmed product amounts.";
    } else if (pageRows.length === 0) {
      totalExplanation = "No product rows were recognized on this page.";
    }
    const currentSummary = pageRecord?.correctedSummary
      ? { ...(pageRecord.dailySummary || {}), ...pageRecord.correctedSummary }
      : pageRecord?.dailySummary || null;
    const cashResult = calculateDailySummary(currentSummary, {
      confirmed: pageRecord?.summaryConfirmed,
      formulaEnabled: settings.cashSummaryFormulaEnabled,
    });
    if (pageRecord?.dailySummary) {
      updatePageSummary(db, documentId, pageNumber, {
        corrected: pageRecord.correctedSummary,
        confirmed: pageRecord.summaryConfirmed,
        status: cashResult.status,
        result: cashResult,
      });
    }
    return {
      pageNumber,
      category: pageRecord?.category || pageRows[0]?.category || "Register entries",
      documentType: pageRecord?.document_type || "unknown",
      registerDate: pageRecord?.register_date || null,
      handwrittenTotal,
      verifiedAmountTotal: sumMoney(pageRows.filter(row => row.status === "CORRECT"), row => row.expectedAmount),
      verifiedStockTotal: sumMoney(pageRows.filter(row => row.status === "CORRECT"), row => row.stockValue),
      unverifiedAmountTotal: sumMoney(pageRows.filter(row => row.status !== "CORRECT"), row => row.amount),
      totalStatus,
      totalExplanation,
      dailySummaryOriginal: pageRecord?.dailySummary || null,
      dailySummary: currentSummary,
      dailySummaryConfirmed: pageRecord?.summaryConfirmed || false,
      dailySummaryStatus: cashResult.status,
      dailySummaryResult: cashResult,
      notes: pageRecord?.pageNotes || [],
      rows: pageRows,
    };
  });

  const correct = rows.filter(row => row.status === "CORRECT");
  const errors = rows.filter(row => row.status === "ERROR");
  const review = rows.filter(row => row.status === "NEEDS REVIEW");
  const pageErrors = pages.filter(page => page.totalStatus === "ERROR" || page.dailySummaryStatus === "ERROR");
  const cashSummaryPage = pages.find(page => page.dailySummary);
  const version = rateData.version;
  const summary = {
    totalRows: rows.length,
    correct: correct.length,
    errors: errors.length,
    needsReview: review.length,
    pageErrors: pageErrors.length,
    verifiedSales: sumMoney(correct, row => row.expectedAmount),
    verifiedStock: sumMoney(correct, row => row.stockValue),
    unverifiedRecorded: sumMoney(rows.filter(row => row.status !== "CORRECT"), row => row.amount),
    dailyCashTotal: cashSummaryPage?.dailySummary?.total ?? null,
    expectedDailyCashTotal: cashSummaryPage?.dailySummaryResult?.expectedTotal ?? null,
    dailyCashStatus: cashSummaryPage?.dailySummaryStatus ?? "NEEDS REVIEW",
  };

  return {
    sourceFilename: document.filename,
    documentId,
    documentType: document.documentType,
    reportDate: document.registerDate || pages.find(page => page.registerDate)?.registerDate || null,
    rateVersionId: version?.id || document.rateVersionId,
    rateVersionLabel: version?.label || "No rate version",
    rateSource: version?.source_file || null,
    ratesApproved: Boolean(version?.approved),
    createdAt: new Date().toISOString(),
    summary,
    pages,
    rows,
  };
}

function toWorkbook(report) {
  const summaryRows = [
    { Item: "Source PDF", English: report.sourceFilename, తెలుగు: report.sourceFilename, Value: "" },
    { Item: "Register date", English: report.reportDate || "Needs review", తెలుగు: "నివేదిక తేదీ", Value: report.reportDate || "" },
    { Item: "Rate list", English: report.rateVersionLabel, తెలుగు: "ధరల జాబితా", Value: report.rateVersionLabel },
    { Item: "Verified product rows", English: String(report.summary.correct), తెలుగు: "సరైన లెక్కలు", Value: report.summary.correct },
    { Item: "Calculation errors", English: String(report.summary.errors), తెలుగు: "తప్పులు", Value: report.summary.errors },
    { Item: "Needs review", English: String(report.summary.needsReview), తెలుగు: "సమీక్ష అవసరం", Value: report.summary.needsReview },
    { Item: "Page total errors", English: String(report.summary.pageErrors), తెలుగు: "పేజీ మొత్తం లోపాలు", Value: report.summary.pageErrors },
    { Item: "Verified sales total", English: "INR " + report.summary.verifiedSales, తెలుగు: "ధృవీకరించిన అమ్మకాల మొత్తం", Value: report.summary.verifiedSales },
    { Item: "Verified closing stock value", English: "INR " + report.summary.verifiedStock, తెలుగు: "ధృవీకరించిన మిగిలిన నిల్వ విలువ", Value: report.summary.verifiedStock },
    { Item: "Unverified written amounts", English: "INR " + report.summary.unverifiedRecorded, తెలుగు: "ధృవీకరించని మొత్తాలు", Value: report.summary.unverifiedRecorded },
    { Item: "Page 8 cash summary", English: "Written total: INR " + (report.summary.dailyCashTotal ?? "Needs review") + "; check: " + report.summary.dailyCashStatus, తెలుగు: "పేజీ 8 నగదు సారాంశం", Value: report.summary.dailyCashTotal ?? "" },
    { Item: "Rule", English: "Sold = OB + RB - CB; Amount = Sold × rate; Stock value = CB × rate.", తెలుగు: "అమ్మిన పరిమాణం = ప్రారంభ నిల్వ + వచ్చిన నిల్వ − ముగింపు నిల్వ; మొత్తం = అమ్మిన పరిమాణం × ధర; మిగిలిన నిల్వ విలువ = ముగింపు నిల్వ × ధర.", Value: "" },
    { Item: "Totals note", English: "Unconfirmed rows and errors are excluded from verified totals.", తెలుగు: "నిర్ధారించని వరుసలు మరియు తప్పులు ధృవీకరించిన మొత్తాల్లో చేర్చబడవు.", Value: "" },
  ];
  const sheets = [{ name: "Summary", headers: ["Item", "English", "తెలుగు", "Value"], rows: summaryRows }];
  const headers = ["Record type", "OCR brand", "Corrected brand", "Category", "OCR size", "Corrected size", "OCR OB", "Corrected OB", "OCR RB", "Corrected RB", "GB", "OCR CB", "Corrected CB", "OCR rate", "Corrected rate", "Approved rate used", "OCR sold", "Corrected sold", "OCR amount", "Corrected amount", "Expected amount", "Difference", "Closing stock value", "Counter 1", "Counter 2", "Cash summary total", "Cash summary expected", "Cash summary status", "Confidence", "Verified", "Status", "Explanation"];
  for (const page of report.pages) {
    const sheetRows = page.rows.map(row => ({
      "Record type": "Product",
      "OCR brand": row.original?.brand || "",
      "Corrected brand": row.brand || "",
      Category: row.category || page.category,
      "OCR size": row.original?.size ?? "",
      "Corrected size": row.size || "",
      "OCR OB": row.original?.ob ?? "",
      "Corrected OB": row.ob ?? "",
      "OCR RB": row.original?.rb ?? "",
      "Corrected RB": row.rb ?? "",
      GB: row.gb ?? "",
      "OCR CB": row.original?.cb ?? "",
      "Corrected CB": row.cb ?? "",
      "OCR rate": row.original?.rate ?? "",
      "Corrected rate": row.rate ?? "",
      "Approved rate used": row.governmentRate ?? "",
      "OCR sold": row.original?.sold ?? "",
      "Corrected sold": row.sold ?? "",
      "OCR amount": row.original?.amount ?? "",
      "Corrected amount": row.amount ?? "",
      "Expected amount": row.expectedAmount ?? "",
      Difference: row.difference ?? "",
      "Closing stock value": row.stockValue ?? "",
      Confidence: row.confidence ?? "",
      Verified: row.confirmed ? "Yes" : "No",
      Status: row.status,
      Explanation: row.explanation || "",
    }));
    sheetRows.push({
      "Record type": "Page total",
      "OCR brand": "Page total check: " + page.totalStatus,
      Category: page.category,
      "OCR amount": page.handwrittenTotal ?? "",
      "Expected amount": page.verifiedAmountTotal ?? "",
      "Closing stock value": page.verifiedStockTotal ?? "",
      Explanation: page.totalExplanation,
    });
    if (page.dailySummary) {
      for (const payment of page.dailySummary.counterRows || []) {
        sheetRows.push({
          "Record type": "Cash summary",
          "OCR brand": payment.paymentType,
          "Counter 1": payment.counter1 ?? "",
          "Counter 2": payment.counter2 ?? "",
          "Cash summary total": page.dailySummary.total ?? "",
          "Cash summary expected": page.dailySummaryResult?.expectedTotal ?? "",
          "Cash summary status": page.dailySummaryStatus,
          Explanation: (payment.reviewNotes || []).join("; ") || page.dailySummaryResult?.explanation || "",
        });
      }
      for (const [label, value] of [["Other Cash", page.dailySummary.otherCash], ["Expenditure", page.dailySummary.expenditure], ["Balance", page.dailySummary.balance], ["Cash", page.dailySummary.cash]]) {
        sheetRows.push({
          "Record type": "Cash summary", "OCR brand": label, "Cash summary total": value ?? "",
          "Cash summary expected": page.dailySummaryResult?.expectedTotal ?? "",
          "Cash summary status": page.dailySummaryStatus,
          Explanation: page.dailySummaryResult?.explanation || "",
        });
      }
    }
    sheets.push({ name: "Page " + page.pageNumber, headers, rows: sheetRows });
  }
  return { sheets };
}

module.exports = { buildReport, toWorkbook };

