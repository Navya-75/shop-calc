const state = {
  route: "dashboard",
  authEnabled: false,
  username: "",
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
  calculatedDocId: "",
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
  autoReadQueue: [],
  preview: null,
  toastTimer: null,
};
const content = document.getElementById("content");
const titles = {
  dashboard: "Dashboard", upload: "Upload Daily PDFs", verify: "Verify Extracted Data",
  results: "Calculation Results", rates: "Manage Government Rates", stock: "Stock in the shop", reports: "Previous Reports", settings: "Settings",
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
  if (["CORRECT", "MATCH", "MATCHED", "AMOUNTS MATCH", "CONFIRMED CORRECT", "MATH MATCH", "NO ERRORS FOUND"].includes(status)) return "status-correct";
  if (["ERROR", "OCR ERROR", "POSSIBLE ERROR", "MISMATCH", "ERROR FOUND", "MATH MISMATCH"].includes(status) || status.includes("MISMATCH")) return "status-error";
  if (["PRELIMINARY MATCH", "NEEDS REVIEW", "NEEDS INPUT", "AWAITING OCR", "READING PAGES", "AWAITING VERIFICATION", "NOT FULLY CHECKED"].includes(status)) return "status-review";
  return "status-neutral";
}
function mathStatusLabel(status) {
  if (status === "MATCH" || status === "MATH MATCH") return "MATCHED";
  if (status === "MISMATCH" || status === "MATH MISMATCH") return "MISMATCH";
  if (status === "NEEDS INPUT") return "NEEDS INPUT";
  if (status === "PRELIMINARY MATCH" || status === "MATH MATCH (PRELIMINARY)") return "MATCHED · CHECK READING";
  if (status === "POSSIBLE ERROR" || status === "MATH MISMATCH (CHECK READING)") return "MISMATCH · CHECK READING";
  if (status === "NEEDS REVIEW") return "NOT FULLY CHECKED";
  return status;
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
  if (response.status === 401 && url !== "/api/auth/login" && url !== "/api/auth/session") {
    window.location.replace("/login");
    throw new Error("Your sign-in has expired. Sign in again to continue.");
  }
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
  return state.documents.map(doc => '<option value="' + esc(doc.id) + '"' + (doc.id === selected ? " selected" : "") + ">" + esc(doc.filename) + " · " + doc.pageCount + " pages · " + esc(doc.documentType) + "</option>").join("");
}
function defaultRegisterDocumentId() {
  const uploadedRegister = state.documents.find(doc => !doc.isReference && doc.pageCount >= 3 && doc.documentType !== "supplier_invoice");
  const knownRegister = state.documents.find(doc => doc.documentType === "daily_register");
  const otherUploaded = state.documents.find(doc => !doc.isReference);
  return uploadedRegister?.id || knownRegister?.id || otherUploaded?.id || state.documents[0]?.id || "";
}
function loading(message = "Loading your records…") {
  content.innerHTML = '<div class="loading">' + esc(message) + "</div>";
}
function jobPageLabel(job) {
  const pages = Array.isArray(job.currentPages) && job.currentPages.length ? job.currentPages : [job.current];
  return pages.length > 1 ? "pages " + pages.join(", ") : "page " + pages[0];
}
function saveAutoReadQueue(activeDocumentId = "") {
  const ids = activeDocumentId ? [activeDocumentId, ...state.autoReadQueue.map(file => file.id)] : state.autoReadQueue.map(file => file.id);
  try { sessionStorage.setItem("wine-shop-auto-read-queue", JSON.stringify([...new Set(ids)])); } catch {}
}
function restoreAutoReadQueue() {
  try {
    const ids = JSON.parse(sessionStorage.getItem("wine-shop-auto-read-queue") || "[]");
    return Array.isArray(ids) ? ids.map(id => state.documents.find(file => file.id === id)).filter(Boolean) : [];
  } catch { return []; }
}
async function render() {
  $("#page-title").textContent = titles[state.route] || "Dashboard";
  try {
    if (!state.dashboard) await refreshWorkspace();
    if (state.route === "dashboard") return renderDashboard();
    if (state.route === "upload") return renderUpload();
    if (state.route === "verify") return renderVerify();
    if (state.route === "results") return renderResults();
    if (state.route === "stock") return renderStock();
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
  if (!d.ocrConfigured) html += '<div class="notice warning">Automatic page reading is not set up. Ask the site manager to connect the handwriting service before processing registers.</div>';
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
  let html = heading("Add daily register PDFs", "Choose scanned PDFs and save them. The website starts reading the pages automatically.");
  if (!state.dashboard.ocrConfigured) html += '<div class="notice warning">Automatic reading is not set up. Ask the site manager to connect the handwriting service; users do not need to enter the register values by hand.</div>';
  html += '<form id="upload-form" class="panel"><div class="panel-body"><label class="drop-zone" id="drop-zone" for="pdf-files"><div class="drop-icon">↑</div><h2>Choose PDF files</h2><p>You can select several files at once. PDF files only.</p><span class="button button-primary">Browse PDFs</span><input class="upload-input" type="file" id="pdf-files" accept="application/pdf,.pdf" multiple></label><div id="selected-files" class="file-list"></div><div class="toolbar" style="margin:18px 0 0"><button class="button button-primary" type="submit">Save selected PDFs</button><span class="muted">Original files are not changed.</span></div></div></form>';
  html += '<section class="panel" style="margin-top:20px"><div class="panel-header"><h2>PDFs available</h2><span>' + docs.length + " files</span></div><div class=\"table-wrap\"><table><thead><tr><th>PDF file</th><th>Pages</th><th>Register date</th><th>Type</th><th>Status</th><th>Action</th></tr></thead><tbody>";
  html += docs.length ? docs.map(doc => '<tr><td>' + docLabel(doc) + '</td><td>' + doc.pageCount + '</td><td>' + dateLabel(doc.registerDate) + '</td><td>' + esc(doc.documentType.replace("_", " ")) + '</td><td>' + pill(doc.status) + '</td><td><button class="button button-secondary button-small" data-extract="' + esc(doc.id) + '">Read handwriting</button> <button class="button button-danger button-small" data-delete-document="' + esc(doc.id) + '">Delete PDF</button></td></tr>').join("") : '<tr><td colspan="6" class="table-empty">Upload your first register PDF to see it here.</td></tr>';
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
  if (!state.verifyDocId && state.documents.length) {
    state.verifyDocId = defaultRegisterDocumentId();
    const firstDoc = state.documents.find(item => item.id === state.verifyDocId);
    state.verifyPage = firstDoc?.pageCount >= 8 ? 8 : 1;
  }
  if (!state.verifyDocId) {
    content.innerHTML = heading("Check the handwritten values", "Upload a PDF before reviewing extracted information.") + '<div class="panel empty-state"><h2>No PDFs to review</h2><p>Once a PDF is uploaded and read, compare each row with the original page.</p><button class="button button-primary" data-go="upload">Upload Daily PDFs</button></div>';
    return;
  }
  const doc = state.documents.find(item => item.id === state.verifyDocId);
  if (!doc) { state.verifyDocId = ""; return renderVerify(); }
  state.resultDocId = doc.id;
  const pageCount = doc.pageCount || 1;
  state.verifyPage = Math.min(state.verifyPage, pageCount);
  const pageNumber = state.verifyPage;
  const documentJobRunning = state.currentJob?.documentId === doc.id && state.currentJob.status === "running";
  if (!documentJobRunning && state.calculatedDocId !== doc.id && doc.status !== "READING PAGES") {
    state.report = await api("/api/documents/" + encodeURIComponent(doc.id) + "/results");
    state.calculatedDocId = doc.id;
  }
  const pageData = await api("/api/documents/" + encodeURIComponent(doc.id) + "/pages/" + pageNumber);
  state.currentPageData = pageData.page;
  state.pageRotation = pageData.rotation || 0;
  let html = heading("Automatic register check", "The app checks every brand and page total. Only open a red mismatch or a value marked NEEDS INPUT.");
  const readAction = documentJobRunning ? "Reading pages…" : doc.entryCount > 0 || doc.status === "AWAITING VERIFICATION" ? "Retry unread pages" : "Read all pages";
  html += '<div class="toolbar"><label class="field" style="min-width:300px;margin:0"><span class="field-label">PDF file</span><select class="control-select" id="verify-document">' + docOptions(doc.id) + '</select></label><button class="button button-primary" data-extract="' + esc(doc.id) + '"' + (documentJobRunning ? " disabled" : "") + '>↗ &nbsp; ' + readAction + '</button>';
  html += '<span class="spacer"></span><span>' + doc.pageCount + " pages · " + esc(doc.filename) + "</span></div>";
  html += '<div class="toolbar page-navigation"><button class="button button-secondary button-small" data-back-results>← Calculation results</button><button class="button button-secondary button-small" data-page="' + Math.max(1, pageNumber - 1) + '"' + (pageNumber <= 1 ? " disabled" : "") + '>← Previous page</button><span class="muted">Page ' + pageNumber + ' of ' + pageCount + '</span><button class="button button-secondary button-small" data-page="' + Math.min(pageCount, pageNumber + 1) + '"' + (pageNumber >= pageCount ? " disabled" : "") + '>Next page →</button></div>';
  if (state.currentJob && state.currentJob.status === "running") html += '<div id="job-progress" class="notice">' + (state.currentJob.retrying ? "The handwriting service is busy. Retrying unread pages automatically…" : "Reading " + esc(state.currentJob.filename || state.documents.find(item => item.id === state.currentJob.documentId)?.filename || "PDF") + ": " + esc(jobPageLabel(state.currentJob)) + " of " + state.currentJob.total + "… " + state.currentJob.completed + " completed.") + "</div>";
  html += '<div class="notice">Stock check: OB + RB − Sold = CB. Sales amount = Sold × government rate. Stock in the shop = CB × approved government rate. Page 8 contains the final cash total.</div>';
  html += '<div class="page-tabs">';
  for (let p = 1; p <= pageCount; p++) html += '<button class="page-tab ' + (p === pageNumber ? "active" : "") + (p === 8 ? " page-tab-total" : "") + '" data-page="' + p + '"' + (p === 8 ? ' title="Totals and cash page"' : "") + '>' + (p === 8 ? "8 · TOTALS" : p) + "</button>";
  html += "</div>";
  html += '<div class="two-col"><section class="panel image-panel"><div class="panel-header"><h2>Original scanned page ' + pageNumber + '</h2><div class="image-tools"><button class="button button-secondary button-small" data-rotate="-90" aria-label="Turn page left">↶</button><button class="button button-secondary button-small" data-rotate="90" aria-label="Turn page right">↷</button></div></div><div class="panel-body"><label class="field"><span>Make writing easier to see</span><input type="range" min="0.85" max="1.55" step="0.05" value="1.08" id="contrast-slider"></label><div class="image-scroll"><div class="source-page-wrap"><img id="source-image" class="source-page" src="/api/documents/' + encodeURIComponent(doc.id) + "/pages/" + pageNumber + '/image" alt="Original scanned PDF page ' + pageNumber + '"></div></div></div></section>';
  html += '<section><div class="panel" style="margin-bottom:14px"><div class="panel-header"><h2>Page ' + pageNumber + " details</h2>" + pill(pageData.page?.status || "AWAITING OCR") + "</div>";
  if (pageData.page?.handwrittenTotal != null) html += '<div class="panel-body">Handwritten page total: <strong>' + money(pageData.page.handwrittenTotal) + "</strong></div>";
  html += "</div>";
  if (pageNumber === 8) html += cashSummaryForm(pageData.page || {});
  if (!pageData.page) {
    html += '<div class="panel empty-state"><h2>This page has not been read yet</h2><p>New uploads start reading automatically. Use the button above only to retry an older unread PDF.</p></div>';
  } else if (!pageData.page.entries.length) {
    const pageError = (pageData.page.pageNotes || []).join("; ");
    const isOcrError = pageData.page.status === "OCR ERROR";
    const freeLimit = /free-tier request limit|quota|resource_exhausted/i.test(pageError);
    const temporarilyBusy = /temporarily busy|high demand|still busy|did not respond|timeout/i.test(pageError);
    const explanation = isOcrError
      ? freeLimit
        ? "Google’s free-tier request limit was reached. No calculation is reported for this page yet. Wait for the limit to reset, then choose “Retry unread pages” once; already-read pages will be kept."
        : temporarilyBusy
          ? "Google’s handwriting service stayed busy after an automatic retry. Already-read pages are kept. Wait a little, then choose “Retry unread pages” once."
          : "No values were transcribed, so a calculation cannot be checked yet. New uploads are read automatically; choose “Retry unread pages” only if this older PDF still has unread pages."
      : "Use the original image to check whether this page is a summary, an invoice, or a blank register page.";
    html += '<div class="panel empty-state"><h2>' + (isOcrError ? "This page could not be read" : "No product rows were recognized on this page") + "</h2><p>" + esc(explanation) + "</p>" + (pageError ? '<p class="muted">Service detail: ' + esc(pageError) + "</p>" : "") + "</div>";
  } else {
    html += '<div class="verify-list">';
    html += pageData.page.entries.map(entry => verifyCard(entry, pageData.rotation || 0)).join("");
    html += "</div>";
  }
  html += manualEntryForm(doc.id, pageNumber);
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
  const selectedId = row.rateItemId || findExactRateId(row);
  const selectedRate = state.rates.find(rate => rate.approved && Number(rate.id) === Number(selectedId));
  const selectedRateText = selectedRate ? selectedRate.name + " · " + selectedRate.size + " · ₹" + selectedRate.rate : "No approved rate matched yet.";
  const rateSelect = '<div class="verify-field rate-match-field" data-rate-match><label>Find approved government rate</label><input class="control-input" type="search" data-rate-search placeholder="Search brand or size" autocomplete="off"><input type="hidden" name="rateItemId" value="' + esc(selectedRate?.id || "") + '"><div class="rate-match-selected" data-rate-match-selected>' + esc(selectedRateText) + '</div><div class="rate-match-results" data-rate-match-results hidden></div><button class="link-button" type="button" data-clear-rate-match>Clear rate match</button><small class="muted">Rate matching is optional. Save the handwriting values now and match a rate later if needed.</small></div>';
  const isMismatch = entry.result?.automaticStatus === "MISMATCH";
  const needsInput = entry.result?.automaticStatus === "NEEDS INPUT";
  const note = (entry.reviewNotes || []).length && (isMismatch || needsInput) ? '<div class="notice warning" style="margin:12px 0 0">Check reading: ' + esc(entry.reviewNotes.join("; ")) + "</div>" : "";
  const checkKind = entry.result?.automaticStatus === "MISMATCH" ? "error" : entry.result?.automaticStatus === "MATCH" ? "success" : "warning";
  const checkNote = isMismatch || needsInput ? '<div class="notice ' + checkKind + '" style="margin:12px 0 0">' + esc(entry.result?.explanation || "Check the written values against the scan.") + "</div>" : "";
  const box = entry.bbox ? '<div class="row-highlight" style="display:none" data-highlight="' + entry.id + '" data-x="' + entry.bbox.x + '" data-y="' + entry.bbox.y + '" data-w="' + entry.bbox.width + '" data-h="' + entry.bbox.height + '"></div>' : "";
  const sourceLabel = entry.confidence == null ? '<span class="confidence">Manual</span>' : "";
  const selected = state.selectedEntry === entry.id;
  return '<article class="verify-card ' + (state.selectedEntry === entry.id ? "selected" : "") + '" data-entry-card="' + entry.id + '" data-rotation="' + rotation + '">' +
    '<div class="verify-card-head"><strong>' + esc(row.brand || "Brand needs review") + " · " + esc(row.size || "Size unclear") + '</strong>' + sourceLabel + pill(mathStatusLabel(entry.result?.automaticStatus || entry.status)) + "</div>" +
    '<div class="verify-card-body">' + note + checkNote + '<details class="correction-details"' + (selected ? " open" : "") + '><summary>Correct a misread value</summary><form data-entry-form="' + entry.id + '"><div class="verify-fields">' + inputs + rateSelect + "</div>" +
    '<div class="verify-actions"><button class="button button-primary button-small" type="submit">Save values and check</button></div></form></details></div>' + box + "</article>";
}
function renderRateMatchOptions(input) {
  const container = input.closest("[data-rate-match]");
  const results = container?.querySelector("[data-rate-match-results]");
  if (!results) return;
  const query = normalizeUiBrand(input.value) || normalizeUiSize(input.value).replace(/[^A-Z0-9]/g, "");
  if (query.length < 2) {
    results.innerHTML = '<div class="rate-match-empty">Type at least 2 letters to search.</div>';
    results.hidden = false;
    return;
  }
  const enteredSize = normalizeUiSize(input.closest("[data-entry-form]")?.querySelector('[name="size"]')?.value || "");
  const matches = state.rates.filter(rate => rate.approved && (normalizeUiBrand(rate.name).includes(query) || normalizeUiSize(rate.size).replace(/[^A-Z0-9]/g, "").includes(query)))
    .sort((left, right) => Number(normalizeUiSize(right.size) === enteredSize) - Number(normalizeUiSize(left.size) === enteredSize) || left.name.localeCompare(right.name))
    .slice(0, 15);
  results.innerHTML = matches.length
    ? matches.map(rate => '<button class="rate-match-option" type="button" data-match-rate-choice="' + rate.id + '"><span>' + esc(rate.name + " · " + rate.size + " · ₹" + rate.rate) + '</span><strong>Match</strong></button>').join("")
    : '<div class="rate-match-empty">No approved rates found. You can still save the values.</div>';
  results.hidden = false;
}
function renderStockRateOptions(input) {
  const entryId = input.dataset.stockRateSearch;
  const container = input.closest("[data-stock-rate-editor]");
  const results = container?.querySelector("[data-stock-rate-results]");
  const row = state.report?.rows.find(item => item.id === entryId);
  if (!results || !row) return;
  const query = normalizeUiBrand(input.value) || normalizeUiSize(input.value).replace(/[^A-Z0-9]/g, "");
  if (query.length < 2) {
    results.innerHTML = '<div class="rate-match-empty">Type at least 2 letters to search.</div>';
    results.hidden = false;
    return;
  }
  const enteredSize = normalizeUiSize(row.size || "");
  const matches = state.rates.filter(rate => rate.approved && (normalizeUiBrand(rate.name).includes(query) || normalizeUiSize(rate.size).replace(/[^A-Z0-9]/g, "").includes(query)))
    .sort((left, right) => Number(normalizeUiSize(right.size) === enteredSize) - Number(normalizeUiSize(left.size) === enteredSize) || left.name.localeCompare(right.name))
    .slice(0, 15);
  results.innerHTML = matches.length
    ? matches.map(rate => '<button class="rate-match-option" type="button" data-stock-rate-choice="' + rate.id + '" data-stock-entry="' + esc(entryId) + '"><span>' + esc(rate.name + " · " + rate.size + " · ₹" + rate.rate) + '</span><strong>Match</strong></button>').join("")
    : '<div class="rate-match-empty">No approved rates found.</div>';
  results.hidden = false;
}
async function saveStockRow(entryId, button) {
  const row = state.report?.rows.find(item => item.id === entryId);
  const cbInput = $('[data-stock-cb="' + CSS.escape(entryId) + '"]');
  const rateInput = $('[data-stock-rate-id="' + CSS.escape(entryId) + '"]');
  if (!row || !cbInput || !rateInput) return;
  const cbText = cbInput.value.trim();
  const cb = cbText === "" ? null : Number(cbText);
  if (cb !== null && (!Number.isInteger(cb) || cb < 0)) return toast("CB must be a whole number zero or greater.", true);
  const fields = {
    brand: row.brand ?? "",
    size: row.size ?? "",
    ob: row.ob ?? null,
    rb: row.rb ?? null,
    gb: row.gb ?? null,
    cb,
    rate: row.rate ?? null,
    sold: row.sold ?? null,
    amount: row.amount ?? null,
    rateItemId: rateInput.value ? Number(rateInput.value) : null,
  };
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const result = await api("/api/entries/" + encodeURIComponent(entryId) + "/verify", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fields, confirmed: true }),
    });
    state.report = result.report;
    state.calculatedDocId = state.resultDocId;
    await refreshWorkspace();
    await render();
    toast("Brand updated. The stock value has been recalculated.");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Save";
    toast(error.message, true);
  }
}
function normalizeUiSize(value) {
  const text = String(value || "").toUpperCase().replace(/\s/g, "");
  return ({ Q: "750ML", P: "375ML", N: "180ML", D: "90ML", L: "1000ML", TIN: "500ML" })[text] || text;
}
function normalizeUiBrand(value) {
  let brand = String(value || "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, " ").trim().replace(/\b(?:Q|P|N|D|L|TIN|JM|150|2L)\s*$/, "").replace(/\s+/g, "");
  brand = brand.replace(/\d{2,4}ML$/, "");
  const aliases = {
    MHOUSEORANGE: "MHORANGE", MANSIONHOUSE: "MH", TEACHERSHIGHLAND: "TEACHERS",
    TEACHERS50YEARS: "TEACHERS50", TEACHERS12YEARS: "TEACHERS12Y", OLDADMIRAL: "OLDADM",
    ROYALCHALLENGE: "ROYALCHABLENDED", ICONIQWHITE: "ICONIQ", SILVERSTRIPS: "SILVER",
    KYRA: "KYRARED", MMLEMONJAMUN: "MMJAMUNVODKA",
    "8PM": "8PMRESERVE", MC: "MCWH", OC: "OCELE", BUDMANGUM: "BUDMAG",
    BUDWISERMAG: "BUDMAG", BUDWISERPRE: "BUDPRE", HENKENS: "HEINEKEN",
    "100PIPERS8YEARS": "100PIPERS",
  };
  return aliases[brand] || brand;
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
  return '<details class="manual-entry-details" style="margin-top:16px"><summary>Manual entry (advanced)</summary><section class="panel"><div class="panel-header"><h2>Enter a brand manually</h2></div><div class="panel-body"><p>Use this only if automatic reading is unavailable. GB is recorded for reference.</p><form id="manual-entry-form" data-document="' + esc(documentId) + '" data-page="' + pageNumber + '"><div class="verify-fields">' + controls + '</div><button class="button button-primary button-small" type="submit">Add row and calculate</button></form></div></section></details>';
}
function cashSummaryForm(page) {
  const value = { ...(page.dailySummary || {}), ...(page.correctedSummary || {}) };
  const blankMeansZero = !value.reviewNotes?.length && Number(value.confidence) >= 0.65;
  const paymentTypes = ["PhonePe", "Paytm", "Bharath Pay", "Swipe Card"];
  const savedCounters = value.counterRows || [];
  const counterRows = paymentTypes.map((paymentType, index) => {
    const match = savedCounters.find(row => String(row.paymentType || "").toLowerCase().replace(/[^a-z]/g, "") === paymentType.toLowerCase().replace(/[^a-z]/g, "")) || savedCounters[index];
    return { paymentType, counter1: match?.counter1 ?? (blankMeansZero ? 0 : null), counter2: match?.counter2 ?? (blankMeansZero ? 0 : null) };
  });
  const cashMatched = page.dailySummaryStatus === "CORRECT";
  let html = '<section class="panel cash-summary-panel"><div class="panel-header"><div><h2>Page 8 final cash check</h2><div class="table-sub">Four payment totals + Other Cash + Expenditure + Balance + Cash = Written Total</div></div>' + pill(cashMatched ? "MATCHED" : page.dailySummaryStatus || "NEEDS INPUT") + '</div><div class="panel-body">';
  const cashResultClass = page.dailySummaryStatus === "CORRECT" ? "status-correct" : page.dailySummaryStatus === "ERROR" ? "status-error" : "status-review";
  html += cashMatched ? '<p class="cash-summary-result status-correct">Matched · Calculated ' + money(page.dailySummaryResult?.expectedTotal) + ' · Written ' + money(value.total) + '</p>' : '<p class="cash-summary-result ' + cashResultClass + '">' + esc(page.dailySummaryResult?.explanation || "Enter the unclear values to check this total.") + '</p>';
  html += '<details class="cash-edit-details"' + (cashMatched ? "" : " open") + '><summary>Edit cash values</summary><form data-summary-form data-counter-count="' + counterRows.length + '"><div class="verify-fields">';
  for (let index = 0; index < counterRows.length; index++) {
    const row = counterRows[index];
    html += '<div class="verify-field"><label>' + esc(row.paymentType) + '</label><input type="hidden" name="payment-type-' + index + '" value="' + esc(row.paymentType) + '"></div>';
    html += '<div class="verify-field"><label>Counter 1</label><input name="counter-' + index + '-one" value="' + esc(row.counter1 ?? "") + '"></div>';
    html += '<div class="verify-field"><label>Counter 2</label><input name="counter-' + index + '-two" value="' + esc(row.counter2 ?? "") + '"></div>';
  }
  for (const [key, label] of [["otherCash","Other Cash"],["expenditure","Expenditure"],["balance","Balance"],["cash","Cash"],["total","Written Total"]]) {
    const fieldValue = value[key] ?? (blankMeansZero && key !== "total" ? 0 : "");
    html += '<div class="verify-field"><label>' + label + '</label><input name="' + key + '" value="' + esc(fieldValue) + '"></div>';
  }
  html += '</div><div class="verify-actions"><button type="submit" class="button button-primary button-small">Save and recalculate</button></div></form></details></div></section>';
  return html;
}
function updateHighlight() {
  const image = $("#source-image");
  const wrapper = $(".source-page-wrap");
  if (!image || !wrapper) return;
  const box = state.selectedEntry ? $(".row-highlight[data-highlight='" + CSS.escape(state.selectedEntry) + "']") : null;
  wrapper.querySelectorAll(".row-highlight").forEach(existing => { if (existing !== box) existing.remove(); });
  if (!box) return;
  wrapper.append(box);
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
  state.calculatedDocId = state.verifyDocId;
  await render();
  toast(confirmed ? "Cash figures saved for checking." : "Cash figures saved for review.");
}
async function savePageTotalOverride(pageNumber, confirmed) {
  await api("/api/documents/" + encodeURIComponent(state.resultDocId) + "/pages/" + pageNumber + "/total-override", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmed }),
  });
  toast(confirmed ? "Page total marked correct." : "Page total confirmation removed.");
  await render();
}

async function renderResults() {
  if (!state.resultDocId && state.documents.length) state.resultDocId = defaultRegisterDocumentId();
  let html = heading("Register check results", "Automatic checks for every brand, every page total, and the final cash total.");
  if (!state.resultDocId) {
    content.innerHTML = html + '<div class="panel empty-state"><h2>No PDF results yet</h2><p>Upload a daily register and the website will start reading it automatically.</p><button class="button button-primary" data-go="upload">Upload Daily PDFs</button></div>';
    return;
  }
  const report = await api("/api/documents/" + encodeURIComponent(state.resultDocId) + "/results");
  state.report = report;
  state.calculatedDocId = state.resultDocId;
  if (report.documentType && report.documentType !== "daily_register") {
    html += '<div class="notice warning">This file is identified as ' + esc(report.documentType.replace("_", " ")) + ". Register stock calculations are not applied to this file. Choose an 8-page daily register from the PDF list to check brand calculations.</div>";
  }
  html += '<div class="toolbar"><label class="field" style="min-width:300px;margin:0"><span class="field-label">PDF file</span><select id="result-document" class="control-select">' + docOptions(state.resultDocId) + "</select></label><span class=\"spacer\"></span>";
  html += '<button class="button button-secondary" data-download-doc-xlsx="' + esc(state.resultDocId) + '">Download Excel</button><button class="button button-secondary" data-download-doc-pdf="' + esc(state.resultDocId) + '">Download PDF</button></div>';
  const finalStatus = report.summary.finalCheckStatus || "NEEDS INPUT";
  html += '<section class="final-check-banner ' + (finalStatus === "ERROR FOUND" ? "final-check-error" : finalStatus === "NO ERRORS FOUND" ? "final-check-match" : "final-check-pending") + '"><div><strong>' + esc(finalStatus) + '</strong><p>' + esc(report.summary.finalCheckExplanation || "The checks are still running.") + '</p></div></section>';
  html += '<div class="summary-grid-small">';
  html += summaryBox("Brands matching calculations", report.summary.mathMatches, "status-correct");
  html += summaryBox("Brands with math errors", report.summary.mathMismatches, report.summary.mathMismatches ? "status-error" : "");
  html += summaryBox("Government totals matched", report.summary.pagesMatching, "status-correct");
  html += summaryBox("Pages with total errors", report.summary.pagesMismatching, report.summary.pagesMismatching ? "status-error" : "");
  html += summaryBox("Unread/incomplete checks", (report.summary.rowsNeedingInput || 0) + (report.summary.pageChecksNeedingInput || 0) + (report.summary.pagesNeedingRead || 0) + (report.summary.cashNeedsInput ? 1 : 0), "status-review");
  const cashStatus = report.summary.dailyCashStatus === "CORRECT" ? "MATCHED" : report.summary.dailyCashStatus === "ERROR" ? "MISMATCH" : "NEEDS INPUT";
  html += summaryBox("Final cash total", cashStatus, report.summary.dailyCashStatus === "ERROR" ? "status-error" : report.summary.dailyCashStatus === "CORRECT" ? "status-correct" : "status-review");
  html += "</div>";
  html += '<div class="panel results-pages-panel" style="margin-top:18px"><div class="panel-header"><h2>Page totals</h2><span>Page 8 is shown first because it contains the final totals.</span></div><div class="results-table-wrap"><table class="page-totals-table"><thead><tr><th>Page</th><th>Category</th><th>Brand amounts</th><th>Calculated sales</th><th>Written total</th><th>Check</th><th>Details</th><th>Cash</th><th></th></tr></thead><tbody>';
  const orderedPages = [...report.pages].sort((left, right) => (right.pageNumber === 8) - (left.pageNumber === 8) || left.pageNumber - right.pageNumber);
  html += orderedPages.map(page => {
    const isMismatch = page.pageTotalStatus === "MISMATCH";
    const confirmedCorrect = page.pageTotalStatus === "CONFIRMED CORRECT";
    const pageAction = isMismatch
      ? '<button class="button button-secondary button-small" data-confirm-page-total="' + page.pageNumber + '">Mark total correct</button>'
      : confirmedCorrect ? '<button class="link-button" data-clear-page-total="' + page.pageNumber + '">Undo</button>' : "";
    const detailText = isMismatch || confirmedCorrect || page.pageTotalStatus === "NEEDS INPUT" ? page.totalExplanation : "Matched";
    const cashText = page.dailySummary ? mathStatusLabel(page.dailySummaryStatus === "CORRECT" ? "MATCH" : page.dailySummaryStatus === "ERROR" ? "MISMATCH" : "NEEDS INPUT") : page.pageNumber === 8 ? "NEEDS INPUT" : "—";
    const pageLabel = confirmedCorrect ? "CONFIRMED CORRECT" : page.pageTotalStatus === "NEEDS INPUT" && page.writtenTotalCheck === "MATCH" ? "AMOUNTS MATCH" : mathStatusLabel(page.pageTotalStatus || "NEEDS INPUT");
    return '<tr class="' + (isMismatch ? "calculation-error-row" : "") + '"><td>' + (page.pageNumber === 8 ? '<strong>8 · TOTALS</strong>' : page.pageNumber) + '</td><td>' + esc(page.category) + '</td><td>' + money(page.writtenAmountTotal) + '</td><td>' + money(page.expectedPageTotal) + '</td><td>' + money(page.handwrittenTotal) + '</td><td>' + pill(pageLabel) + '</td><td class="page-total-reason">' + esc(detailText) + '</td><td>' + (cashText === "—" ? "—" : pill(cashText)) + '</td><td><button class="link-button" data-review-page="' + page.pageNumber + '">View</button> ' + pageAction + '</td></tr>';
  }).join("");
  html += '</tbody></table></div></div>';
  const resultCategories = ["All categories", ...new Set(report.rows.map(row => row.category || "Unassigned"))];
  html += '<div class="toolbar" style="margin-top:22px"><h2 style="margin:0">Brand checks</h2><span class="spacer"></span><input class="control-input" style="max-width:250px" id="result-brand-search" placeholder="Search brand or sub-brand" value="' + esc(state.resultBrandSearch) + '"><label class="field" style="min-width:200px;margin:0"><span class="field-label">Show status</span><select id="result-status" class="control-select">' + ["All statuses","MATH MATCH","MATH MISMATCH","NEEDS INPUT"].map(status => '<option value="' + esc(status) + '"' + (status === state.resultStatus ? " selected" : "") + ">" + esc(status === "All statuses" ? status : mathStatusLabel(status)) + "</option>").join("") + '</select></label><label class="field" style="min-width:190px;margin:0"><span class="field-label">Category</span><select id="result-category" class="control-select">' + resultCategories.map(category => '<option' + (category === state.resultCategory ? " selected" : "") + ">" + esc(category) + "</option>").join("") + "</select></label></div>";
  html += '<div class="panel"><div class="results-table-wrap"><table id="results-table"><thead><tr><th>Page</th><th>Brand / size</th><th>OB</th><th>RB</th><th>CB</th><th>Government rate</th><th>Sold</th><th>Sales amount (written / calculated)</th><th>Stock in shop (CB × rate)</th><th>Status</th><th>Reason</th><th></th></tr></thead><tbody>';
  html += report.rows.length ? report.rows.map(row => {
    const visibleStatus = row.displayStatus || row.automaticStatus || "NEEDS INPUT";
    const explanation = visibleStatus === "MATH MATCH" ? "—" : [row.explanation, row.reviewNotes?.length ? "Reading note: " + row.reviewNotes.join("; ") : ""].filter(Boolean).join(" ");
    const rowClass = visibleStatus === "MATH MISMATCH" ? "calculation-error-row" : "";
    const fixAction = visibleStatus === "MATH MATCH" ? "" : '<button class="link-button" data-open-row="' + esc(row.id) + '" data-open-page="' + row.pageNumber + '">Review row</button>';
    const product = esc(row.brand) + (row.size ? ' · ' + esc(row.size) : row.matchedRateSize ? ' · ' + esc(row.matchedRateSize) : "");
    const rateText = row.governmentRate != null ? money(row.governmentRate) : "—";
    const salesAmount = '<strong>' + money(row.amount) + '</strong><div class="table-sub">calculated: ' + money(row.expectedAmount) + '</div>';
    return '<tr class="' + rowClass + '" data-result-row data-status="' + esc(visibleStatus) + '" data-category="' + esc(row.category || "Unassigned") + '" data-brand="' + esc(row.brand) + '"><td>' + row.pageNumber + '</td><td><div class="table-main">' + product + '</div></td><td>' + esc(row.ob ?? "—") + '</td><td>' + esc(row.rb ?? "—") + '</td><td>' + esc(row.cb ?? "—") + '</td><td>' + rateText + '</td><td>' + esc(row.sold ?? "—") + '</td><td>' + salesAmount + '</td><td>' + money(row.stockValue) + '</td><td>' + pill(mathStatusLabel(visibleStatus)) + '</td><td class="result-explanation">' + esc(explanation) + '</td><td>' + fixAction + '</td></tr>';
  }).join("") : '<tr><td colspan="12" class="table-empty">No brands were read yet. New uploads start reading automatically.</td></tr>';
  html += "</tbody></table></div></div>";
  content.innerHTML = html;
  applyResultFilters();
}
async function renderStock() {
  if (!state.resultDocId && state.documents.length) state.resultDocId = defaultRegisterDocumentId();
  let html = heading("Stock in the shop", "Edit CB or search for an approved rate in each brand row, then save. Stock amount recalculates as CB × rate.");
  if (!state.resultDocId) {
    content.innerHTML = html + '<div class="panel empty-state"><h2>No register PDF yet</h2><p>Upload a register to see the stock value for each brand and page.</p><button class="button button-primary" data-go="upload">Upload Daily PDFs</button></div>';
    return;
  }
  const report = await api("/api/documents/" + encodeURIComponent(state.resultDocId) + "/results");
  state.report = report;
  state.calculatedDocId = state.resultDocId;
  html += '<div class="toolbar"><label class="field" style="min-width:300px;margin:0"><span class="field-label">PDF file</span><select id="stock-document" class="control-select">' + docOptions(state.resultDocId) + "</select></label></div>";
  if (report.documentType === "supplier_invoice") {
    content.innerHTML = html + '<div class="notice warning">Stock-in-shop calculations apply to daily register PDFs, not supplier invoices.</div>';
    return;
  }
  const values = report.rows.filter(row => row.stockValue !== null && row.stockValue !== undefined);
  const missing = report.rows.filter(row => row.stockValue === null || row.stockValue === undefined);
  const totalCents = values.reduce((sum, row) => sum + Math.round(Number(row.stockValue) * 100), 0);
  html += '<div class="summary-grid-small">' + summaryBox("Calculated stock value", values.length ? money(totalCents / 100) : "—", "status-correct") + summaryBox("Brands needing a readable CB or approved rate", missing.length, missing.length ? "status-review" : "status-correct") + '</div>';
  if (missing.length || report.summary.pagesNeedingRead) {
    const unread = report.summary.pagesNeedingRead ? " " + report.summary.pagesNeedingRead + " page(s) still need to be read." : "";
    html += '<div class="notice warning">The stock total is partial until every brand has a readable closing balance and an approved rate.' + esc(unread) + "</div>";
  }
  if (state.dashboard?.formulas?.stockValueEnabled === false) html += '<div class="notice warning">Stock value calculation is turned off in Settings.</div>';
  const pages = [...report.pages].sort((left, right) => left.pageNumber - right.pageNumber);
  html += pages.map(page => {
    const pageRows = report.rows.filter(row => row.pageNumber === page.pageNumber);
    const pageValues = pageRows.filter(row => row.stockValue !== null && row.stockValue !== undefined);
    const pageMissing = pageRows.length - pageValues.length;
    const pageCents = pageValues.reduce((sum, row) => sum + Math.round(Number(row.stockValue) * 100), 0);
    const subtotalLabel = pageMissing ? "Partial page stock value" : "Page stock value";
    const pageTotal = pageValues.length ? money(pageCents / 100) : "—";
    let section = '<section class="panel stock-page-panel"><div class="panel-header"><h2>Page ' + page.pageNumber + (page.pageNumber === 8 ? " · TOTALS" : " · " + esc(page.category)) + '</h2><div class="stock-page-total"><span>' + subtotalLabel + '</span><strong>' + pageTotal + '</strong>' + (pageMissing ? '<small>' + pageMissing + " brand(s) need a CB or approved rate</small>" : "") + '</div></div>';
    section += '<div class="table-wrap"><table><thead><tr><th>Brand / size</th><th>CB</th><th>Approved rate</th><th>Stock in the shop (CB × rate)</th><th>Check</th><th>Save</th></tr></thead><tbody>';
    section += pageRows.length ? pageRows.map(row => {
      const status = state.dashboard?.formulas?.stockValueEnabled === false ? "Calculation disabled" : row.stockValue !== null && row.stockValue !== undefined ? "Calculated" : row.cb === null || row.cb === undefined ? "Closing balance needed" : "Approved rate needed";
      const amount = row.stockValue !== null && row.stockValue !== undefined ? money(row.stockValue) : "—";
      const selectedRateId = row.corrected?.rateItemId || row.rateItemId || findExactRateId(row);
      const selectedRate = state.rates.find(item => item.approved && Number(item.id) === Number(selectedRateId));
      const rate = row.governmentRate !== null && row.governmentRate !== undefined ? money(row.governmentRate) : "—";
      const matchedRateLabel = selectedRate ? selectedRate.name + " · " + selectedRate.size + " · ₹" + selectedRate.rate : row.governmentRate !== null && row.governmentRate !== undefined ? "Current match · " + rate : "No approved rate matched";
      const name = esc(row.brand || "Brand needs review") + (row.size ? " · " + esc(row.size) : row.matchedRateSize ? " · " + esc(row.matchedRateSize) : "");
      return '<tr><td><div class="table-main">' + name + '</div></td><td><input class="control-input small-input stock-cb-input" type="number" min="0" step="1" aria-label="Closing balance for ' + name + '" data-stock-cb="' + esc(row.id) + '" value="' + esc(row.cb ?? "") + '"></td><td><div class="stock-rate-editor" data-stock-rate-editor="' + esc(row.id) + '"><div class="rate-match-selected" data-stock-rate-selected>' + esc(matchedRateLabel) + '</div><input class="control-input small-input" type="search" data-stock-rate-search="' + esc(row.id) + '" placeholder="Search approved rate" autocomplete="off"><input type="hidden" data-stock-rate-id="' + esc(row.id) + '" value="' + esc(selectedRate?.id || "") + '"><button class="link-button stock-rate-clear" type="button" data-clear-stock-rate>Clear match</button><div class="rate-match-results stock-rate-results" data-stock-rate-results="' + esc(row.id) + '" hidden></div></div></td><td><strong>' + amount + '</strong>' + (amount !== "—" ? '<div class="table-sub">' + esc(row.cb) + " × " + rate + " = " + amount + "</div>" : "") + '</td><td>' + esc(status) + '</td><td><button class="button button-primary button-small" data-save-stock-row="' + esc(row.id) + '">Save</button></td></tr>';
    }).join("") : '<tr><td colspan="6" class="table-empty">No brand rows have been read on this page yet.</td></tr>';
    return section + '</tbody></table></div></section>';
  }).join("");
  content.innerHTML = html;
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
  let html = heading("Settings", hosted ? "This website is hosted online. Uploaded records are kept in its server storage." : "Keep the website on this computer. The original PDFs and saved reports remain in the local data folder.");
  html += '<div class="settings-grid"><section class="panel"><div class="panel-header"><h2>Calculation rules</h2></div><div class="panel-body">';
  html += settingCheck("soldFormulaEnabled", "Check sold quantity", "Compare handwritten Sold with OB + RB − CB.", formulas.soldFormulaEnabled);
  html += settingCheck("amountFormulaEnabled", "Check written amount", "Compare the written amount with Sold × approved rate.", formulas.amountFormulaEnabled);
  html += settingCheck("stockValueEnabled", "Calculate closing stock value", "Calculate CB × approved rate for every confirmed brand.", formulas.stockValueEnabled);
  html += settingCheck("cashSummaryFormulaEnabled", "Check the page 8 cash total", "Add both counters for PhonePe, Paytm, Bharath Pay and Swipe Card, plus Other Cash, Expenditure, Balance, and Cash; compare with TOTAL.", formulas.cashSummaryFormulaEnabled);
  html += '<button class="button button-primary" id="save-settings" style="margin-top:14px">Save calculation settings</button>';
  html += '<div class="subsection"><h3>Report totals</h3><p class="bilingual">Each source page has its own subtotal check. Confirmed rows only appear in verified totals. Error and review rows remain visible separately.</p><p class="telugu">ప్రతి పేజీ మొత్తాన్ని విడిగా తనిఖీ చేస్తుంది. నిర్ధారించిన వరుసలే ధృవీకరించిన మొత్తాల్లో చేరతాయి.</p></div></div></section>';
  html += '<section class="panel"><div class="panel-header"><h2>Handwriting recognition</h2></div><div class="panel-body"><div class="subsection"><h3>Connection</h3><p>' + (data.ocrConfigured ? "Connected to " + esc(data.provider) + " using " + esc(data.model) + "." : "Not connected yet. Ask the site manager to add the free Google Gemini key once.") + '</p><p class="muted">The key stays on the server. Older users do not need to enter it.</p></div>';
  html += hosted
    ? '<div class="subsection"><h3>Set up the handwriting service</h3><p>Create a Gemini API key in <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>, then add <code>GEMINI_API_KEY</code> to the Render service’s Environment settings and redeploy. Do not enable paid billing if you need to keep API usage free.</p><p class="notice warning">Each page image is sent to Google for transcription. Google says free-tier content may be used to improve its products. The free tier has usage limits; if a limit is reached, remaining pages stop and can be retried later.</p></div>'
    : '<div class="subsection"><h3>Set up the handwriting service</h3><ol><li>Create a Gemini API key in <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>.</li><li>Copy <code>.env.example</code> to a new file named <code>.env</code>.</li><li>Add the key after <code>GEMINI_API_KEY=</code>, save, and restart the website.</li></ol><p class="notice warning">Each page image is sent to Google for transcription. Google says free-tier content may be used to improve its products. The free tier has usage limits; if a limit is reached, remaining pages stop and can be retried later.</p></div>';
  html += '<div class="subsection"><p>Arithmetic runs automatically on the website. Red means a formula mismatch; orange means the page or a value could not be read completely. Open only those rows and save a correction if the handwriting reader got a number wrong.</p></div>';
  html += '<div class="subsection"><h3>Local storage</h3><p>' + esc(data.storagePath) + '</p><p>Workbook version: ' + esc(state.rateVersion?.label || "Not loaded") + '</p></div></div></section></div>';
  content.innerHTML = html;
}
function settingCheck(name, title, detail, checked) {
  return '<label class="checkbox-row"><input type="checkbox" data-setting="' + name + '"' + (checked ? " checked" : "") + '><span><strong>' + esc(title) + '</strong><br><span class="muted">' + esc(detail) + "</span></span></label><div style=\"height:13px\"></div>";
}

async function startExtraction(documentId, options = {}) {
  try {
    const doc = state.documents.find(item => item.id === documentId);
    if (!options.automatic && doc?.entryCount > 0 && !confirm("This PDF already has read pages. Continue? The app will keep those pages and retry only pages that are still unread.")) return;
    if (!options.automatic) { state.autoReadQueue = []; saveAutoReadQueue(); }
    else saveAutoReadQueue(documentId);
    if (state.verifyDocId !== documentId) state.verifyPage = doc?.pageCount >= 8 ? 8 : 1;
    state.verifyDocId = documentId;
    state.resultDocId = documentId;
    state.calculatedDocId = "";
    state.selectedEntry = "";
    const result = await api("/api/documents/" + encodeURIComponent(documentId) + "/extract", { method: "POST" });
    state.currentJob = { id: result.jobId, documentId, filename: doc?.filename, status: "running", current: 0, currentPages: [], total: result.pageCount, completed: 0, autoQueue: Boolean(options.autoQueue), autoRead: Boolean(options.automatic) };
    if (!options.automatic) toast("Started reading the pages. You can continue reviewing while it works.");
    pollJob(result.jobId);
    if (state.route !== "verify") nav("verify");
    else render();
  } catch (error) { toast(error.message, true); }
}
async function pollJob(jobId) {
  try {
    const context = state.currentJob || {};
    const job = await api("/api/jobs/" + encodeURIComponent(jobId));
    state.currentJob = { ...job, autoQueue: Boolean(context.autoQueue), autoRead: Boolean(context.autoRead) };
    const progress = state.route === "verify" ? $("#job-progress") : null;
    if (progress) {
      if (job.retrying) progress.textContent = "The handwriting service is busy. Retrying unread pages automatically…";
      else {
        const filename = job.filename || state.documents.find(item => item.id === job.documentId)?.filename || "PDF";
        progress.textContent = "Reading " + filename + ": " + jobPageLabel(job) + " of " + job.total + "… " + job.completed + " completed.";
      }
    }
    if (job.status === "running") return setTimeout(() => pollJob(jobId), 1300);
    state.currentJob = null;
    await refreshWorkspace();
    const stoppedForService = /quota|free-tier request limit|still busy|temporarily busy|high demand|did not respond/i.test(job.error || "");
    const queuePaused = Boolean(context.autoQueue && state.autoReadQueue.length && stoppedForService);
    if (queuePaused) { state.autoReadQueue = []; saveAutoReadQueue(); }
    if (context.autoQueue && state.autoReadQueue.length && !stoppedForService) {
      const nextDoc = state.autoReadQueue.shift();
      saveAutoReadQueue(nextDoc.id);
      toast("One PDF finished. Starting the next PDF automatically.");
      return startExtraction(nextDoc.id, { automatic: true, autoQueue: true });
    }
    if (context.autoRead) saveAutoReadQueue();
    if (job.status === "done") toast("Reading finished. Automatic math matches and mismatches are on the Results page.");
    else if (job.status === "partial" || job.status === "error") {
      const extra = queuePaused ? " Other uploaded PDFs are saved. The service limit or outage prevented the remaining automatic reads." : "";
      toast((job.error || "Some pages could not be read. Check the page notes.") + extra, true);
    }
    if (job.status === "done" || job.status === "partial") state.resultDocId = job.documentId;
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
  state.report = result.report;
  state.calculatedDocId = state.verifyDocId;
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
    state.verifyDocId = target.value;
    const selectedDoc = state.documents.find(item => item.id === target.value);
    state.verifyPage = selectedDoc?.pageCount >= 8 ? 8 : 1;
    state.selectedEntry = ""; return render();
  }
  if (target.id === "result-document") { state.resultDocId = target.value; return render(); }
  if (target.id === "stock-document") { state.resultDocId = target.value; return render(); }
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
  if (event.target.matches("[data-rate-search]")) renderRateMatchOptions(event.target);
  if (event.target.matches("[data-stock-rate-search]")) renderStockRateOptions(event.target);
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
    if (button.hasAttribute("data-back-results")) { state.resultDocId = state.verifyDocId; return nav("results"); }
    if (button.dataset.reviewDoc) { state.verifyDocId = button.dataset.reviewDoc; return nav("verify"); }
    if (button.dataset.extract) return startExtraction(button.dataset.extract);
    if (button.dataset.saveStockRow) return saveStockRow(button.dataset.saveStockRow, button);
    if (button.dataset.stockRateChoice) {
      const container = button.closest("[data-stock-rate-editor]");
      const rate = state.rates.find(item => Number(item.id) === Number(button.dataset.stockRateChoice));
      if (!container || !rate) return;
      container.querySelector("[data-stock-rate-id]").value = rate.id;
      container.querySelector("[data-stock-rate-selected]").textContent = rate.name + " · " + rate.size + " · ₹" + rate.rate;
      container.querySelector("[data-stock-rate-search]").value = "";
      container.querySelector("[data-stock-rate-results]").hidden = true;
      return;
    }
    if (button.hasAttribute("data-clear-stock-rate")) {
      const container = button.closest("[data-stock-rate-editor]");
      if (!container) return;
      container.querySelector("[data-stock-rate-id]").value = "";
      container.querySelector("[data-stock-rate-selected]").textContent = "No approved rate matched";
      container.querySelector("[data-stock-rate-search]").value = "";
      container.querySelector("[data-stock-rate-results]").hidden = true;
      return;
    }
    if (button.dataset.matchRateChoice) {
      const container = button.closest("[data-rate-match]");
      const rate = state.rates.find(item => Number(item.id) === Number(button.dataset.matchRateChoice));
      if (!container || !rate) return;
      container.querySelector('[name="rateItemId"]').value = rate.id;
      container.querySelector("[data-rate-match-selected]").textContent = rate.name + " · " + rate.size + " · ₹" + rate.rate;
      container.querySelector("[data-rate-search]").value = "";
      container.querySelector("[data-rate-match-results]").hidden = true;
      return;
    }
    if (button.hasAttribute("data-clear-rate-match")) {
      const container = button.closest("[data-rate-match]");
      if (!container) return;
      container.querySelector('[name="rateItemId"]').value = "";
      container.querySelector("[data-rate-match-selected]").textContent = "No approved rate matched yet.";
      container.querySelector("[data-rate-search]").value = "";
      container.querySelector("[data-rate-match-results]").hidden = true;
      return;
    }
    if (button.dataset.deleteDocument) {
      const doc = state.documents.find(item => item.id === button.dataset.deleteDocument);
      if (!doc) return;
      const extra = doc.isReference ? " The original reference PDF file will be kept." : "";
      if (!confirm('Delete "' + doc.filename + '" and its saved page checks and reports? This cannot be undone.' + extra)) return;
      const result = await api("/api/documents/" + encodeURIComponent(doc.id), { method: "DELETE" });
      state.autoReadQueue = state.autoReadQueue.filter(file => file.id !== doc.id);
      saveAutoReadQueue(state.currentJob?.autoRead ? state.currentJob.documentId : "");
      if (state.verifyDocId === doc.id) state.verifyDocId = "";
      if (state.resultDocId === doc.id) state.resultDocId = "";
      state.calculatedDocId = "";
      await refreshWorkspace();
      const reportNote = result.reportsDeleted ? " Also deleted " + result.reportsDeleted + " saved report(s)." : "";
      toast("PDF removed from the website." + reportNote);
      return render();
    }
    if (button.dataset.page) { state.verifyPage = Number(button.dataset.page); state.selectedEntry = ""; return render(); }
    if (button.dataset.entryCard) { state.selectedEntry = button.dataset.entryCard; return updateHighlight(); }
    if (button.dataset.confirmPageTotal) return savePageTotalOverride(Number(button.dataset.confirmPageTotal), true);
    if (button.dataset.clearPageTotal) return savePageTotalOverride(Number(button.dataset.clearPageTotal), false);
    if (button.dataset.openRow) {
      state.verifyDocId = state.resultDocId; state.verifyPage = Number(button.dataset.openPage); state.selectedEntry = button.dataset.openRow; return nav("verify");
    }
    if (button.dataset.reviewPage) {
      state.verifyDocId = state.resultDocId; state.verifyPage = Number(button.dataset.reviewPage); state.selectedEntry = ""; return nav("verify");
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
    if (event.target.matches("[data-entry-form]")) {
      const button = event.submitter;
      if (button) { button.disabled = true; button.textContent = "Saving…"; }
      return await saveEntry(event.target.dataset.entryForm, true);
    }
    if (event.target.matches("[data-summary-form]")) return await saveCashSummary(true);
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
      await refreshWorkspace(); toast(result.files.length + " PDF file(s) saved. Reading will start automatically.");
      state.verifyDocId = result.files[0]?.id || state.verifyDocId;
      const uploadedDoc = state.documents.find(item => item.id === state.verifyDocId);
      state.verifyPage = uploadedDoc?.pageCount >= 8 ? 8 : 1;
      state.resultDocId = result.files[0]?.id || state.resultDocId;
      state.autoReadQueue = result.files.slice(1);
      saveAutoReadQueue(result.files[0]?.id || "");
      nav("verify");
      if (result.files[0]) return startExtraction(result.files[0].id, { automatic: true, autoQueue: state.autoReadQueue.length > 0 });
      return;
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
  } catch (error) {
    if (event.submitter) {
      event.submitter.disabled = false;
      event.submitter.textContent = event.target.matches("[data-entry-form]") ? "Save values and check" : "Save and recalculate";
    }
    toast(error.message, true);
  }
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
$("#signout-button").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    window.location.replace("/login");
  } catch (error) { toast(error.message, true); }
});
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
async function startApp() {
  try {
    const session = await api("/api/auth/session");
    if (session.enabled && !session.authenticated) { window.location.replace("/login"); return; }
    state.authEnabled = session.enabled;
    state.username = session.username || "";
    $("#signout-button").hidden = !state.authEnabled;
    $("#session-username").textContent = state.username ? "Signed in as " + state.username : "";
    const data = await api("/api/dashboard");
    state.dashboard = data; state.documents = data.documents; state.rates = data.rates.rows;
    state.rateVersion = data.rates.version; state.reports = data.reports;
    state.autoReadQueue = restoreAutoReadQueue();
    const activeJobs = await api("/api/jobs/active");
    if (activeJobs.length) {
      const activeDocumentId = activeJobs[0].documentId;
      const resumedUpload = state.autoReadQueue.some(file => file.id === activeDocumentId);
      state.autoReadQueue = state.autoReadQueue.filter(file => file.id !== activeDocumentId);
      saveAutoReadQueue(activeDocumentId);
      state.currentJob = { ...activeJobs[0], autoQueue: state.autoReadQueue.length > 0, autoRead: resumedUpload };
      pollJob(activeJobs[0].id);
    } else if (state.autoReadQueue.length) {
      const nextDoc = state.autoReadQueue.shift();
      saveAutoReadQueue(nextDoc.id);
      startExtraction(nextDoc.id, { automatic: true, autoQueue: true });
    }
    render();
  } catch (error) {
    content.innerHTML = '<div class="notice error">' + esc(error.message) + "</div>";
  }
}
startApp();

