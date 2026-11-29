const state = {
  route: "dashboard",
  dashboard: null,
  documents: [],
  rates: [],
  rateVersion: null,
  reports: [],
  report: null,
  reportDocId: "",
  verifyDocId: "",
  verifyPage: 1,
  resultDocId: "",
  resultPage: 1,
  ratePage: 1,
  rateSearch: "",
  reportSearch: "",
  reportBrandSearch: "",
  reportDateSearch: "",
  resultBrandSearch: "",
  resultCategory: "All categories",
  resultStatus: "All statuses",
  categoryFilter: "All categories",
  selectedEntry: "",
  currentPageData: null,
  pageRotation: 0,
  currentJob: null,
  preview: null,
  toastTimer: null,
};
const content = document.getElementById("content");
const titles = {
  dashboard: "Dashboard", upload: "Upload Daily PDFs", verify: "Verify Extracted Data",
  results: "Calculation Results", rates: "Manage Government Rates", reports: "Previous Reports", settings: "Settings",
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
function money(value) {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(number) : "—";
}
function dateLabel(value) {
  if (!value) return "Not read yet";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(date);
}
function statusClass(status) {
  if (status === "CORRECT") return "status-correct";
  if (status === "ERROR") return "status-error";
  if (status === "NEEDS REVIEW" || status === "AWAITING OCR" || status === "READING PAGES" || status === "AWAITING VERIFICATION") return "status-review";
  return "status-neutral";
}
function pill(status) {
  const text = status || "AWAITING OCR";
  return '<span class="status-pill ' + statusClass(text) + '">' + esc(text) + "</span>";
}
function notice(message, kind = "") {
  const area = $("#notice-area");
  area.innerHTML = message ? '<div class="notice ' + kind + '">' + esc(message) + "</div>" : "";
}
function toast(message, isError = false) {
  let element = $("#toast");
  if (!element) {
    element = document.createElement("div");
    element.id = "toast";
    element.className = "toast";
    element.setAttribute("role", "status");
    document.body.appendChild(element);
  }
  element.textContent = message;
  element.style.background = isError ? "#a92334" : "#272128";
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => element.remove(), 3800);
}
async function api(url, options = {}) {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : await response.blob();
  if (!response.ok) throw new Error(data?.error || "The request could not be completed.");
  return data;
}
async function refreshWorkspace() {
  const data = await api("/api/dashboard");
  state.dashboard = data;
  state.documents = data.documents;
  state.rates = data.rates.rows;
  state.rateVersion = data.rates.version;
  state.reports = data.reports;
}
function nav(route) {
  state.route = route;
  $$("#page-title").forEach(el => el.textContent = titles[route] || "Dashboard");
  $$(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.route === route));
  render();
}
function heading(title, text) {
  return '<div><h2 class="page-heading">' + esc(title) + '</h2><p class="page-intro">' + esc(text) + "</p></div>";
}
function docLabel(doc) {
  const suffix = doc.isReference ? "Reference file" : "Uploaded file";
  const type = doc.documentType === "supplier_invoice" ? " · Supplier invoice" : "";
  return '<div><div class="table-main">' + esc(doc.filename) + '</div><div class="table-sub">' + suffix + type + " · " + (doc.pageCount || 0) + " pages</div></div>";
}
function docOptions(selected) {
  if (!state.documents.length) return '<option value="">No PDFs uploaded yet</option>';
  return state.documents.map(doc => '<option value="' + esc(doc.id) + '"' + (doc.id === selected ? " selected" : "") + ">" + esc(doc.filename) + " · " + esc(doc.documentType) + "</option>").join("");
}
function loading(message = "Loading your records…") {
  content.innerHTML = '<div class="loading">' + esc(message) + "</div>";
}
async function render() {
  $("#page-title").textContent = titles[state.route] || "Dashboard";
  try {
    if (!state.dashboard) await refreshWorkspace();
    if (state.route === "dashboard") return renderDashboard();
    if (state.route === "upload") return renderUpload();
    if (state.route === "verify") return renderVerify();
    if (state.route === "results") return renderResults();
    if (state.route === "rates") return renderRates();
    if (state.route === "reports") return renderReports();
    return renderSettings();
  } catch (error) {
    content.innerHTML = '<div class="notice error">' + esc(error.message) + "</div>";
  }
}
function renderDashboard() {
  const d = state.dashboard;
  const docs = state.documents;
  const processed = docs.reduce((sum, file) => sum + file.entryCount, 0);
  const correct = docs.reduce((sum, file) => sum + file.correctCount, 0);
  const errors = docs.reduce((sum, file) => sum + file.errorCount, 0);
  const review = docs.reduce((sum, file) => sum + file.reviewCount, 0);
  const lastDate = docs.find(file => file.registerDate)?.registerDate;
  const recent = docs.slice(0, 6);
  let html = '<div class="welcome-row"><div><h2>Good day. Let’s check today’s accounts.</h2><p>Your PDFs, rates, and saved reports are kept on this computer.</p></div><div class="action-row"><button class="button button-primary" data-go="upload">↑ &nbsp; Upload Daily PDFs</button><button class="button button-secondary" data-go="rates">₹ &nbsp; Update Government Rates</button></div></div>';
  if (!d.ocrConfigured) html += '<div class="notice warning">Handwriting recognition needs an API key. You can still review pages and edit rates. Add the key in the private .env file; setup steps are in Settings.</div>';
  if (!d.rates.version) html += '<div class="notice warning">No rate workbook has been loaded yet. Upload the government rates workbook on the Manage Government Rates page.</div>';
  html += '<div class="metric-grid">';
  html += metric("PDFs in workspace", docs.length, docs.filter(file => file.isReference).length + " reference files");
  html += metric("Brands processed", processed, lastDate ? "Latest register: " + dateLabel(lastDate) : "No pages read yet");
  html += metric("Correct", correct, "Confirmed rows");
  html += metric("Errors", errors, "Rows with a calculation mismatch", "bad");
  html += metric("Needs review", review, "Unread or unconfirmed rows", "review");
  html += '</div><div class="dashboard-grid"><section class="panel"><div class="panel-header"><h2>Recent PDFs</h2><button class="link-button" data-go="upload">View all PDFs</button></div>';
  html += '<div class="table-wrap"><table><thead><tr><th>File</th><th>Register date</th><th>Status</th><th></th></tr></thead><tbody>';
  if (!recent.length) html += '<tr><td colspan="4" class="table-empty">No PDFs uploaded yet. Select “Upload Daily PDFs” to begin.</td></tr>';
  else html += recent.map(doc => '<tr><td>' + docLabel(doc) + '</td><td>' + dateLabel(doc.registerDate) + '</td><td>' + pill(doc.status) + '</td><td><button class="button button-secondary button-small" data-review-doc="' + esc(doc.id) + '">Open</button></td></tr>').join("");
  html += '</tbody></table></div></section><section class="panel"><div class="panel-header"><h2>Quick actions</h2></div><div class="panel-body quick-actions">';
  html += '<button class="action-card" data-go="upload"><span class="action-icon">↑</span><span><strong>Upload daily PDFs</strong><small>Add one day or several days of handwritten registers.</small></span></button>';
  html += '<button class="action-card" data-go="rates"><span class="action-icon">₹</span><span><strong>Update government rates</strong><small>Edit one price or review a replacement workbook.</small></span></button>';
  html += '<button class="action-card" data-go="reports"><span class="action-icon">▣</span><span><strong>Open previous reports</strong><small>Download saved Excel and PDF reports.</small></span></button>';
  html += '<div class="notice" style="margin:4px 0 0">Rate version: ' + esc(state.rateVersion?.label || "No rate list") + "<br>Saved brands: " + state.rates.length + "</div></div></section></div>";
  content.innerHTML = html;
}
function metric(label, value, note, kind = "") {
  return '<div class="metric-card ' + kind + '"><div class="metric-label">' + esc(label) + '</div><div class="metric-value">' + esc(value) + '</div><div class="metric-note">' + esc(note) + "</div></div>";
}

function renderUpload() {
  const docs = state.documents;
  let html = heading("Add daily register PDFs", "Choose one or more scanned PDFs. Each original file is kept intact. You can read the handwriting after upload.");
  if (!state.dashboard.ocrConfigured) html += '<div class="notice warning">Automatic handwriting reading uses a paid API. You can still enter values manually from the scanned pages and use the calculations without OCR credits.</div>';
  html += '<form id="upload-form" class="panel"><div class="panel-body"><label class="drop-zone" id="drop-zone" for="pdf-files"><div class="drop-icon">↑</div><h2>Choose PDF files</h2><p>You can select several files at once. PDF files only.</p><span class="button button-primary">Browse PDFs</span><input class="upload-input" type="file" id="pdf-files" accept="application/pdf,.pdf" multiple></label><div id="selected-files" class="file-list"></div><div class="toolbar" style="margin:18px 0 0"><button class="button button-primary" type="submit">Save selected PDFs</button><span class="muted">Original files are not changed.</span></div></div></form>';
  html += '<section class="panel" style="margin-top:20px"><div class="panel-header"><h2>PDFs available</h2><span>' + docs.length + " files</span></div><div class=\"table-wrap\"><table><thead><tr><th>PDF file</th><th>Pages</th><th>Register date</th><th>Type</th><th>Status</th><th>Action</th></tr></thead><tbody>";
  html += docs.length ? docs.map(doc => '<tr><td>' + docLabel(doc) + '</td><td>' + doc.pageCount + '</td><td>' + dateLabel(doc.registerDate) + '</td><td>' + esc(doc.documentType.replace("_", " ")) + '</td><td>' + pill(doc.status) + '</td><td><button class="button button-secondary button-small" data-extract="' + esc(doc.id) + '">Read handwriting</button></td></tr>').join("") : '<tr><td colspan="6" class="table-empty">Upload your first register PDF to see it here.</td></tr>';
  html += "</tbody></table></div></section>";
  content.innerHTML = html;
  bindDropZone();
}
function bindDropZone() {
  const dropZone = $("#drop-zone");
  if (!dropZone) return;
  for (const name of ["dragenter", "dragover"]) dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.add("drag-over"); });
  for (const name of ["dragleave", "drop"]) dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.remove("drag-over"); });
  dropZone.addEventListener("drop", event => {
    const input = $("#pdf-files");
    const transfer = new DataTransfer();
    for (const file of event.dataTransfer.files) transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function renderVerify() {
  if (!state.verifyDocId && state.documents.length) state.verifyDocId = state.documents[0].id;
  if (!state.verifyDocId) {
    content.innerHTML = heading("Check the handwritten values", "Upload a PDF before reviewing extracted information.") + '<div class="panel empty-state"><h2>No PDFs to review</h2><p>Once a PDF is uploaded and read, compare each row with the original page.</p><button class="button button-primary" data-go="upload">Upload Daily PDFs</button></div>';
    return;
  }
  const doc = state.documents.find(item => item.id === state.verifyDocId);
  if (!doc) { state.verifyDocId = ""; return renderVerify(); }
  const pageCount = doc.pageCount || 1;
  state.verifyPage = Math.min(state.verifyPage, pageCount);
  const pageNumber = state.verifyPage;
  const pageData = await api("/api/documents/" + encodeURIComponent(doc.id) + "/pages/" + pageNumber);
  state.currentPageData = pageData.page;
  state.pageRotation = pageData.rotation || 0;
  let html = heading("Review the handwritten values", "Use OCR if configured, or enter rows manually from the scanned page. Confirm each row before it enters verified totals.");
  html += '<div class="toolbar"><label class="field" style="min-width:300px;margin:0"><span class="field-label">PDF file</span><select class="control-select" id="verify-document">' + docOptions(doc.id) + '</select></label><button class="button button-primary" data-extract="' + esc(doc.id) + '">↗ &nbsp; Read all pages</button>';
  html += '<span class="spacer"></span><span>' + doc.pageCount + " pages · " + esc(doc.filename) + "</span></div>";
  if (state.currentJob && state.currentJob.documentId === doc.id) html += '<div class="notice">Reading page ' + state.currentJob.current + " of " + state.currentJob.total + "… " + state.currentJob.completed + " completed.</div>";
  html += '<div class="page-tabs">';
  for (let p = 1; p <= pageCount; p++) html += '<button class="page-tab ' + (p === pageNumber ? "active" : "") + '" data-page="' + p + '">' + p + "</button>";
  html += "</div>";
  html += '<div class="two-col"><section class="panel image-panel"><div class="panel-header"><h2>Original scanned page ' + pageNumber + '</h2><div class="image-tools"><button class="button button-secondary button-small" data-rotate="-90" aria-label="Turn page left">↶</button><button class="button button-secondary button-small" data-rotate="90" aria-label="Turn page right">↷</button></div></div><div class="panel-body"><label class="field"><span>Make writing easier to see</span><input type="range" min="0.85" max="1.55" step="0.05" value="1.08" id="contrast-slider"></label><div class="image-scroll"><div class="source-page-wrap"><img id="source-image" class="source-page" src="/api/documents/' + encodeURIComponent(doc.id) + "/pages/" + pageNumber + "/image?v=" + Date.now() + '" alt="Original scanned PDF page ' + pageNumber + '"></div></div></div></section>';
  html += '<section><div class="panel" style="margin-bottom:14px"><div class="panel-header"><h2>Page ' + pageNumber + " details</h2>" + pill(pageData.page?.status || "AWAITING OCR") + "</div>";
  if (pageData.page?.handwrittenTotal != null) html += '<div class="panel-body">Handwritten page total: <strong>' + money(pageData.page.handwrittenTotal) + "</strong></div>";
  html += "</div>";
  if (!pageData.page) {
    html += '<div class="panel empty-state"><h2>This page has no entries yet</h2><p>Read it with the optional handwriting service or use the manual entry form below. The formulas run without OCR credits.</p></div>';
  } else if (!pageData.page.entries.length) {
    const pageError = (pageData.page.pageNotes || []).join("; ");
    const isOcrError = pageData.page.status === "OCR ERROR";
    html += '<div class="panel empty-state"><h2>' + (isOcrError ? "This page could not be read" : "No product rows were recognized on this page") + "</h2><p>" + esc(pageError || "Use the original image to check whether this page is a summary, an invoice, or a blank register page.") + "</p></div>";
  } else {
    html += '<div class="verify-list">';
    html += pageData.page.entries.map(entry => verifyCard(entry, pageData.rotation || 0)).join("");
    html += "</div>";
  }
  html += manualEntryForm(doc.id, pageNumber);
  if (pageData.page?.dailySummary || (pageNumber === 8 && pageCount === 8)) html += cashSummaryForm(pageData.page || {});
  html += "</section></div>";
  content.innerHTML = html;
  updateHighlight();
}
function verifyCard(entry, rotation) {
  const row = { ...entry.original, ...(entry.corrected || {}) };
  const fields = [
    ["brand", "Brand"], ["size", "Size"], ["ob", "OB"], ["rb", "RB"], ["gb", "GB"],
    ["cb", "CB"], ["rate", "Written rate"], ["sold", "Sold"], ["amount", "Written amount"],
  ];
  const inputs = fields.map(([key, label]) => '<div class="verify-field"><label for="' + entry.id + "-" + key + '">' + label + '</label><input id="' + entry.id + "-" + key + '" name="' + key + '" value="' + esc(row[key] ?? "") + '" autocomplete="off"></div>').join("");
  const normalizedSize = normalizeUiSize(row.size);
  const matchingRates = state.rates.filter(rate => normalizeUiSize(rate.size) === normalizedSize);
  const candidates = matchingRates.length ? matchingRates : state.rates;
  const selectedId = row.rateItemId || findExactRateId(row);
  const rateOptions = '<option value="">Choose the matching approved rate</option>' + candidates.map(rate => '<option value="' + rate.id + '"' + (Number(selectedId) === Number(rate.id) ? " selected" : "") + ">" + esc(rate.name + " · " + rate.size + " · ₹" + rate.rate) + "</option>").join("");
  const rateSelect = '<div class="verify-field"><label>Approved rate match</label><select name="rateItemId">' + rateOptions + "</select></div>";
  const note = (entry.reviewNotes || []).length ? '<div class="notice warning" style="margin:12px 0 0">Reading note: ' + esc(entry.reviewNotes.join("; ")) + "</div>" : "";
  const checkNote = entry.result?.explanation ? '<div class="notice warning" style="margin:12px 0 0"><strong>Calculation check:</strong> ' + esc(entry.result.explanation) + "</div>" : "";
  const box = entry.bbox ? '<div class="row-highlight" data-highlight="' + entry.id + '" data-x="' + entry.bbox.x + '" data-y="' + entry.bbox.y + '" data-w="' + entry.bbox.width + '" data-h="' + entry.bbox.height + '"></div>' : "";
  const sourceLabel = entry.confidence == null ? "Manual entry" : "OCR estimate: " + Math.round(entry.confidence * 100) + "%";
  return '<article class="verify-card ' + (state.selectedEntry === entry.id ? "selected" : "") + '" data-entry-card="' + entry.id + '" data-rotation="' + rotation + '">' +
    '<div class="verify-card-head"><strong>' + esc(row.brand || "Brand needs review") + " · " + esc(row.size || "Size unclear") + '</strong><span class="confidence">' + sourceLabel + "</span>" + pill(entry.status) + "</div>" +
    '<div class="verify-card-body"><form data-entry-form="' + entry.id + '"><div class="verify-fields">' + inputs + rateSelect + "</div>" + note + checkNote +
    '<div class="verify-actions"><button class="button button-primary button-small" type="button" data-confirm-entry="' + entry.id + '">Confirm and check</button><button class="button button-secondary button-small" type="button" data-review-entry="' + entry.id + '">Keep for review</button></div></form></div>' + box + "</article>";
}
function normalizeUiSize(value) {
  const text = String(value || "").toUpperCase().replace(/\s/g, "");
  return ({ Q: "750ML", P: "375ML", N: "180ML", D: "90ML", L: "1000ML", TIN: "500ML" })[text] || text;
}
function normalizeUiBrand(value) {
  return String(value || "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, " ").trim().replace(/\b(?:Q|P|N|D|L|TIN|JM|150|2L)\s*$/, "").replace(/\s+/g, "");
}
function findExactRateId(row) {
  const candidates = state.rates.filter(rate => normalizeUiSize(rate.size) === normalizeUiSize(row.size) && normalizeUiBrand(rate.name) === normalizeUiBrand(row.brand));
  return candidates.length === 1 ? candidates[0].id : "";
}
function manualEntryForm(documentId, pageNumber) {
  const fields = [
    ["brand", "Brand / product", "text", true], ["size", "Size (Q/P/N or ML)", "text", true],
    ["category", "Section / category", "text", false], ["ob", "OB", "number", false],
    ["rb", "RB", "number", false], ["gb", "GB (record only)", "number", false],
    ["cb", "CB", "number", false], ["rate", "Handwritten rate", "number", false],
    ["sold", "Sold", "number", false], ["amount", "Written amount", "number", false],
  ];
  const controls = fields.map(([name, label, type, required]) => '<div class="verify-field"><label for="manual-' + name + '">' + label + '</label><input id="manual-' + name + '" name="' + name + '" type="' + type + '"' + (type === "number" ? ' min="0" step="any"' : "") + (required ? " required" : "") + (name === "category" ? ' value="Register entries"' : "") + ' autocomplete="off"></div>').join("");
  return '<section class="panel" style="margin-top:16px"><div class="panel-header"><h2>Enter a brand manually</h2></div><div class="panel-body"><p>Use the scanned page at left to enter the handwritten values. This works without paid OCR credits; GB is recorded only.</p><form id="manual-entry-form" data-document="' + esc(documentId) + '" data-page="' + pageNumber + '"><div class="verify-fields">' + controls + '</div><button class="button button-primary button-small" type="submit">Add row and calculate</button></form></div></section>';
}
function cashSummaryForm(page) {
  const value = { ...(page.dailySummary || {}), ...(page.correctedSummary || {}) };
  const counterRows = value.counterRows?.length ? value.counterRows : Array.from({ length: 5 }, () => ({ paymentType: "", counter1: null, counter2: null }));
  let html = '<section class="panel" style="margin-top:16px"><div class="panel-header"><div><h2>Page 8 cash and payment summary</h2><div class="table-sub bilingual">Compare the handwritten figures before confirming. / చేతిరాత మొత్తాలను పరిశీలించి నిర్ధారించండి.</div></div>' + pill(page.summaryStatus || "NEEDS REVIEW") + '</div><div class="panel-body"><form data-summary-form data-counter-count="' + counterRows.length + '"><div class="verify-fields">';
  for (let index = 0; index < counterRows.length; index++) {
    const row = counterRows[index];
    html += '<div class="verify-field"><label>Payment type</label><input name="payment-type-' + index + '" placeholder="e.g. PhonePe" value="' + esc(row.paymentType ?? "") + '"></div>';
    html += '<div class="verify-field"><label>Counter 1</label><input name="counter-' + index + '-one" value="' + esc(row.counter1 ?? "") + '"></div>';
    html += '<div class="verify-field"><label>Counter 2</label><input name="counter-' + index + '-two" value="' + esc(row.counter2 ?? "") + '"></div>';
  }
  for (const [key, label] of [["otherCash","Other Cash"],["expenditure","Expenditure"],["balance","Balance"],["cash","Cash"],["total","Written Total"]]) {
    html += '<div class="verify-field"><label>' + label + '</label><input name="' + key + '" value="' + esc(value[key] ?? "") + '"></div>';
  }
  html += '</div><div class="notice warning" style="margin:13px 0 0">' + esc(page.dailySummaryResult?.explanation || "Cash total rule is waiting for confirmation.") + '</div><div class="verify-actions"><button type="button" class="button button-primary button-small" data-confirm-summary>Confirm cash figures</button><button type="button" class="button button-secondary button-small" data-review-summary>Keep for review</button></div></form></div></section>';
  return html;
}
function updateHighlight() {
  const image = $("#source-image");
  const wrapper = $(".source-page-wrap");
  if (!image || !wrapper) return;
  const box = $(".row-highlight[data-highlight='" + CSS.escape(state.selectedEntry) + "']");
  if (!box || !state.selectedEntry) { if (box) box.style.display = "none"; return; }
  const x = Number(box.dataset.x), y = Number(box.dataset.y), w = Number(box.dataset.w), h = Number(box.dataset.h);
  box.style.left = (x * 100) + "%";
  box.style.top = (y * 100) + "%";
  box.style.width = (w * 100) + "%";
  box.style.height = (h * 100) + "%";
  box.style.display = "block";
  const card = $('[data-entry-card="' + CSS.escape(state.selectedEntry) + '"]');
  $$(".verify-card").forEach(el => el.classList.toggle("selected", el === card));
}
async function saveCashSummary(confirmed) {
  const form = $("[data-summary-form]");
  if (!form) return;
  const formValues = Object.fromEntries(new FormData(form).entries());
  const original = state.currentPageData?.dailySummary || {};
  const counterRows = [];
  for (let index = 0; index < Number(form.dataset.counterCount || 0); index++) {
    const counter1 = formValues["counter-" + index + "-one"] === "" ? null : Number(formValues["counter-" + index + "-one"]);
    const counter2 = formValues["counter-" + index + "-two"] === "" ? null : Number(formValues["counter-" + index + "-two"]);
    const paymentType = String(formValues["payment-type-" + index] || "").trim();
    if (paymentType || counter1 !== null || counter2 !== null) counterRows.push({ paymentType: paymentType || "Payment " + (index + 1), counter1, counter2 });
  }
  const summary = { ...original, counterRows };
  for (const key of ["otherCash", "expenditure", "balance", "cash", "total"]) {
    const value = formValues[key];
    summary[key] = value === "" ? null : Number(value);
    if (summary[key] !== null && (!Number.isFinite(summary[key]) || summary[key] < 0)) return toast("Please enter a valid amount in the cash summary.", true);
  }
  for (const row of counterRows) {
    if ([row.counter1, row.counter2].some(number => number !== null && (!Number.isFinite(number) || number < 0))) return toast("Please enter a valid payment amount.", true);
  }
  await api("/api/documents/" + encodeURIComponent(state.verifyDocId) + "/pages/" + state.verifyPage + "/summary", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ summary, confirmed }),
  });
  await render();
  toast(confirmed ? "Cash figures saved for checking." : "Cash figures saved for review.");
}

async function renderResults() {
  if (!state.resultDocId && state.documents.length) state.resultDocId = state.documents[0].id;
  let html = heading("Calculation results", "Each readable brand is checked independently. Preliminary OCR results stay out of verified totals until you confirm the handwriting, and an error on one brand does not stop the others.");
  if (!state.resultDocId) {
    content.innerHTML = html + '<div class="panel empty-state"><h2>No PDF results yet</h2><p>Upload a daily register, read it, and confirm the handwriting first.</p><button class="button button-primary" data-go="upload">Upload Daily PDFs</button></div>';
    return;
  }
  const report = await api("/api/documents/" + encodeURIComponent(state.resultDocId) + "/results");
  state.report = report;
  html += '<div class="toolbar"><label class="field" style="min-width:300px;margin:0"><span class="field-label">PDF file</span><select id="result-document" class="control-select">' + docOptions(state.resultDocId) + "</select></label><span class=\"spacer\"></span>";
  html += '<button class="button button-secondary" data-download-doc-xlsx="' + esc(state.resultDocId) + '">Download Excel</button><button class="button button-secondary" data-download-doc-pdf="' + esc(state.resultDocId) + '">Download PDF</button><button class="button button-primary" data-save-report="' + esc(state.resultDocId) + '">Save report</button></div>';
  html += '<div class="summary-grid-small">';
  html += summaryBox("Correct brands", report.summary.correct, "status-correct");
  html += summaryBox("Calculation errors", report.summary.errors, "status-error");
  html += summaryBox("Needs review", report.summary.needsReview, "status-review");
  html += summaryBox("Page total errors", report.summary.pageErrors, report.summary.pageErrors ? "status-error" : "");
  html += summaryBox("Verified sales", money(report.summary.verifiedSales), "");
  html += summaryBox("Verified closing stock", money(report.summary.verifiedStock), "");
  html += summaryBox("Unverified amounts", money(report.summary.unverifiedRecorded), "");
  html += "</div>";
  html += '<div class="panel" style="margin-top:18px"><div class="panel-header"><h2>Page totals</h2><span>Each register page stays separate in Excel</span></div><div class="table-wrap"><table><thead><tr><th>Page</th><th>Category</th><th>Handwritten total</th><th>Confirmed total</th><th>Closing stock</th><th>Check</th><th>Cash summary</th></tr></thead><tbody>';
  html += report.pages.map(page => '<tr><td>' + page.pageNumber + '</td><td>' + esc(page.category) + '</td><td>' + money(page.handwrittenTotal) + '</td><td>' + money(page.verifiedAmountTotal) + '</td><td>' + money(page.verifiedStockTotal) + '</td><td>' + pill(page.totalStatus) + '</td><td>' + (page.dailySummary ? pill(page.dailySummaryStatus) : "—") + '</td></tr>').join("");
  html += '</tbody></table></div></div>';
  const resultCategories = ["All categories", ...new Set(report.rows.map(row => row.category || "Unassigned"))];
  html += '<div class="toolbar" style="margin-top:22px"><h2 style="margin:0">Brand-by-brand checks</h2><span class="spacer"></span><input class="control-input" style="max-width:250px" id="result-brand-search" placeholder="Search brand" value="' + esc(state.resultBrandSearch) + '"><label class="field" style="min-width:200px;margin:0"><span class="field-label">Show status</span><select id="result-status" class="control-select">' + ["All statuses","CORRECT","ERROR","NEEDS REVIEW"].map(status => '<option' + (status === state.resultStatus ? " selected" : "") + ">" + status + "</option>").join("") + '</select></label><label class="field" style="min-width:190px;margin:0"><span class="field-label">Category</span><select id="result-category" class="control-select">' + resultCategories.map(category => '<option' + (category === state.resultCategory ? " selected" : "") + ">" + esc(category) + "</option>").join("") + "</select></label></div>";
  html += '<div class="panel"><div class="table-wrap"><table id="results-table"><thead><tr><th>Page</th><th>Brand</th><th>Size</th><th>OB</th><th>RB</th><th>CB</th><th>Rate</th><th>Sold</th><th>Written amount</th><th>Expected</th><th>Stock value</th><th>Status</th><th>Why / next step</th><th></th></tr></thead><tbody>';
  html += report.rows.length ? report.rows.map(row => '<tr data-result-row data-status="' + esc(row.status) + '" data-category="' + esc(row.category || "Unassigned") + '" data-brand="' + esc(row.brand) + '"><td>' + row.pageNumber + '</td><td><div class="table-main">' + esc(row.brand) + '</div><div class="table-sub">' + esc(row.category) + '</div></td><td>' + esc(row.size) + '</td><td>' + esc(row.ob) + '</td><td>' + esc(row.rb) + '</td><td>' + esc(row.cb) + '</td><td>' + money(row.governmentRate) + '</td><td>' + esc(row.sold) + '</td><td>' + money(row.amount) + '</td><td>' + money(row.expectedAmount) + '</td><td>' + money(row.stockValue) + '</td><td>' + pill(row.status) + '</td><td class="result-explanation">' + esc(row.explanation) + '</td><td><button class="link-button" data-open-row="' + esc(row.id) + '" data-open-page="' + row.pageNumber + '">Review</button></td></tr>').join("") : '<tr><td colspan="14" class="table-empty">No entries have been extracted yet. Open Verify Extracted Data and read the PDF.</td></tr>';
  html += "</tbody></table></div></div>";
  content.innerHTML = html;
  applyResultFilters();
}
function applyResultFilters() {
  const search = state.resultBrandSearch.toLowerCase();
  $$("[data-result-row]").forEach(row => {
    const visible = (state.resultStatus === "All statuses" || row.dataset.status === state.resultStatus) &&
      (state.resultCategory === "All categories" || row.dataset.category === state.resultCategory) &&
      (!search || row.dataset.brand.toLowerCase().includes(search));
    row.hidden = !visible;
  });
}
function summaryBox(label, value, kind) {
  return '<div class="summary-box"><span>' + esc(label) + '</span><strong class="' + kind + '">' + esc(value) + "</strong></div>";
}

async function loadRates() {
  const data = await api("/api/rates");
  state.rates = data.rows;
  state.rateVersion = data.version;
}
function renderRates() {
  const rows = state.rates.filter(row =>
    (!state.rateSearch || (row.name + " " + row.size).toLowerCase().includes(state.rateSearch.toLowerCase())) &&
    (state.categoryFilter === "All categories" || row.category === state.categoryFilter));
  const pageSize = 30;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  state.ratePage = Math.min(state.ratePage, pageCount);
  const shown = rows.slice((state.ratePage - 1) * pageSize, state.ratePage * pageSize);
  const categories = ["All categories", ...new Set(state.rates.map(row => row.category || "Unassigned"))];
  let html = heading("Manage Government Rates", "The workbook prices are the unit rates used for new checks. Every edit creates a new rate version so saved reports keep their original rates.");
  html += '<div class="notice">Current source: <strong>' + esc(state.rateVersion?.source_file || state.rateVersion?.label || "No workbook loaded") + "</strong> · " + (state.rateVersion?.approved ? "Approved" : "Needs approval") + " · " + state.rates.length + " brands. The workbook quantity column is kept for reference; calculations use the rate column.</div>";
  html += '<div class="toolbar"><button class="button button-secondary" data-download-rates>Download latest Excel workbook</button><button class="button button-secondary" data-toggle-history>View rate history</button><span class="spacer"></span></div>';
  html += '<section class="panel"><div class="panel-header"><h2>Upload a replacement rate workbook</h2><span>Preview first; the current version stays saved</span></div><div class="panel-body"><form id="rate-upload-form" class="toolbar"><input id="rate-workbook" type="file" accept=".xlsx,.xlsm,.xls"><button class="button button-secondary" type="submit">Preview workbook</button></form><div id="rate-preview"></div></div></section>';
  html += '<section class="panel" style="margin-top:16px"><div class="panel-header"><h2>Add a brand or size</h2></div><div class="panel-body"><form id="add-rate-form" class="inline-form">';
  html += '<div class="field"><label>Brand name</label><input name="name" required></div><div class="field"><label>Size</label><input name="size" placeholder="750ML" required></div><div class="field"><label>Government rate</label><input name="rate" inputmode="decimal" type="number" min="0.01" step="0.01" required></div><div class="field"><label>Category</label><select name="category"><option>Unassigned</option><option>Brandy</option><option>Gin</option><option>Vodka</option><option>Whisky</option><option>Rum</option><option>Breezer</option><option>Wine</option><option>Beer</option></select></div><button class="button button-primary" type="submit">Add brand</button></form></div></section>';
  html += '<section class="panel" style="margin-top:16px"><div class="panel-header"><h2>Current rates</h2><span>' + rows.length + " matching brands</span></div><div class=\"panel-body\"><div class=\"filters\"><input class=\"control-input\" id=\"rate-search\" placeholder=\"Search brand or size\" value=\"" + esc(state.rateSearch) + "\"><select class=\"control-select\" id=\"category-filter\">" + categories.map(category => '<option' + (category === state.categoryFilter ? " selected" : "") + ">" + esc(category) + "</option>").join("") + "</select></div></div><div class=\"table-wrap\"><table class=\"rate-table\"><thead><tr><th>Brand</th><th>Size</th><th>Category</th><th>Workbook quantity</th><th>Government rate</th><th>Action</th></tr></thead><tbody>";
  html += shown.map(row => '<tr><td><input class="control-input small-input" data-rate-name="' + row.id + '" value="' + esc(row.name) + '"></td><td><input class="control-input small-input" data-rate-size="' + row.id + '" value="' + esc(row.size) + '"></td><td><select class="control-select small-input" data-rate-category="' + row.id + '">' + ["Unassigned","Brandy","Gin","Vodka","Whisky","Rum","Breezer","Wine","Beer"].map(c => '<option' + (c === row.category ? " selected" : "") + ">" + c + "</option>").join("") + '</select></td><td>' + esc(row.quantity ?? "—") + '</td><td><div class="field" style="margin:0"><input class="control-input small-input" type="number" min="0.01" step="0.01" data-rate-value="' + row.id + '" value="' + esc(row.rate) + '"></div></td><td><button class="button button-secondary button-small" data-save-rate="' + row.id + '">Save</button> <button class="button button-danger button-small" data-delete-rate="' + row.id + '">Delete</button></td></tr>').join("") || '<tr><td colspan="6" class="table-empty">No brands match this search.</td></tr>';
  html += '</tbody></table></div><div class="pagination"><span>Page ' + state.ratePage + " of " + pageCount + '</span><div><button class="button button-secondary button-small" data-rate-page="-1" ' + (state.ratePage === 1 ? "disabled" : "") + '>Previous</button> <button class="button button-secondary button-small" data-rate-page="1" ' + (state.ratePage === pageCount ? "disabled" : "") + '>Next</button></div></div></section>';
  html += '<div id="rate-history-panel"></div>';
  content.innerHTML = html;
}
async function showRateHistory() {
  const data = await api("/api/rates/history");
  const target = $("#rate-history-panel");
  if (!target) return;
  target.innerHTML = '<section class="panel" style="margin-top:16px"><div class="panel-header"><h2>Rate update history</h2></div><div class="table-wrap"><table><thead><tr><th>Version</th><th>Source</th><th>Date</th><th>Brands</th><th>Status</th></tr></thead><tbody>' +
    data.map(item => '<tr><td>' + esc(item.label) + '</td><td>' + esc(item.source_file || "Individual edits") + '</td><td>' + dateLabel(item.created_at) + '</td><td>' + item.count + '</td><td>' + (item.approved ? "Approved" : "Needs approval") + "</td></tr>").join("") +
    "</tbody></table></div></section>";
}

function renderReports() {
  const reportList = state.reports.filter(item =>
    (!state.reportSearch || item.sourceFilename.toLowerCase().includes(state.reportSearch.toLowerCase())) &&
    (!state.reportDateSearch || (item.reportDate || "").includes(state.reportDateSearch)) &&
    (!state.reportBrandSearch || (item.report.rows || []).some(row => String(row.brand || "").toLowerCase().includes(state.reportBrandSearch.toLowerCase()))));
  let html = heading("Previous Reports", "Saved reports keep the exact rate list used at the time. Download the same report as an eight-page Excel workbook and a readable PDF.");
  html += '<div class="toolbar"><label class="field" style="min-width:340px;margin:0"><span class="field-label">Create a report from a PDF</span><select id="report-document" class="control-select">' + docOptions(state.reportDocId) + "</select></label>";
  html += '<button class="button button-primary" data-create-report>Create report snapshot</button><span class="spacer"></span><input class="control-input" style="max-width:240px" id="report-search" placeholder="Search PDF filename" value="' + esc(state.reportSearch) + '"><input class="control-input" style="max-width:180px" id="report-date-search" type="date" value="' + esc(state.reportDateSearch) + '"><input class="control-input" style="max-width:220px" id="report-brand-search" placeholder="Search by brand" value="' + esc(state.reportBrandSearch) + '"></div>';
  html += '<div class="notice">The Excel file contains a bilingual summary and a separate worksheet for each page of the PDF. The PDF has the summary first, followed by the page-by-page results.</div>';
  html += '<section class="panel"><div class="panel-header"><h2>Saved reports</h2><span>' + reportList.length + " reports</span></div><div class=\"table-wrap\"><table><thead><tr><th>Register date</th><th>PDF file</th><th>Saved</th><th>Result rows</th><th>Verified stock</th><th>Downloads</th></tr></thead><tbody>";
  html += reportList.length ? reportList.map(item => '<tr><td>' + dateLabel(item.reportDate) + '</td><td>' + esc(item.sourceFilename) + '</td><td>' + dateLabel(item.createdAt) + '</td><td>' + esc(item.report.summary?.totalRows ?? 0) + '</td><td>' + money(item.report.summary?.verifiedStock) + '</td><td><button class="button button-secondary button-small" data-report-xlsx="' + esc(item.id) + '">Excel</button> <button class="button button-secondary button-small" data-report-pdf="' + esc(item.id) + '">PDF</button></td></tr>').join("") : '<tr><td colspan="6" class="table-empty">No saved reports match your search.</td></tr>';
  html += "</tbody></table></div></section>";
  content.innerHTML = html;
}

async function renderSettings() {
  const data = await api("/api/settings");
  const formulas = data.formulas;
  const hosted = data.deploymentMode === "hosted";
  let html = heading("Settings", hosted ? "This website is hosted securely. Uploaded records are kept in its persistent storage." : "Keep the website simple and private on this computer. The original PDFs and saved reports remain in the local data folder.");
  html += '<div class="settings-grid"><section class="panel"><div class="panel-header"><h2>Calculation rules</h2></div><div class="panel-body">';
  html += settingCheck("soldFormulaEnabled", "Check sold quantity", "Compare handwritten Sold with OB + RB − CB.", formulas.soldFormulaEnabled);
  html += settingCheck("amountFormulaEnabled", "Check written amount", "Compare the written amount with Sold × approved rate.", formulas.amountFormulaEnabled);
  html += settingCheck("stockValueEnabled", "Calculate closing stock value", "Calculate CB × approved rate for every confirmed brand.", formulas.stockValueEnabled);
  html += settingCheck("cashSummaryFormulaEnabled", "Check the page 8 cash total", "Compare TOTAL with payment amounts, Other Cash, Expenditure, Balance, and Cash. This check stays off until you confirm the rule.", formulas.cashSummaryFormulaEnabled);
  html += '<button class="button button-primary" id="save-settings" style="margin-top:14px">Save calculation settings</button>';
  html += '<div class="subsection"><h3>Report totals</h3><p class="bilingual">Each source page has its own subtotal check. Confirmed rows only appear in verified totals. Error and review rows remain visible separately.</p><p class="telugu">ప్రతి పేజీ మొత్తాన్ని విడిగా తనిఖీ చేస్తుంది. నిర్ధారించిన వరుసలే ధృవీకరించిన మొత్తాల్లో చేరతాయి.</p></div></div></section>';
  html += '<section class="panel"><div class="panel-header"><h2>Handwriting recognition</h2></div><div class="panel-body"><div class="subsection"><h3>Connection</h3><p>' + (data.ocrConfigured ? "Connected using model " + esc(data.model) + "." : "Not connected yet. Add your private API key to enable automatic reading.") + '</p><p class="muted">The API key is read by the server and is never shown on this page.</p></div>';
  html += hosted
    ? '<div class="subsection"><h3>Set up the handwriting service</h3><p>Add <code>OPENAI_API_KEY</code> to this service’s Environment settings in Render, then redeploy.</p><p class="notice warning">Each page image is sent to the selected vision service for transcription. Unclear values remain marked for review.</p></div>'
    : '<div class="subsection"><h3>Set up the handwriting service</h3><ol><li>Copy <code>.env.example</code> to a new file named <code>.env</code>.</li><li>Add your OpenAI API key after <code>OPENAI_API_KEY=</code>.</li><li>Save the file and restart this website.</li></ol><p class="notice warning">Each page image is sent to the selected vision service for transcription. Unclear values remain marked for review.</p></div>';
  html += '<div class="subsection"><p>You can skip the paid handwriting service and enter each brand from the scanned page manually. Calculation checks run locally without API credits.</p></div>';
  html += '<div class="subsection"><h3>Local storage</h3><p>' + esc(data.storagePath) + '</p><p>Workbook version: ' + esc(state.rateVersion?.label || "Not loaded") + '</p></div></div></section></div>';
  content.innerHTML = html;
}
function settingCheck(name, title, detail, checked) {
  return '<label class="checkbox-row"><input type="checkbox" data-setting="' + name + '"' + (checked ? " checked" : "") + '><span><strong>' + esc(title) + '</strong><br><span class="muted">' + esc(detail) + "</span></span></label><div style=\"height:13px\"></div>";
}

async function startExtraction(documentId) {
  try {
    const doc = state.documents.find(item => item.id === documentId);
    if (doc?.entryCount > 0 && !confirm("Reading the PDF again can replace existing rows on pages that are read successfully. Continue?")) return;
    const result = await api("/api/documents/" + encodeURIComponent(documentId) + "/extract", { method: "POST" });
    state.currentJob = { id: result.jobId, documentId, current: 0, total: result.pageCount, completed: 0 };
    toast("Started reading the pages. You can continue reviewing while it works.");
    pollJob(result.jobId);
    if (state.route !== "verify") nav("verify");
    else render();
  } catch (error) { toast(error.message, true); }
}
async function pollJob(jobId) {
  try {
    const job = await api("/api/jobs/" + encodeURIComponent(jobId));
    state.currentJob = job;
    if (state.route === "verify") render();
    if (job.status === "running") return setTimeout(() => pollJob(jobId), 1300);
    state.currentJob = null;
    await refreshWorkspace();
    if (job.status === "done") toast("Handwriting reading finished. Review every row before saving a report.");
    else toast(job.error || "Some pages could not be read. Check the page notes.", true);
    if (state.route === "verify" || state.route === "dashboard") render();
  } catch (error) { state.currentJob = null; toast(error.message, true); }
}
async function downloadFile(url, fallbackName) {
  const blob = await api(url);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fallbackName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}
async function saveEntry(entryId, confirmed) {
  const form = $('[data-entry-form="' + CSS.escape(entryId) + '"]');
  if (!form) return;
  const fields = Object.fromEntries(new FormData(form).entries());
  const numeric = ["ob", "rb", "gb", "cb", "rate", "sold", "amount"];
  for (const key of numeric) {
    if (fields[key] === "") fields[key] = null;
    else if (!Number.isFinite(Number(fields[key]))) return toast("Please enter a number in each amount field.", true);
    else fields[key] = Number(fields[key]);
  }
  fields.rateItemId = fields.rateItemId ? Number(fields.rateItemId) : null;
  const result = await api("/api/entries/" + encodeURIComponent(entryId) + "/verify", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fields, confirmed }),
  });
  await refreshWorkspace();
  toast(confirmed ? "This row was checked: " + result.status : "Saved for review.");
  await render();
}

content.addEventListener("change", async event => {
  const target = event.target;
  if (target.id === "pdf-files") {
    const list = $("#selected-files");
    list.innerHTML = Array.from(target.files || []).map(file => '<div class="file-row"><span>▤</span><span class="file-row-name">' + esc(file.name) + '</span><span>' + Math.ceil(file.size / 1024 / 1024) + " MB</span></div>").join("");
  }
  if (target.id === "verify-document") {
    state.verifyDocId = target.value; state.verifyPage = 1; state.selectedEntry = ""; return render();
  }
  if (target.id === "result-document") { state.resultDocId = target.value; return render(); }
  if (target.id === "report-document") state.reportDocId = target.value;
  if (target.id === "result-status") { state.resultStatus = target.value; return applyResultFilters(); }
  if (target.id === "result-category") { state.resultCategory = target.value; return applyResultFilters(); }
  if (target.id === "report-date-search") { state.reportDateSearch = target.value; return renderReports(); }
  if (target.id === "category-filter") { state.categoryFilter = target.value; state.ratePage = 1; return render(); }
  if (target.id === "contrast-slider") {
    const image = $("#source-image"); if (image) image.style.setProperty("--image-contrast", target.value);
  }
});
let searchTimer;
content.addEventListener("input", event => {
  if (event.target.id === "rate-search") {
    state.rateSearch = event.target.value; state.ratePage = 1;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { const pos = state.rateSearch.length; renderRates(); $("#rate-search")?.focus(); $("#rate-search")?.setSelectionRange(pos, pos); }, 180);
  }
  if (event.target.id === "report-search") {
    state.reportSearch = event.target.value;
    clearTimeout(searchTimer); searchTimer = setTimeout(() => renderReports(), 180);
  }
  if (event.target.id === "report-brand-search") {
    state.reportBrandSearch = event.target.value;
    clearTimeout(searchTimer); searchTimer = setTimeout(() => renderReports(), 180);
  }
  if (event.target.id === "result-brand-search") { state.resultBrandSearch = event.target.value; applyResultFilters(); }
});
content.addEventListener("click", async event => {
  const card = event.target.closest("[data-entry-card]");
  if (card && !event.target.closest("button,input,select")) { state.selectedEntry = card.dataset.entryCard; updateHighlight(); }
  const button = event.target.closest("button");
  if (!button) return;
  try {
    if (button.dataset.go) return nav(button.dataset.go);
    if (button.dataset.reviewDoc) { state.verifyDocId = button.dataset.reviewDoc; return nav("verify"); }
    if (button.dataset.extract) return startExtraction(button.dataset.extract);
    if (button.dataset.page) { state.verifyPage = Number(button.dataset.page); state.selectedEntry = ""; return render(); }
    if (button.dataset.entryCard) { state.selectedEntry = button.dataset.entryCard; return updateHighlight(); }
    if (button.dataset.confirmEntry) return saveEntry(button.dataset.confirmEntry, true);
    if (button.dataset.reviewEntry) return saveEntry(button.dataset.reviewEntry, false);
    if (button.hasAttribute("data-confirm-summary")) return saveCashSummary(true);
    if (button.hasAttribute("data-review-summary")) return saveCashSummary(false);
    if (button.dataset.openRow) {
      state.verifyDocId = state.resultDocId; state.verifyPage = Number(button.dataset.openPage); state.selectedEntry = button.dataset.openRow; return nav("verify");
    }
    if (button.dataset.rotate) {
      const current = state.pageRotation || 0;
      const rotation = (current + Number(button.dataset.rotate) + 360) % 360;
      const page = await api("/api/documents/" + encodeURIComponent(state.verifyDocId) + "/pages/" + state.verifyPage + "/rotation", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rotation }),
      });
      state.pageRotation = page.rotation; return render();
    }
    if (button.dataset.ratePage) { state.ratePage += Number(button.dataset.ratePage); return render(); }
    if (button.dataset.saveRate) {
      const id = button.dataset.saveRate;
      const name = $('[data-rate-name="' + id + '"]').value;
      const size = $('[data-rate-size="' + id + '"]').value;
      const category = $('[data-rate-category="' + id + '"]').value;
      const rate = $('[data-rate-value="' + id + '"]').value;
      await api("/api/rates/" + id, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, size, category, rate }) });
      await loadRates(); toast("Rate saved as a new version."); return render();
    }
    if (button.dataset.deleteRate) {
      if (!confirm("Delete this brand from the new rate version? Previous reports keep their saved rate.")) return;
      await api("/api/rates/" + button.dataset.deleteRate, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmed: true }) });
      await loadRates(); toast("Brand removed from the current rate list."); return render();
    }
    if (button.hasAttribute("data-download-rates")) return downloadFile("/api/rates/export.xlsx", "government-rates.xlsx");
    if (button.hasAttribute("data-toggle-history")) return showRateHistory();
    if (button.dataset.saveReport) {
      const saved = await api("/api/reports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documentId: button.dataset.saveReport }) });
      await refreshWorkspace(); toast("Report saved. Its rate list is now fixed in history."); return render();
    }
    if (button.dataset.downloadDocXlsx) return downloadFile("/api/documents/" + button.dataset.downloadDocXlsx + "/report.xlsx", "daily-register.xlsx");
    if (button.dataset.downloadDocPdf) return downloadFile("/api/documents/" + button.dataset.downloadDocPdf + "/report.pdf", "daily-register.pdf");
    if (button.dataset.reportXlsx) return downloadFile("/api/reports/" + button.dataset.reportXlsx + "/report.xlsx", "saved-report.xlsx");
    if (button.dataset.reportPdf) return downloadFile("/api/reports/" + button.dataset.reportPdf + "/report.pdf", "saved-report.pdf");
    if (button.hasAttribute("data-create-report")) {
      if (!state.reportDocId) return toast("Choose a PDF first.", true);
      await api("/api/reports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documentId: state.reportDocId }) });
      await refreshWorkspace(); toast("Report snapshot saved."); return render();
    }
    if (button.id === "save-settings") {
      const settings = {};
      $$("[data-setting]").forEach(input => settings[input.dataset.setting] = input.checked);
      await api("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) });
      toast("Calculation settings saved."); return;
    }
  } catch (error) { toast(error.message, true); }
});
content.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    if (event.target.id === "manual-entry-form") {
      const documentId = event.target.dataset.document;
      const pageNumber = Number(event.target.dataset.page);
      const fields = Object.fromEntries(new FormData(event.target).entries());
      await api("/api/documents/" + encodeURIComponent(documentId) + "/pages/" + pageNumber + "/manual-entries", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fields }),
      });
      state.verifyDocId = documentId; state.verifyPage = pageNumber;
      await refreshWorkspace(); toast("Manual brand row added. Review the handwriting and calculation."); return render();
    }
    if (event.target.id === "upload-form") {
      const input = $("#pdf-files");
      if (!input.files.length) return toast("Choose at least one PDF.", true);
      const form = new FormData();
      for (const file of input.files) form.append("pdfs", file);
      const result = await api("/api/uploads", { method: "POST", body: form });
      await refreshWorkspace(); toast(result.files.length + " PDF file(s) saved.");
      state.verifyDocId = result.files[0]?.id || state.verifyDocId;
      return nav("verify");
    }
    if (event.target.id === "add-rate-form") {
      const fields = Object.fromEntries(new FormData(event.target).entries());
      await api("/api/rates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fields) });
      await loadRates(); toast("Brand added to the current rate list."); return render();
    }
    if (event.target.id === "rate-upload-form") {
      const file = $("#rate-workbook").files[0];
      if (!file) return toast("Choose an Excel workbook first.", true);
      const form = new FormData(); form.append("workbook", file);
      const preview = await api("/api/rates/preview", { method: "POST", body: form });
      state.preview = preview;
      const target = $("#rate-preview");
      target.innerHTML = '<div class="notice ' + (preview.valid ? "success" : "warning") + '"><strong>Workbook preview</strong><div class="rate-update-preview"><div class="preview-stat"><strong>' + preview.sheetCount + '</strong> sheets</div><div class="preview-stat"><strong>' + preview.rows + '</strong> rate rows</div><div class="preview-stat"><strong>' + preview.errors.length + '</strong> issues to fix</div></div>';
      target.innerHTML += preview.errors.length ? '<ul>' + preview.errors.slice(0, 15).map(error => "<li>" + esc(error) + "</li>").join("") + "</ul>" : '<p>Workbook structure looks valid. Review the imported rates before saving this version.</p>';
      if (preview.valid) target.innerHTML += '<button type="button" class="button button-primary" data-commit-rates="' + esc(preview.previewId) + '">Approve and save this rate version</button>';
      target.innerHTML += "</div>";
      return;
    }
  } catch (error) { toast(error.message, true); }
});
content.addEventListener("click", async event => {
  const button = event.target.closest("[data-commit-rates]");
  if (!button) return;
  if (!confirm("Save this workbook as the approved rate list for new PDF checks? Previous reports will keep their saved rates.")) return;
  try {
    await api("/api/rates/commit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ previewId: button.dataset.commitRates, approve: true }) });
    await refreshWorkspace(); await loadRates(); state.preview = null; toast("New rate version saved. Previous reports are unchanged."); render();
  } catch (error) { toast(error.message, true); }
});

document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => nav(button.dataset.route)));
$("#theme-toggle").addEventListener("click", () => {
  const dark = document.body.dataset.theme !== "dark";
  document.body.dataset.theme = dark ? "dark" : "light";
  localStorage.setItem("wine-theme", dark ? "dark" : "light");
  $("#theme-toggle").innerHTML = '<span aria-hidden="true">' + (dark ? "☼" : "◐") + '</span><span>' + (dark ? "Light mode" : "Dark mode") + "</span>";
  $("#theme-toggle").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
});
const savedTheme = localStorage.getItem("wine-theme");
if (savedTheme === "dark") { document.body.dataset.theme = "dark"; $("#theme-toggle").innerHTML = '<span aria-hidden="true">☼</span><span>Light mode</span>'; }
$("#today-label").textContent = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date());
const dropZone = $("#drop-zone");
if (dropZone) {
  for (const name of ["dragenter", "dragover"]) dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.add("drag-over"); });
  for (const name of ["dragleave", "drop"]) dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.remove("drag-over"); });
  dropZone.addEventListener("drop", event => {
    const input = $("#pdf-files");
    const files = event.dataTransfer.files;
    if (files?.length) { input.files = files; input.dispatchEvent(new Event("change", { bubbles: true })); }
  });
}
api("/api/dashboard").then(data => { state.dashboard = data; state.documents = data.documents; state.rates = data.rates.rows; state.rateVersion = data.rates.version; state.reports = data.reports; render(); })
  .catch(error => { content.innerHTML = '<div class="notice error">' + esc(error.message) + "</div>"; });

