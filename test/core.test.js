const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { calculateEntry, calculateEntries, calculateDailySummary, multiplyMoney } = require("../server/lib/calculations");
const { toWorkbook } = require("../server/lib/report-builder");
const { makeHtml } = require("../server/lib/pdf-report");
const { openDatabase, seedRateWorkbook, seedDocument, upsertPageExtraction, updatePageTotalOverride } = require("../server/lib/db");
const { buildReport } = require("../server/lib/report-builder");

const rates = [{ id: 1, name: "MORPHEUSBLUE-Q", size: "750ML", rate: "1360", approved: true }];
const enabled = { soldFormulaEnabled: true, amountFormulaEnabled: true, stockValueEnabled: true };
const confirmed = {
  brand: "MORPHEUS BLUE", size: "Q", ob: 10, rb: 4, cb: 12, rate: 1360, sold: 2, amount: 2720,
  confirmed: true,
};

test("checks Sold, amount, and closing stock value with the approved workbook rate", () => {
  const result = calculateEntry(confirmed, rates, enabled);
  assert.equal(result.calculatedSold, 2);
  assert.equal(result.calculatedClosing, 12);
  assert.equal(result.expectedAmount, "2720.00");
  assert.equal(result.stockValue, "16320.00");
  assert.equal(result.status, "CORRECT");
});

test("derives sold from OB + RB - CB when the Sold cell is blank", () => {
  const result = calculateEntry({ ...confirmed, sold: null, confirmed: false }, rates, enabled);
  assert.equal(result.calculatedSold, 2);
  assert.equal(result.expectedAmount, "2720.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("one brand error does not stop other brands", () => {
  const wrong = { ...confirmed, amount: 2700 };
  const following = { ...confirmed, brand: "MORPHEUS BLUE", ob: 20, rb: 0, cb: 19, sold: 1, amount: 1360 };
  const result = calculateEntries([wrong, following], rates, enabled);
  assert.deepEqual(result.rows.map(row => row.status), ["ERROR", "CORRECT"]);
  assert.equal(result.totals.errors, 1);
  assert.equal(result.totals.correct, 1);
  assert.equal(result.totals.verifiedSales, "1360.00");
});

test("uncertain rows remain NEEDS REVIEW and stay out of verified totals", () => {
  const result = calculateEntries([{ ...confirmed, confirmed: false }], rates, enabled);
  assert.equal(result.rows[0].status, "NEEDS REVIEW");
  assert.equal(result.rows[0].stockValue, "16320.00");
  assert.equal(result.totals.verifiedStock, "0.00");
  assert.equal(result.totals.unverifiedRecorded, "2720.00");
});

test("an unapproved rate cannot produce a final amount or stock value", () => {
  const result = calculateEntry(confirmed, [{ ...rates[0], approved: false }], enabled);
  assert.equal(result.status, "NEEDS REVIEW");
  assert.equal(result.expectedAmount, null);
  assert.equal(result.stockValue, null);
});

test("brand and size matching handles printed Q/P/N size codes", () => {
  const result = calculateEntry({ ...confirmed, size: "Q", brand: "Morpheus Blue" }, rates, enabled);
  assert.equal(result.governmentRate, "1360");
  assert.equal(result.status, "CORRECT");
});

test("a unique near-exact government-rate name resolves a small OCR typo", () => {
  const result = calculateEntry({ ...confirmed, brand: "MORPHEOUS BLUE", confirmed: false }, rates, enabled);
  assert.equal(result.governmentRate, "1360");
  assert.equal(result.automaticStatus, "MATCH");
  assert.match(result.rateMatchNote, /only approved rate entry/);
});

test("a handwritten rate without an approved brand match is not reported as fully matched", () => {
  const result = calculateEntry({ ...confirmed, brand: "UNLISTED PRODUCT", rate: 1360, confirmed: false }, rates, enabled);
  assert.equal(result.expectedAmount, "2720.00");
  assert.equal(result.automaticStatus, "NEEDS INPUT");
  assert.match(result.explanation, /No approved government rate matches/);
});

test("zero net sales from opening plus received stock equal to closing stock add zero", () => {
  const result = calculateEntry({ ...confirmed, ob: 10, rb: null, cb: 10, sold: null, amount: null, confirmed: false }, rates, enabled);
  assert.equal(result.calculatedSold, 0);
  assert.equal(result.expectedAmount, "0.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("a written rate difference on an unsold row does not create a sales error", () => {
  const result = calculateEntry({ ...confirmed, ob: 10, rb: null, cb: 10, sold: null, amount: null, rate: 999 }, rates, enabled);
  assert.equal(result.calculatedSold, 0);
  assert.equal(result.expectedAmount, "0.00");
  assert.equal(result.stockValue, "13600.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("a handwritten sub-brand note defers a conflicting approved rate without a false red mismatch", () => {
  const afterDarkRate = [{ id: 14, name: "AFTER DARK-N", size: "180ML", rate: "210", approved: true }];
  const result = calculateEntry({
    brand: "AFTER DARK", size: "N", ob: 47, rb: null, cb: 46, rate: 280, sold: 1, amount: 280,
    confirmed: false, reviewNotes: ["Brand name includes handwritten note 'R.S.Beorup'"],
  }, afterDarkRate, enabled);
  assert.equal(result.expectedAmount, "280.00");
  assert.equal(result.difference, "0.00");
  assert.equal(result.rateStatus, "NEEDS INPUT");
  assert.equal(result.automaticStatus, "NEEDS INPUT");
  assert.match(result.explanation, /sub-brand/i);
  assert.equal(result.rateCandidates[0].rate, "210");

  const confirmedProduct = calculateEntry({
    brand: "AFTER DARK", size: "N", ob: 47, rb: null, cb: 46, rate: 280, sold: 1, amount: 280,
    confirmed: true, reviewNotes: ["Brand name includes handwritten note 'R.S.Beorup'"],
  }, afterDarkRate, enabled);
  assert.equal(confirmedProduct.expectedAmount, "210.00");
  assert.equal(confirmedProduct.automaticStatus, "MISMATCH");
});

test("an unreadable brand note on an unsold row does not block stock or page checks", () => {
  const result = calculateEntry({ ...confirmed, brand: "Unclear brand", ob: 10, rb: null, cb: 10, sold: null, amount: null, confirmed: false, confidence: 0.5, reviewNotes: ["Brand name is unclear"] }, rates, enabled);
  assert.equal(result.calculatedSold, 0);
  assert.equal(result.rateStatus, "NOT NEEDED FOR SALES");
  assert.equal(result.automaticStatus, "MATCH");
});

test("M.HOUSE ORANGE Q matches its orange government-rate row, not plain MH-Q", () => {
  const orangeRates = [
    { id: 10, name: "MHORANGE-Q", size: "750ML", rate: "850", approved: true },
    { id: 11, name: "MH-Q", size: "750ML", rate: "790", approved: true },
  ];
  const result = calculateEntry({ brand: "M.HOUSE ORANGE", size: "Q", ob: 21, rb: null, cb: 21, rate: 860, sold: null, amount: null, confirmed: false }, orangeRates, enabled);
  assert.equal(result.governmentRate, "850");
  assert.equal(result.calculatedSold, 0);
  assert.equal(result.expectedAmount, "0.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("Teacher's Highland Q uses the TEACHERS Q government rate", () => {
  const teachersRate = [{ id: 12, name: "TEACHERS-Q", size: "750ML", rate: "2510", approved: true }];
  const result = calculateEntry({ brand: "TEACHER'S HIGHLAND", size: "Q", ob: 56, rb: null, cb: 55, rate: 2510, sold: 1, amount: 2510, confirmed: false }, teachersRate, enabled);
  assert.equal(result.governmentRate, "2510");
  assert.equal(result.expectedAmount, "2510.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("MC D matches the MC whisky D government-rate row", () => {
  const mcRates = [{ id: 13, name: "MCWHD", size: "90ML", rate: "120", approved: true }];
  const result = calculateEntry({ brand: "MC", size: "D", ob: 384, rb: null, cb: 351, rate: 120, sold: 33, amount: 3960, confirmed: false }, mcRates, enabled);
  assert.equal(result.governmentRate, "120");
  assert.equal(result.expectedAmount, "3960.00");
  assert.equal(result.automaticStatus, "MATCH");
});

test("common register short names resolve to their exact approved workbook entries", () => {
  const shortNames = [
    { brand: "MANSION HOUSE", size: "Q", name: "MH-Q", rate: "790" },
    { brand: "ROYAL CHALLENGE", size: "N", name: "ROYALCHABLENDEDN", rate: "240" },
    { brand: "8 PM", size: "Q", name: "8PM RESERVE-Q", rate: "740" },
    { brand: "ICONIQ WHITE", size: "D", name: "ICONIQD", rate: "120" },
  ];
  for (const [index, item] of shortNames.entries()) {
    const result = calculateEntry({ ...confirmed, id: String(index), brand: item.brand, size: item.size, ob: 2, rb: null, cb: 1, sold: 1, rate: Number(item.rate), amount: Number(item.rate) }, [{ id: index + 20, name: item.name, size: ({ Q: "750ML", N: "180ML", D: "90ML" })[item.size], rate: item.rate, approved: true }], enabled);
    assert.equal(result.governmentRate, item.rate, item.brand);
    assert.equal(result.automaticStatus, "MATCH", item.brand);
  }
});

test("a numeric millilitre suffix in a beer label overrides a page section size", () => {
  const result = calculateEntry({ brand: "BIRA PLUS KF 330ML", size: null, ob: 2, rb: null, cb: 1, rate: 120, sold: 1, amount: 120, confirmed: true }, [
    { id: 25, name: "BIRA PLUS KF 330ML", size: "330ML", rate: "120", approved: true },
  ], enabled);
  assert.equal(result.matchedRateSize, "330ML");
  assert.equal(result.governmentRate, "120");
});

test("brand names that include their size suffix resolve to the exact approved rate", () => {
  const jamunRate = [{ id: 2, name: "MM JAMUN VODKA-N", size: "180ML", rate: "250", approved: true }];
  const result = calculateEntry({ brand: "MM LEMON Jamun N", size: null, ob: 28, rb: null, cb: 26, rate: 250, sold: 2, amount: 500, confirmed: true }, jamunRate, enabled);
  assert.equal(result.brand, "MM LEMON Jamun");
  assert.equal(result.matchedRateSize, "180ML");
  assert.equal(result.governmentRate, "250");
  assert.equal(result.expectedAmount, "500.00");
});

test("money multiplication uses decimal-safe arithmetic", () => {
  assert.equal(multiplyMoney("1.25", 4), "5.00");
  assert.equal(multiplyMoney("0.10", 3), "0.30");
  assert.equal(multiplyMoney("1.25", 1.5), null);
});

test("page 8 cash check remains off until its rule is enabled", () => {
  const summary = {
    counterRows: [{ paymentType: "Phone Pay", counter1: 100, counter2: 20 }],
    otherCash: 50, expenditure: 10, balance: 200, cash: 5, total: 385,
  };
  assert.equal(calculateDailySummary(summary, { confirmed: true, formulaEnabled: false }).status, "NEEDS REVIEW");
  assert.equal(calculateDailySummary(summary, { confirmed: true, formulaEnabled: true }).status, "CORRECT");
  assert.equal(calculateDailySummary({ ...summary, total: 390 }, { confirmed: true, formulaEnabled: true }).status, "ERROR");
});

test("page 8 cash total treats clear blank payment and cash cells as zero", () => {
  const summary = { counterRows: [], otherCash: 126475, expenditure: 200000, balance: 94506, cash: null, total: 420981, confidence: 0.95, reviewNotes: [] };
  const result = calculateDailySummary(summary, { confirmed: false, formulaEnabled: true });
  assert.equal(result.expectedTotal, "420981.00");
  assert.equal(result.status, "CORRECT");
});

test("report exports keep an English/Telugu summary and one worksheet per source page", () => {
  const product = {
    original: {}, brand: "MORPHEUS BLUE", size: "Q", ob: 10, rb: 4, gb: null, cb: 12,
    calculatedClosing: 12, governmentRate: "1360", sold: 2, calculatedSold: 2,
    amount: "2720", expectedAmount: "2720.00", difference: "0.00", stockValue: "16320.00",
    status: "CORRECT", displayStatus: "CORRECT", explanation: "Calculation matches.",
  };
  const report = {
    sourceFilename: "reference-register.pdf", reportDate: "2026-11-19", rateVersionLabel: "Book1.xlsx",
    summary: { correct: 0, errors: 0, needsReview: 0, pageErrors: 0, verifiedSales: "0.00", verifiedStock: "0.00", unverifiedRecorded: "0.00", dailyCashTotal: null, dailyCashStatus: "NEEDS REVIEW" },
    pages: Array.from({ length: 8 }, (_, index) => ({ pageNumber: index + 1, rows: index === 0 ? [product] : [], category: "Register entries" })),
  };
  const workbook = toWorkbook(report);
  assert.equal(workbook.sheets.length, 9);
  assert.equal(workbook.sheets[0].name, "Summary");
  assert.equal(workbook.sheets[1].name, "Page 1");
  assert.ok(workbook.sheets[0].rows.some(row => row.తెలుగు === "ధృవీకరించిన అమ్మకాల మొత్తం"));
  assert.equal(workbook.sheets[1].rows[0]["Calculated CB (OB+RB-Sold)"], 12);
  assert.equal(workbook.sheets[1].rows[0]["Sales amount (Sold×approved rate)"], "2720.00");
  assert.equal(workbook.sheets[1].rows[0]["Closing stock value (CB×approved rate)"], "16320.00");
  const html = makeHtml(report);
  assert.match(html, /సారాంశం/);
  assert.match(html, /Page 8/);
  assert.match(html, /CB from OB \+ RB − Sold/);
  assert.match(html, /Closing stock value \(CB × rate\)/);
});

test("supplier invoice entries remain for review and do not use register formulas", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wine-shop-invoice-"));
  const db = openDatabase(path.join(folder, "test.sqlite"));
  try {
    seedRateWorkbook(db, {
      workbookName: "Book1.xlsx",
      rows: [{ name: "HOBSONS-Q", size: "750ML", rate: 2400, quantity: 1 }],
    });
    const documentId = seedDocument(db, {
      filename: "supplier-invoice.pdf",
      path: path.join(folder, "supplier-invoice.pdf"),
      isReference: false,
      documentType: "unknown",
      pageCount: 1,
    });
    upsertPageExtraction(db, documentId, 1, {
      documentType: "supplier_invoice",
      category: "Supplier invoice",
      rows: [{ brand: "HOBSONS", size: "Q", ob: 1, rb: 1, cb: 1, rate: 2400, sold: 1, amount: 2400 }],
    });
    const report = buildReport(db, documentId);
    assert.equal(report.rows[0].status, "NEEDS REVIEW");
    assert.equal(report.rows[0].expectedAmount, null);
    assert.equal(report.rows[0].stockValue, null);
    assert.equal(report.summary.correct, 0);
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a manager can mark a checked handwritten page total correct and undo it", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wine-shop-page-total-"));
  const db = openDatabase(path.join(folder, "test.sqlite"));
  try {
    seedRateWorkbook(db, {
      workbookName: "Book1.xlsx",
      rows: [{ name: "TEACHERS-Q", size: "750ML", rate: 2510, quantity: 1 }],
    });
    const documentId = seedDocument(db, {
      filename: "daily-register.pdf", path: path.join(folder, "daily-register.pdf"), isReference: false,
      documentType: "daily_register", pageCount: 8,
    });
    upsertPageExtraction(db, documentId, 3, {
      documentType: "daily_register", category: "WHISKY", handwrittenPageTotal: 2500,
      rows: [{ brand: "TEACHER'S HIGHLAND", size: "Q", ob: 56, rb: null, cb: 55, sold: 1, rate: 2510, amount: 2510, confidence: 0.9 }],
    });
    let page = buildReport(db, documentId).pages[2];
    assert.equal(page.pageTotalStatus, "MISMATCH");
    updatePageTotalOverride(db, documentId, 3, "CORRECT");
    page = buildReport(db, documentId).pages[2];
    assert.equal(page.pageTotalStatus, "CONFIRMED CORRECT");
    assert.match(page.totalExplanation, /Marked correct by the manager/);
    updatePageTotalOverride(db, documentId, 3, null);
    assert.equal(buildReport(db, documentId).pages[2].pageTotalStatus, "MISMATCH");
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("reads all 264 actual rows from the provided Book1.xlsx workbook", () => {
  const script = path.join(__dirname, "..", "scripts", "workbook.ps1");
  const workbook = JSON.parse(execFileSync("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Mode", "Import", "-Path", path.join(__dirname, "..", "Book1.xlsx"),
  ], { encoding: "utf8", windowsHide: true, timeout: 60_000 }).trim().split(/\r?\n/).at(-1));
  assert.equal(workbook.sheetCount, 1);
  assert.equal(workbook.rows.length, 264);
  assert.deepEqual(workbook.rows[0], {
    name: "HOBSONS-Q", size: "750ML", rate: 2400, quantity: 1, category: "Unassigned",
    sourceSheet: "Sheet1", sourceRow: 2, approved: false,
  });
  assert.equal(workbook.rows.at(-1).name, "KFSTRONG-P");
});
