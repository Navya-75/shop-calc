const fs = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const run = promisify(execFile);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function money(value) { return value === null || value === undefined || value === "" ? "—" : "INR " + value; }

function pageHtml(page) {
  const rows = (page.rows || []).map(row => {
    const original = row.original || {};
    const brandLabel = original.brand && original.brand !== row.brand ? original.brand + " → " + row.brand : row.brand;
    const sizeLabel = original.size && original.size !== row.size ? original.size + " → " + row.size : row.size;
    const soldLabel = original.sold != null && String(original.sold) !== String(row.sold) ? String(original.sold) + " → " + String(row.sold) : row.sold;
    const amountLabel = original.amount != null && String(original.amount) !== String(row.amount) ? money(original.amount) + " → " + money(row.amount) : money(row.amount);
    const values = [
      brandLabel, sizeLabel, row.ob, row.rb, row.gb, row.cb, row.calculatedClosing, money(row.governmentRate),
      soldLabel, row.calculatedSold, amountLabel, money(row.expectedAmount), money(row.difference), money(row.stockValue),
    ];
    const cells = values.map(value => "<td>" + escapeHtml(value) + "</td>").join("");
    const displayStatus = row.displayStatus || row.status;
    const statusClass = displayStatus === "CORRECT" ? "good" : displayStatus === "ERROR" || displayStatus === "POSSIBLE ERROR" ? "bad" : "review";
    const explanation = row.explanation ? '<tr class="row-explanation"><td colspan="15"><strong>Why / next step:</strong> ' + escapeHtml(row.explanation) + "</td></tr>" : "";
    return "<tr>" + cells + '<td class="status ' + statusClass + '">' + escapeHtml(displayStatus) + "</td></tr>" + explanation;
  }).join("");
  let html = '<section class="report-page"><h2>Page ' + page.pageNumber + ": " + escapeHtml(page.category || "Register entries") + "</h2>";
  html += '<div class="subline">Handwritten page total: ' + money(page.handwrittenTotal) + " &nbsp; | &nbsp; Calculated sales for confirmed entries: " + money(page.verifiedAmountTotal) + " &nbsp; | &nbsp; Closing stock value (CB × rate): " + money(page.verifiedStockTotal) + "</div>";
  html += "<table><thead><tr><th>Brand (OCR → corrected)</th><th>Size</th><th>OB</th><th>RB</th><th>GB</th><th>CB written</th><th>CB from OB + RB − Sold</th><th>Approved rate</th><th>Sold written</th><th>Sold from OB + RB − CB</th><th>Sales amount written</th><th>Sales amount (Sold × rate)</th><th>Difference</th><th>Closing stock value (CB × rate)</th><th>Status</th></tr></thead><tbody>";
  html += rows || '<tr><td colspan="15">No product rows were extracted from this page.</td></tr>';
  html += "</tbody></table>";
  if ((page.notes || []).length) html += '<p class="notes">Page notes: ' + escapeHtml(page.notes.join("; ")) + "</p>";
  if (page.dailySummary) {
    html += '<h3>Cash and payment summary / నగదు మరియు చెల్లింపు సారాంశం</h3><table><thead><tr><th>Payment type</th><th>Counter 1</th><th>Counter 2</th></tr></thead><tbody>';
    for (const row of page.dailySummary.counterRows || []) {
      html += "<tr><td>" + escapeHtml(row.paymentType) + "</td><td>" + escapeHtml(row.counter1) + "</td><td>" + escapeHtml(row.counter2) + "</td></tr>";
    }
    html += "</tbody></table><div class=\"subline\">Other Cash: " + money(page.dailySummary.otherCash) + " &nbsp; | &nbsp; Expenditure: " + money(page.dailySummary.expenditure);
    html += " &nbsp; | &nbsp; Balance: " + money(page.dailySummary.balance) + " &nbsp; | &nbsp; Cash: " + money(page.dailySummary.cash);
    html += " &nbsp; | &nbsp; Written Total: " + money(page.dailySummary.total) + " &nbsp; | &nbsp; Expected: " + money(page.dailySummaryResult?.expectedTotal) + " &nbsp; | &nbsp; " + escapeHtml(page.dailySummaryStatus) + "</div>";
    html += '<p class="notes">' + escapeHtml(page.dailySummaryResult?.explanation || "Cash summary formula is pending confirmation.") + "</p>";
  }
  return html + "</section>";
}

function summaryCard(english, telugu, value) {
  return '<div class="card">' + escapeHtml(english) + '<strong>' + escapeHtml(value) + '</strong><span class="telugu">' + escapeHtml(telugu) + ": " + escapeHtml(value) + "</span></div>";
}

function makeHtml(report) {
  const summary = report.summary || {};
  const css = '@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font-family:"Nirmala UI","Gautami","Noto Sans Telugu","Arial",sans-serif;color:#25212a;font-size:10pt;margin:0}' +
    'h1{font-size:24pt;color:#6e1d3b;margin:0 0 4mm}h2{font-size:16pt;color:#6e1d3b;margin:0 0 3mm}' +
    '.cover{page-break-after:always}.meta{color:#635c63;font-size:11pt;margin-bottom:3mm}.summary-grid{display:grid;grid-template-columns:1fr 1fr;gap:1.5mm}' +
    '.card{border:1px solid #ded7dc;border-radius:3mm;padding:2mm}.card strong{display:block;font-size:12pt;margin-top:0}.telugu{display:block;font-family:"Nirmala UI","Gautami","Noto Sans Telugu","Arial",sans-serif;color:#543647;font-size:9pt}' +
    '.note{font-size:8pt;margin-top:2mm;padding:1.5mm;background:#fff4df;border-left:4px solid #ce7b16;break-inside:avoid;page-break-inside:avoid}.report-page{page-break-after:always}.report-page:last-child{page-break-after:auto}' +
    '.subline{margin-bottom:3mm;color:#5e5860;font-size:9pt}table{width:100%;border-collapse:collapse;table-layout:auto;font-size:8.5pt}' +
    'th{background:#6e1d3b;color:white;text-align:left}th,td{border:1px solid #d8d2d7;padding:2.2mm 1.5mm;vertical-align:top}' +
    'tr:nth-child(even){background:#faf8f9}.row-explanation td{font-size:8pt;background:#fff7e8}.status{font-weight:bold}.good{color:#1c7347}.bad{color:#b12c35}.review{color:#ae6500}.notes{font-size:8pt;color:#6b626b}';
  let html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Wine shop report</title><style>' + css + "</style></head><body>";
  html += '<section class="cover"><h1>Daily Wine Shop Account Report</h1>';
  html += '<div class="meta"><b>Source:</b> ' + escapeHtml(report.sourceFilename) + ' &nbsp; <b>Register date:</b> ' + escapeHtml(report.reportDate || "Needs review") + "<br>";
  html += '<b>Rate version:</b> ' + escapeHtml(report.rateVersionLabel || "Not available") + ' &nbsp; <b>Created:</b> ' + escapeHtml(report.createdAt || "") + "</div>";
  html += '<h2>Summary / <span class="telugu">సారాంశం</span></h2><div class="summary-grid">';
  html += summaryCard("Verified product rows", "సరైన లెక్కలు", String(summary.correct || 0));
  html += summaryCard("Preliminary math matches", "ప్రాథమికంగా సరిపోయిన లెక్కలు", String(summary.preliminaryMatches || 0));
  html += summaryCard("Possible errors", "సాధ్యమైన తప్పులు", String(summary.possibleErrors || 0));
  html += summaryCard("Calculation errors", "తప్పులు", String(summary.errors || 0));
  html += summaryCard("Needs review", "సమీక్ష అవసరం", String(summary.needsReview || 0));
  html += summaryCard("Verified sales total", "ధృవీకరించిన అమ్మకాల మొత్తం", money(summary.verifiedSales));
  html += summaryCard("Verified closing stock value", "ధృవీకరించిన మిగిలిన నిల్వ విలువ", money(summary.verifiedStock));
  html += summaryCard("Unverified written amounts", "ధృవీకరించని మొత్తాలు", money(summary.unverifiedRecorded));
  html += summaryCard("Page 8 cash total", "పేజీ 8 నగదు మొత్తం", money(summary.dailyCashTotal) + " · " + (summary.dailyCashStatus || "NEEDS REVIEW"));
  html += '</div><div class="note">Unconfirmed entries are shown separately and excluded from verified totals.</div></section>';
  for (const page of report.pages || []) html += pageHtml(page);
  return html + "</body></html>";
}

async function renderReportPdf(report, outputPath) {
  const htmlPath = outputPath + ".html";
  const userData = outputPath + ".edge";
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(htmlPath, makeHtml(report), "utf8");
  const edge = process.env.EDGE_PATH || (process.platform === "win32" ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" : "chromium");
  try {
    const args = [
      "--headless", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer",
      "--user-data-dir=" + userData, "--print-to-pdf=" + outputPath, pathToFileURL(htmlPath).href,
    ];
    if (process.platform !== "win32") args.unshift("--no-sandbox");
    await run(edge, args, { windowsHide: true, maxBuffer: 4_000_000, timeout: 120_000 });
    await fs.access(outputPath);
  } catch (error) {
    throw new Error("PDF export needs Microsoft Edge or Chrome installed. " + (error.message || ""));
  } finally {
    await fs.rm(htmlPath, { force: true }).catch(() => {});
    await fs.rm(userData, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { renderReportPdf, makeHtml };

