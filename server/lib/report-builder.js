const { calculateEntry, calculateDailySummary, toMinorUnits, fromMinorUnits, normalizeName, normalizeSize } = require("./calculations");
const { listEntries, listRates, getFormulaSettings, getDocument, getPage, updateEntry, updatePageSummary } = require("./db");

function sumMoney(rows, getter) {
  let total = 0n;
  for (const row of rows) total += toMinorUnits(getter(row)) ?? 0n;
  return fromMinorUnits(total);
}

function sumMoneyIfComplete(rows, getter) {
  if (!rows.length) return null;
  let total = 0n;
  for (const row of rows) {
    const amount = toMinorUnits(getter(row));
    if (amount === null) return null;
    total += amount;
  }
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
    const page8SectionSize = saved.pageNumber === 8 && !/\b\d{2,4}\s*ML\b/i.test(String(fields.brand || "")) && saved.bbox && Number.isFinite(Number(saved.bbox.y))
      ? Number(saved.bbox.y) >= 0.4 ? "500ML" : "650ML"
      : null;
    const isDailyRegister = pageRecord?.document_type === "daily_register" || (
      pageRecord?.document_type !== "supplier_invoice" && document.document_type !== "supplier_invoice" &&
      (document.document_type === "daily_register" || document.pageCount >= 3)
    );
    const checked = isDailyRegister
      ? calculateEntry({
          ...fields,
          id: saved.id,
          pageNumber: saved.pageNumber,
          category: saved.category,
          bbox: saved.bbox,
          sectionSize: page8SectionSize,
          confidence: saved.confidence,
          reviewNotes: saved.reviewNotes,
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
          preliminaryStatus: "NEEDS REVIEW",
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
      displayStatus: checked.automaticStatus === "MATCH" && checked.rateStatus !== "MATCH" && Number(checked.calculatedSold ?? checked.sold) > 0
        ? "NEEDS INPUT"
        : checked.automaticStatus === "MATCH"
        ? "MATH MATCH"
        : checked.automaticStatus === "MISMATCH"
          ? "MATH MISMATCH"
          : "NEEDS INPUT",
    });
  }

  if (document.document_type !== "supplier_invoice") {
    const repeatedProducts = new Map();
    for (const row of rows) {
      const brand = normalizeName(row.brand);
      if (!brand) continue;
      const product = brand + "|" + (normalizeSize(row.size || row.matchedRateSize) || "SIZE-UNKNOWN");
      const key = row.pageNumber + "|" + product;
      repeatedProducts.set(key, [...(repeatedProducts.get(key) || []), row]);
    }
    for (const duplicates of repeatedProducts.values()) {
      if (duplicates.length < 2) continue;
      for (const row of duplicates) {
        row.duplicateBrandSize = true;
        row.explanation += " This brand and size were read more than once on the page; check whether one line has a different sub-brand or Q/P/N size. Rows were kept separate.";
        if (row.automaticStatus === "MATCH") row.automaticStatus = "NEEDS INPUT";
        row.displayStatus = row.automaticStatus === "MISMATCH" ? "MATH MISMATCH" : row.automaticStatus === "MATCH" ? "MATH MATCH" : "NEEDS INPUT";
        if (row.automaticStatus !== "MISMATCH") row.status = "NEEDS REVIEW";
        updateEntry(db, row.id, {
          corrected: row.corrected,
          confirmed: row.confirmed,
          status: row.status,
          result: row,
        });
      }
    }
  }

  const pageNumbers = Array.from({ length: document.pageCount }, (_, index) => index + 1);
  const pages = pageNumbers.map(pageNumber => {
    const pageRecord = getPage(db, documentId, pageNumber);
    const pageRows = rows.filter(row => row.pageNumber === pageNumber);
    const handwrittenTotal = pageRecord?.handwrittenTotal ?? null;
    const isDailyRegister = pageRecord?.document_type === "daily_register" || (
      pageRecord?.document_type !== "supplier_invoice" && document.document_type !== "supplier_invoice" &&
      (document.document_type === "daily_register" || document.pageCount >= 3)
    );
    const writtenAmountTotal = sumMoneyIfComplete(pageRows, row =>
      row.amount === null || row.amount === undefined || row.amount === ""
        ? (Number(row.calculatedSold) === 0 || Number(row.sold) === 0 ? "0" : null)
        : row.amount);
    const expectedPageTotal = sumMoneyIfComplete(pageRows, row =>
      Number(row.calculatedSold ?? row.sold) > 0 && row.rateStatus !== "MATCH" ? null : row.expectedAmount);
    const writtenTotalCheck = handwrittenTotal === null || writtenAmountTotal === null
      ? "NEEDS INPUT"
      : toMinorUnits(handwrittenTotal) === toMinorUnits(writtenAmountTotal) ? "MATCH" : "MISMATCH";
    const governmentTotalCheck = handwrittenTotal === null || expectedPageTotal === null
      ? "NEEDS INPUT"
      : toMinorUnits(handwrittenTotal) === toMinorUnits(expectedPageTotal) ? "MATCH" : "MISMATCH";
    const pageAutoStatus = !isDailyRegister ? "NOT APPLICABLE"
      : governmentTotalCheck !== "NEEDS INPUT" ? governmentTotalCheck
        : writtenTotalCheck === "MATCH" ? "NEEDS INPUT" : writtenTotalCheck;
    const pageTotalOverride = pageRecord?.pageTotalOverride || null;
    const pageTotalStatus = pageAutoStatus === "MISMATCH" && pageTotalOverride === "CORRECT"
      ? "CONFIRMED CORRECT"
      : pageAutoStatus;
    const mismatchRows = pageRows.filter(row => row.automaticStatus === "MISMATCH");
    const mismatchBrands = mismatchRows.map(row => row.brand + (row.size ? " " + row.size : ""));
    const lineDifference = writtenAmountTotal !== null && handwrittenTotal !== null
      ? fromMinorUnits(toMinorUnits(writtenAmountTotal) - toMinorUnits(handwrittenTotal))
      : null;
    const calcDifference = expectedPageTotal !== null && handwrittenTotal !== null
      ? fromMinorUnits(toMinorUnits(expectedPageTotal) - toMinorUnits(handwrittenTotal))
      : null;
    const listMismatchBrands = mismatchBrands.length ? " Brand check: " + mismatchBrands.join(", ") + "." : "";
    const rateReviewRows = pageRows.filter(row => ["NEEDS REVIEW", "NEEDS INPUT"].includes(row.rateStatus));
    let totalExplanation;
    if (!isDailyRegister) totalExplanation = "Product register total checks are not applied to this document type.";
    else if (pageRows.length === 0) totalExplanation = "No brand rows were read on this page. The page total cannot be checked yet.";
    else if (pageTotalStatus === "CONFIRMED CORRECT") {
      totalExplanation = "Marked correct by the manager. Automatic row-sum difference: INR " + Math.abs(Number(lineDifference || 0)).toFixed(2) + "." + listMismatchBrands;
    } else if (pageAutoStatus === "MISMATCH" && expectedPageTotal !== null) {
      totalExplanation = "Calculated sales total is INR " + expectedPageTotal + "; the handwritten page total is INR " + handwrittenTotal + " (difference INR " + Math.abs(Number(calcDifference || 0)).toFixed(2) + ")." + (mismatchBrands.length ? listMismatchBrands : " Check the listed brand amounts against the scan.");
    } else if (pageAutoStatus === "MISMATCH") {
      totalExplanation = "Written brand amounts total INR " + writtenAmountTotal + "; the handwritten page total is INR " + handwrittenTotal + " (difference INR " + Math.abs(Number(lineDifference || 0)).toFixed(2) + ")." + (mismatchBrands.length ? listMismatchBrands : " The page total differs from its line amounts; check the entries on this page.");
    } else if (pageAutoStatus === "MATCH" && writtenTotalCheck === "MISMATCH") {
      totalExplanation = "The calculated sales total INR " + expectedPageTotal + " matches the handwritten page total. Written line amounts total INR " + writtenAmountTotal + " (difference INR " + Math.abs(Number(lineDifference || 0)).toFixed(2) + ")." + listMismatchBrands;
    } else if (pageAutoStatus === "MATCH") {
      totalExplanation = "Calculated sales total matches the handwritten page total." + (rateReviewRows.length ? " Some brand rates still need an approved-rate match." : "");
    } else if (governmentTotalCheck === "NEEDS INPUT" && writtenTotalCheck === "MATCH") {
      const brands = rateReviewRows.filter(row => Number(row.calculatedSold ?? row.sold) > 0).map(row => row.brand + (row.size ? " " + row.size : ""));
      totalExplanation = "Written brand amounts match the handwritten page total. The government-rate total needs an approved rate for: " + (brands.length ? brands.join(", ") + "." : "one or more unread values.") + (mismatchBrands.length ? " Brand check: " + mismatchBrands.join(", ") + "." : "");
    } else {
      totalExplanation = "The handwritten page total or one or more brand amounts could not be read clearly enough to check this page.";
    }
    const currentSummary = pageRecord?.correctedSummary
      ? { ...(pageRecord.dailySummary || {}), ...pageRecord.correctedSummary }
      : pageRecord?.dailySummary || null;
    const cashResult = pageNumber === 8
      ? calculateDailySummary(currentSummary, {
          confirmed: pageRecord?.summaryConfirmed,
          formulaEnabled: settings.cashSummaryFormulaEnabled,
        })
      : { status: "NOT APPLICABLE", expectedTotal: null, difference: null, explanation: "The final cash-total check applies to page 8." };
    if (pageNumber === 8 && pageRecord?.dailySummary) {
      updatePageSummary(db, documentId, pageNumber, {
        corrected: pageRecord.correctedSummary,
        confirmed: pageRecord.summaryConfirmed,
        status: cashResult.status,
        result: cashResult,
      });
    }
    return {
      pageNumber,
      pageStatus: pageRecord?.status || (pageRows.length ? "AWAITING VERIFICATION" : "AWAITING OCR"),
      category: pageRecord?.category || pageRows[0]?.category || "Register entries",
      documentType: pageRecord?.document_type || "unknown",
      registerDate: pageRecord?.register_date || null,
      handwrittenTotal,
      writtenAmountTotal,
      expectedPageTotal,
      writtenTotalCheck,
      governmentTotalCheck,
      pageAutoStatus,
      pageTotalStatus,
      pageTotalOverride,
      pageTotalDifference: calcDifference ?? lineDifference,
      verifiedAmountTotal: sumMoney(pageRows.filter(row => row.status === "CORRECT"), row => row.expectedAmount),
      verifiedStockTotal: sumMoney(pageRows.filter(row => row.status === "CORRECT"), row => row.stockValue),
      unverifiedAmountTotal: sumMoney(pageRows.filter(row => row.status !== "CORRECT"), row => row.amount),
      totalStatus: ["MATCH", "CONFIRMED CORRECT"].includes(pageTotalStatus) ? "CORRECT" : pageTotalStatus === "MISMATCH" ? "ERROR" : "NEEDS REVIEW",
      totalExplanation,
      dailySummaryOriginal: pageNumber === 8 ? pageRecord?.dailySummary || null : null,
      dailySummary: pageNumber === 8 ? currentSummary : null,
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
  const preliminaryMatches = rows.filter(row => !row.confirmed && row.preliminaryStatus === "PRELIMINARY MATCH");
  const possibleErrors = rows.filter(row => !row.confirmed && row.preliminaryStatus === "POSSIBLE ERROR");
  const mathMismatches = rows.filter(row => row.automaticStatus === "MISMATCH");
  const mathMatches = rows.filter(row => row.automaticStatus === "MATCH");
  const rowsNeedingInput = rows.filter(row => row.automaticStatus === "NEEDS INPUT");
  const rateChecksNeedingInput = rows.filter(row => ["NEEDS INPUT", "NEEDS REVIEW"].includes(row.rateStatus));
  const pageErrors = pages.filter(page => page.pageTotalStatus === "MISMATCH" || page.dailySummaryStatus === "ERROR");
  const pageChecksNeedingInput = pages.filter(page => page.pageTotalStatus === "NEEDS INPUT");
  const pagesNeedingRead = pages.filter(page => page.pageStatus !== "DONE");
  const cashSummaryPage = pages.find(page => page.pageNumber === 8 && page.dailySummary) || pages.find(page => page.dailySummary);
  const hasCashCheckToRun = document.pageCount >= 8;
  const cashNeedsInput = hasCashCheckToRun && (!cashSummaryPage || cashSummaryPage.dailySummaryStatus === "NEEDS REVIEW");
  const shortList = values => values.slice(0, 5).join(", ") + (values.length > 5 ? `, and ${values.length - 5} more` : "");
  const mismatchLabels = mathMismatches.map(row => row.brand + (row.size ? " " + row.size : "") + " (page " + row.pageNumber + ")");
  const pageMismatchLabels = pages.filter(page => page.pageTotalStatus === "MISMATCH").map(page => "page " + page.pageNumber);
  const inputRows = [...new Map([...rateChecksNeedingInput, ...rowsNeedingInput].map(row => [row.id, row])).values()];
  const inputLabels = inputRows.map(row => row.brand + (row.size ? " " + row.size : "") + " (page " + row.pageNumber + ")");
  const unreadPageLabels = pagesNeedingRead.map(page => "page " + page.pageNumber);
  const pageInputLabels = pageChecksNeedingInput.map(page => "page " + page.pageNumber);
  const finalCheckStatus = document.document_type === "supplier_invoice"
    ? "NOT A REGISTER"
    : mathMismatches.length || pageErrors.length
    ? "ERROR FOUND"
    : rowsNeedingInput.length || rateChecksNeedingInput.length || pageChecksNeedingInput.length || pagesNeedingRead.length || cashNeedsInput
      ? "NEEDS INPUT"
      : "NO ERRORS FOUND";
  const finalCheckExplanation = finalCheckStatus === "ERROR FOUND"
      ? [mismatchLabels.length ? "Brand checks: " + shortList(mismatchLabels) + "." : "", pageMismatchLabels.length ? "Page total errors: " + shortList(pageMismatchLabels) + "." : "", cashSummaryPage?.dailySummaryStatus === "ERROR" ? "Page 8 cash total is wrong." : "", inputLabels.length || pageInputLabels.length || unreadPageLabels.length || cashNeedsInput ? "Other rates or handwriting still need input below." : ""].filter(Boolean).join(" ")
    : finalCheckStatus === "NEEDS INPUT"
      ? [inputLabels.length ? "Rate or handwriting input: " + shortList(inputLabels) + "." : "", unreadPageLabels.length ? "Pages not read: " + shortList(unreadPageLabels) + "." : "", pageInputLabels.length ? "Page totals to check: " + shortList(pageInputLabels) + "." : "", cashNeedsInput ? "Page 8 cash values need input." : ""].filter(Boolean).join(" ") || "Open a page marked NEEDS INPUT to finish its check."
      : finalCheckStatus === "NOT A REGISTER"
        ? "This is a supplier invoice, so the daily register stock and cash checks do not apply."
        : "Every read brand, page total, and final cash total matches the formulas.";
  const version = rateData.version;
  const summary = {
    totalRows: rows.length,
    correct: correct.length,
    errors: errors.length,
    needsReview: review.length,
    preliminaryMatches: preliminaryMatches.length,
    possibleErrors: possibleErrors.length,
    mathMatches: mathMatches.length,
    mathMismatches: mathMismatches.length,
    rowsNeedingInput: rowsNeedingInput.length,
    rateChecksNeedingInput: rateChecksNeedingInput.length,
    pageErrors: pageErrors.length,
    pageChecksNeedingInput: pageChecksNeedingInput.length,
    pagesNeedingRead: pagesNeedingRead.length,
    cashNeedsInput,
    finalCheckStatus,
    finalCheckExplanation,
    pagesMatching: pages.filter(page => ["MATCH", "CONFIRMED CORRECT"].includes(page.pageTotalStatus)).length,
    pagesMismatching: pages.filter(page => page.pageTotalStatus === "MISMATCH").length,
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
    documentType: document.documentType === "supplier_invoice"
      ? "supplier_invoice"
      : document.documentType === "daily_register" || document.pageCount >= 3
        ? "daily_register"
        : document.documentType,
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
    { Item: "Preliminary math matches", English: String(report.summary.preliminaryMatches), తెలుగు: "ప్రాథమికంగా సరిపోయిన లెక్కలు", Value: report.summary.preliminaryMatches },
    { Item: "Possible calculation errors", English: String(report.summary.possibleErrors), తెలుగు: "సాధ్యమైన లెక్కల తప్పులు", Value: report.summary.possibleErrors },
    { Item: "Calculation errors", English: String(report.summary.errors), తెలుగు: "తప్పులు", Value: report.summary.errors },
    { Item: "Needs review", English: String(report.summary.needsReview), తెలుగు: "సమీక్ష అవసరం", Value: report.summary.needsReview },
    { Item: "Page total errors", English: String(report.summary.pageErrors), తెలుగు: "పేజీ మొత్తం లోపాలు", Value: report.summary.pageErrors },
    { Item: "Verified sales total", English: "INR " + report.summary.verifiedSales, తెలుగు: "ధృవీకరించిన అమ్మకాల మొత్తం", Value: report.summary.verifiedSales },
    { Item: "Verified closing stock value", English: "INR " + report.summary.verifiedStock, తెలుగు: "ధృవీకరించిన మిగిలిన నిల్వ విలువ", Value: report.summary.verifiedStock },
    { Item: "Unverified written amounts", English: "INR " + report.summary.unverifiedRecorded, తెలుగు: "ధృవీకరించని మొత్తాలు", Value: report.summary.unverifiedRecorded },
    { Item: "Page 8 cash summary", English: "Written total: INR " + (report.summary.dailyCashTotal ?? "Needs review") + "; check: " + report.summary.dailyCashStatus, తెలుగు: "పేజీ 8 నగదు సారాంశం", Value: report.summary.dailyCashTotal ?? "" },
    { Item: "Rule", English: "CB = OB + RB - Sold; sales amount = Sold × rate; stock still in the shop = CB × rate.", తెలుగు: "ముగింపు నిల్వ = ప్రారంభ నిల్వ + వచ్చిన నిల్వ − అమ్మిన పరిమాణం; అమ్మకాల మొత్తం = అమ్మిన పరిమాణం × ధర; దుకాణంలో మిగిలిన నిల్వ విలువ = ముగింపు నిల్వ × ధర.", Value: "" },
    { Item: "Totals note", English: "Unconfirmed rows and errors are excluded from verified totals.", తెలుగు: "నిర్ధారించని వరుసలు మరియు తప్పులు ధృవీకరించిన మొత్తాల్లో చేర్చబడవు.", Value: "" },
  ];
  const sheets = [{ name: "Summary", headers: ["Item", "English", "తెలుగు", "Value"], rows: summaryRows }];
  const headers = ["Record type", "OCR brand", "Corrected brand", "Category", "OCR size", "Corrected size", "OCR OB", "Corrected OB", "OCR RB", "Corrected RB", "GB", "OCR CB", "Corrected CB", "Calculated CB (OB+RB-Sold)", "OCR rate", "Corrected rate", "Approved rate used", "OCR sold", "Corrected sold", "Available stock (OB+RB)", "Sold from stock (OB+RB-CB)", "OCR amount", "Corrected amount", "Sales amount (Sold×approved rate)", "Difference", "Closing stock value (CB×approved rate)", "Counter 1", "Counter 2", "Cash summary total", "Cash summary expected", "Cash summary status", "Confidence", "Verified", "Status", "Explanation"];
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
      "Calculated CB (OB+RB-Sold)": row.calculatedClosing ?? "",
      "OCR rate": row.original?.rate ?? "",
      "Corrected rate": row.rate ?? "",
      "Approved rate used": row.governmentRate ?? "",
      "OCR sold": row.original?.sold ?? "",
      "Corrected sold": row.sold ?? "",
      "Available stock (OB+RB)": row.availableStock ?? "",
      "Sold from stock (OB+RB-CB)": row.calculatedSold ?? "",
      "OCR amount": row.original?.amount ?? "",
      "Corrected amount": row.amount ?? "",
      "Sales amount (Sold×approved rate)": row.expectedAmount ?? "",
      Difference: row.difference ?? "",
      "Closing stock value (CB×approved rate)": row.stockValue ?? "",
      Confidence: row.confidence ?? "",
      Verified: row.confirmed ? "Yes" : "No",
    Status: row.displayStatus || row.status,
      Explanation: row.explanation || "",
    }));
    sheetRows.push({
      "Record type": "Page total",
      "OCR brand": "Page total check: " + page.totalStatus,
      Category: page.category,
      "OCR amount": page.handwrittenTotal ?? "",
      "Sales amount (Sold×approved rate)": page.verifiedAmountTotal ?? "",
      "Closing stock value (CB×approved rate)": page.verifiedStockTotal ?? "",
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

