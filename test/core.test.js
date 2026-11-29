const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { calculateEntry, calculateEntries, calculateDailySummary, multiplyMoney } = require("../server/lib/calculations");
const { toWorkbook } = require("../server/lib/report-builder");
const { makeHtml } = require("../server/lib/pdf-report");
const { openDatabase, seedRateWorkbook, seedDocument, upsertPageExtraction } = require("../server/lib/db");
const { buildReport } = require("../server/lib/report-builder");
const { isBasicAuthAuthorized } = require("../server/lib/auth");

const rates = [{ id: 1, name: "MORPHEUSBLUE-Q", size: "750ML", rate: "1360", approved: true }];
const enabled = { soldFormulaEnabled: true, amountFormulaEnabled: true, stockValueEnabled: true };
const confirmed = {
  brand: "MORPHEUS BLUE", size: "Q", ob: 10, rb: 4, cb: 12, rate: 1360, sold: 2, amount: 2720,
  confirmed: true,
};

test("Render basic authentication accepts only the configured username and password", () => {
  const header = "Basic " + Buffer.from("owner:Example_Strong_Pass_123").toString("base64");
  assert.equal(isBasicAuthAuthorized(header, "owner", "Example_Strong_Pass_123"), true);
  assert.equal(isBasicAuthAuthorized(header, "owner", "wrong-password"), false);
  assert.equal(isBasicAuthAuthorized("Bearer token", "owner", "Example_Strong_Pass_123"), false);
  assert.equal(isBasicAuthAuthorized(header, null, null), false);
});

test("checks Sold, amount, and closing stock value with the approved workbook rate", () => {
  const result = calculateEntry(confirmed, rates, enabled);
  assert.equal(result.calculatedSold, 2);
  assert.equal(result.expectedAmount, "2720.00");
  assert.equal(result.stockValue, "16320.00");
  assert.equal(result.status, "CORRECT");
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

test("report exports keep an English/Telugu summary and one worksheet per source page", () => {
  const report = {
    sourceFilename: "reference-register.pdf", reportDate: "2026-11-19", rateVersionLabel: "Book1.xlsx",
    summary: { correct: 0, errors: 0, needsReview: 0, pageErrors: 0, verifiedSales: "0.00", verifiedStock: "0.00", unverifiedRecorded: "0.00", dailyCashTotal: null, dailyCashStatus: "NEEDS REVIEW" },
    pages: Array.from({ length: 8 }, (_, index) => ({ pageNumber: index + 1, rows: [], category: "Register entries" })),
  };
  const workbook = toWorkbook(report);
  assert.equal(workbook.sheets.length, 9);
  assert.equal(workbook.sheets[0].name, "Summary");
  assert.equal(workbook.sheets[1].name, "Page 1");
  assert.ok(workbook.sheets[0].rows.some(row => row.తెలుగు === "ధృవీకరించిన అమ్మకాల మొత్తం"));
  const html = makeHtml(report);
  assert.match(html, /సారాంశం/);
  assert.match(html, /Page 8/);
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
