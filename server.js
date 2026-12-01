const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const http = require("node:http");
const { createReadStream } = require("node:fs");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { openDatabase, getMeta, setMeta, addRateVersion, listRates, seedRateWorkbook, seedDocument, listDocuments, getDocument, deleteDocument, updateDocumentRateVersion, upsertPageExtraction, ensureManualPage, addManualEntry, getPage, setPageRotation, updatePageSummary, updatePageTotalOverride, listEntries, updateEntry, setDocumentStatus, getFormulaSettings, saveFormulaSettings, saveReport, listReports, getReport, now } = require("./server/lib/db");
const { importWorkbook, exportWorkbook } = require("./server/lib/workbook");
const { pageCount, renderPage } = require("./server/lib/pdf");
const { readRegisterPage, ocrConfiguration } = require("./server/lib/ocr");
const { buildReport, toWorkbook } = require("./server/lib/report-builder");
const { renderReportPdf } = require("./server/lib/pdf-report");
const { normalizeName, normalizeSize } = require("./server/lib/calculations");
const { authEnabled, registerAccount, authenticateAccount, isAuthenticated, sessionUser, createSession, invalidateSession, sessionCookie, clearedSessionCookie, loginRateLimit, recordFailedLogin, clearLoginFailures, signupRateLimit, recordSignupAttempt } = require("./server/lib/auth");
const exec = promisify(execFile);

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const UPLOADS = path.join(DATA, "files");
const PAGES = path.join(DATA, "pages");
const EXPORTS = path.join(DATA, "exports");
const TMP = path.join(DATA, "tmp");
const WORKBOOK_SCRIPT = path.join(ROOT, "scripts", "workbook.ps1");
const ROTATE_SCRIPT = path.join(ROOT, "scripts", "rotate-image.ps1");
const JOBS = new Map();
const MAX_UPLOAD = 350 * 1024 * 1024;
const OCR_PAGE_BATCH_SIZE = 2;

function loadEnv() {
  const filename = path.join(ROOT, ".env");
  try {
    const source = require("node:fs").readFileSync(filename, "utf8");
    for (const line of source.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const split = trimmed.indexOf("=");
      if (split < 0) continue;
      const key = trimmed.slice(0, split).trim();
      let value = trimmed.slice(split + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {}
}
loadEnv();

function json(response, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}
function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}
function safeDisplayName(value) {
  const base = String(value || "upload.pdf").split(/[\\/]/).pop();
  return base.replace(/[\u0000-\u001f]/g, "").slice(0, 180) || "upload.pdf";
}
function sendFile(response, filename, type, downloadName) {
  const headers = { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "no-store" };
  if (downloadName) headers["content-disposition"] = "attachment; filename=\"" + downloadName.replace(/["\r\n]/g, "_") + "\"";
  response.writeHead(200, headers);
  createReadStream(filename).pipe(response);
}
async function readBody(request, maxBytes) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw fail("This upload is too large. Split it into smaller uploads.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJson(request, maxBytes = 2_000_000) {
  const raw = await readBody(request, maxBytes);
  try { return JSON.parse(raw.toString("utf8")); }
  catch { throw fail("The request data could not be read."); }
}
function parseMultipart(buffer, boundary) {
  const delimiter = Buffer.from("--" + boundary);
  const parts = [];
  let cursor = 0;
  while (true) {
    const start = buffer.indexOf(delimiter, cursor);
    if (start < 0) break;
    let position = start + delimiter.length;
    if (buffer.slice(position, position + 2).toString() === "--") break;
    if (buffer.slice(position, position + 2).toString() === "\r\n") position += 2;
    const headersEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), position);
    if (headersEnd < 0) break;
    const headers = buffer.slice(position, headersEnd).toString("utf8");
    const next = buffer.indexOf(delimiter, headersEnd + 4);
    if (next < 0) break;
    let end = next;
    if (buffer.slice(end - 2, end).toString() === "\r\n") end -= 2;
    const disposition = headers.match(/content-disposition:\s*form-data;([^\r\n]+)/i)?.[1] || "";
    const name = disposition.match(/name="([^"]*)"/i)?.[1];
    const fileName = disposition.match(/filename="([^"]*)"/i)?.[1];
    if (name) parts.push({ name, filename: fileName ? safeDisplayName(fileName) : null, data: buffer.slice(headersEnd + 4, end) });
    cursor = next;
  }
  return parts;
}
async function readMultipart(request) {
  const contentType = request.headers["content-type"] || "";
  const boundary = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!contentType.toLowerCase().includes("multipart/form-data") || !boundary) throw fail("Choose a file to upload.");
  const raw = await readBody(request, MAX_UPLOAD);
  return parseMultipart(raw, boundary[1] || boundary[2]);
}
function sendDownloadBuffer(response, bytes, mime, name) {
  const safe = safeDisplayName(name).replace(/\.pdf|\.xlsx/ig, "");
  response.writeHead(200, {
    "content-type": mime,
    "content-length": bytes.length,
    "content-disposition": "attachment; filename=\"" + safe.replace(/["\r\n]/g, "_") + "\"",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  response.end(bytes);
}
function checkWorkbookRows(workbook) {
  const errors = [];
  const seen = new Set();
  for (let index = 0; index < (workbook.rows || []).length; index++) {
    const row = workbook.rows[index];
    const label = "Row " + (row.sourceRow || index + 2);
    if (!row.name || !String(row.name).trim()) errors.push(label + ": brand name is missing.");
    if (!row.size || !String(row.size).trim()) errors.push(label + ": size is missing.");
    if (row.rate === null || row.rate === undefined || !Number.isFinite(Number(row.rate)) || Number(row.rate) <= 0) errors.push(label + ": rate must be a number greater than zero.");
    if (row.name && row.size) {
      const key = normalizeName(row.name) + "|" + normalizeSize(row.size);
      if (seen.has(key)) errors.push(label + ": duplicate brand and size (" + row.name + " · " + row.size + ").");
      seen.add(key);
    }
  }
  if (!workbook.rows?.length) errors.push("The workbook has no product rows.");
  return errors;
}
function allowedDocumentPath(document) {
  const resolved = path.resolve(document.stored_path);
  const inProject = resolved.toLowerCase().startsWith(ROOT.toLowerCase() + path.sep.toLowerCase());
  const inData = resolved.toLowerCase().startsWith(DATA.toLowerCase() + path.sep.toLowerCase());
  if (!inProject && !inData) throw fail("The saved PDF path is outside the local website folder.", 403);
  return resolved;
}
function pathIsInside(candidate, directory) {
  const relative = path.relative(path.resolve(directory), path.resolve(candidate));
  return Boolean(relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}
function getEntryForId(id) {
  for (const document of listDocuments(db)) {
    const match = listEntries(db, document.id).find(entry => entry.id === id);
    if (match) return { document, entry: match };
  }
  return null;
}
function fileType(filename) {
  const extension = path.extname(filename).toLowerCase();
  return ({ ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".ico": "image/x-icon" })[extension] || "application/octet-stream";
}
function reportWorkbook(report) {
  return toWorkbook(report);
}
async function makeReportPdf(report) {
  const filename = path.join(EXPORTS, "report-" + crypto.randomUUID() + ".pdf");
  await renderReportPdf(report, filename);
  return filename;
}
function activeRateRows() {
  return listRates(db).rows;
}
function cloneRateRows(rows) {
  return rows.map(({ name, size, rate, quantity, category, sourceSheet, sourceRow }) => ({ name, size, rate, quantity, category, sourceSheet, sourceRow }));
}
function verifyNumericFields(fields) {
  const result = { ...fields };
  for (const name of ["ob", "rb", "gb", "cb", "rate", "sold", "amount", "quantityDelivered"]) {
    if (result[name] === "" || result[name] === undefined) result[name] = null;
    if (result[name] !== null && (!Number.isFinite(Number(result[name])) || Number(result[name]) < 0)) throw fail(name + " must be a number zero or greater.");
  }
  for (const name of ["ob", "rb", "gb", "cb", "sold", "quantityDelivered"]) {
    if (result[name] !== null && !Number.isInteger(Number(result[name]))) throw fail(name + " must be a whole number.");
  }
  if (result.brand !== null && result.brand !== undefined && String(result.brand).length > 120) throw fail("Brand name is too long.");
  if (result.size !== null && result.size !== undefined && String(result.size).length > 40) throw fail("Size is too long.");
  if (result.rateItemId === "" || result.rateItemId === undefined) result.rateItemId = null;
  if (result.rateItemId !== null && result.rateItemId !== undefined && (!Number.isInteger(Number(result.rateItemId)) || Number(result.rateItemId) < 1)) throw fail("Choose a valid approved rate.");
  return result;
}
function putPageError(documentId, pageNumber, message) {
  db.prepare("INSERT INTO pages(document_id,page_number,status,page_notes_json) VALUES(?,?,'OCR ERROR',?) ON CONFLICT(document_id,page_number) DO UPDATE SET status='OCR ERROR',page_notes_json=excluded.page_notes_json")
    .run(documentId, pageNumber, JSON.stringify([message]));
}
async function startOcrJob(documentId) {
  const document = getDocument(db, documentId);
  if (!document) throw fail("This PDF could not be found.", 404);
  const active = Array.from(JOBS.values()).find(job => job.documentId === documentId && job.status === "running");
  if (active) return active;
  const ocr = ocrConfiguration();
  if (!ocr.configured) {
    const setup = process.env.NODE_ENV === "production"
      ? "Add GEMINI_API_KEY to the Render service's Environment settings, then restart or redeploy."
      : "Add GEMINI_API_KEY to .env, then restart the website.";
    throw fail("Handwriting recognition is not configured. " + setup, 503);
  }
  if (document.page_count > 40) throw fail("This PDF has more than 40 pages. Split it into smaller PDFs first.", 413);
  const rates = listRates(db);
  if (rates.version) updateDocumentRateVersion(db, document.id, rates.version.id);
  const id = crypto.randomUUID();
  const job = { id, documentId, filename: document.filename, status: "running", current: 0, currentPages: [], total: document.page_count, completed: 0, failures: [], retrying: false, automaticRetries: 0, startedAt: now() };
  JOBS.set(id, job);
  setDocumentStatus(db, documentId, "READING PAGES");
  runOcrJob(job, document, ocr).catch(error => {
    job.status = "error"; job.error = error.message; setDocumentStatus(db, documentId, "OCR ERROR", error.message);
  });
  return job;
}
async function runOcrJob(job, document, ocr) {
  const filename = allowedDocumentPath(document);
  const succeededPages = new Set();
  const attemptedPages = new Set();
  const failureByPage = new Map();
  let retryPass = false;
  do {
    retryPass = false;
    for (let firstPage = 1; firstPage <= document.page_count; firstPage += OCR_PAGE_BATCH_SIZE) {
      const pageNumbers = Array.from({ length: Math.min(OCR_PAGE_BATCH_SIZE, document.page_count - firstPage + 1) }, (_, index) => firstPage + index);
      job.current = firstPage;
      job.currentPages = pageNumbers;
      const results = await Promise.all(pageNumbers.map(async pageNumber => {
        const stored = getPage(db, document.id, pageNumber);
        if (stored?.status === "DONE") return { pageNumber, succeeded: true };
        try {
          const imagePath = await renderPage(filename, document.id, pageNumber, PAGES, stored?.rotation || 0, ROTATE_SCRIPT);
          const image = await fs.readFile(imagePath);
          const extraction = await readRegisterPage(image, { filename: document.filename, pageNumber, model: ocr.model });
          upsertPageExtraction(db, document.id, pageNumber, extraction);
          return { pageNumber, succeeded: true };
        } catch (error) {
          const message = String(error.message || "Page could not be read").slice(0, 500);
          putPageError(document.id, pageNumber, message);
          return {
            pageNumber,
            succeeded: false,
            failure: { pageNumber, message },
            stopRemaining: error.code === "OCR_QUOTA_EXHAUSTED" || error.code === "OCR_TEMPORARY_UNAVAILABLE",
            retryable: error.code === "OCR_TEMPORARY_UNAVAILABLE",
          };
        }
      }));
      for (const result of results) {
        attemptedPages.add(result.pageNumber);
        if (result.succeeded) {
          succeededPages.add(result.pageNumber);
          failureByPage.delete(result.pageNumber);
        }
        if (result.failure) failureByPage.set(result.pageNumber, result.failure);
      }
      job.completed = attemptedPages.size;
      job.failures = Array.from(failureByPage.values());
      const stop = results.find(result => result.stopRemaining);
      if (stop) {
        if (stop.retryable && job.automaticRetries < 1) {
          job.automaticRetries++;
          job.retrying = true;
          job.currentPages = [];
          await new Promise(resolve => setTimeout(resolve, 10_000));
          job.retrying = false;
          retryPass = true;
          break;
        }
        const skippedMessage = stop.failure.message + " Remaining unread pages were not sent. Retry later; pages already read will be kept. Calculation checks run locally.";
        for (let skippedPage = firstPage + pageNumbers.length; skippedPage <= document.page_count; skippedPage++) {
          putPageError(document.id, skippedPage, skippedMessage);
          failureByPage.set(skippedPage, { pageNumber: skippedPage, message: skippedMessage });
        }
        job.failures = Array.from(failureByPage.values());
        job.completed = document.page_count;
        break;
      }
    }
  } while (retryPass);
  job.currentPages = [];
  if (succeededPages.size > 0) {
    setDocumentStatus(db, document.id, "AWAITING VERIFICATION", job.failures.length ? job.failures.map(item => "Page " + item.pageNumber + ": " + item.message).join("; ") : null);
    job.status = job.failures.length ? "partial" : "done";
    if (job.failures.length) job.error = succeededPages.size + " page(s) read; " + job.failures.length + " page(s) need attention. " + job.failures[0].message;
  } else {
    setDocumentStatus(db, document.id, "OCR ERROR", job.failures.map(item => "Page " + item.pageNumber + ": " + item.message).join("; "));
    job.status = "error";
    job.error = job.failures.length ? "No pages could be read. " + job.failures[0].message : "No pages could be read.";
  }
  job.finishedAt = now();
}

async function initialize() {
  await Promise.all([fs.mkdir(UPLOADS, { recursive: true }), fs.mkdir(PAGES, { recursive: true }), fs.mkdir(EXPORTS, { recursive: true }), fs.mkdir(TMP, { recursive: true })]);
  db = openDatabase(path.join(DATA, "wine-shop.sqlite"));
  if (getMeta(db, "cash_total_rule_confirmed") !== "true") {
    setMeta(db, "cash_summary_formula_enabled", "true");
    setMeta(db, "cash_total_rule_confirmed", "true");
  }
  if (!getMeta(db, "active_rate_version")) {
    const sourceWorkbook = path.join(ROOT, "Book1.xlsx");
    try {
      await fs.access(sourceWorkbook);
      const workbook = await importWorkbook(sourceWorkbook, WORKBOOK_SCRIPT);
      seedRateWorkbook(db, workbook);
      console.log("Loaded " + workbook.rows.length + " rates from the provided workbook.");
    } catch (error) {
      console.error("The provided rate workbook could not be loaded:", error.message);
    }
  }
  const names = await fs.readdir(ROOT);
  for (const filename of names.filter(name => name.toLowerCase().endsWith(".pdf"))) {
    const sourcePath = path.join(ROOT, filename);
    try {
      const count = await pageCount(sourcePath);
      const knownRegister = count === 8;
      seedDocument(db, { filename, path: sourcePath, isReference: true, documentType: knownRegister ? "daily_register" : "unknown", pageCount: count });
    } catch (error) {
      console.error("Skipping unreadable reference PDF " + filename + ": " + error.message);
    }
  }
}

async function handle(request, response) {
  const url = new URL(request.url, "http://127.0.0.1");
  const method = request.method.toUpperCase();
  const pathname = decodeURIComponent(url.pathname);
  if (pathname === "/api/auth/session" && method === "GET") {
    const user = sessionUser(request);
    json(response, 200, { enabled: true, authenticated: Boolean(user), username: user?.username || null });
    return;
  }
  if (pathname === "/api/auth/register" && method === "POST") {
    const limit = signupRateLimit(request);
    if (!limit.allowed) {
      response.setHeader("retry-after", String(limit.retryAfterSeconds));
      json(response, 429, { error: "Too many accounts were created from this connection. Try again later." });
      return;
    }
    recordSignupAttempt(request);
    const body = await readJson(request, 8_192);
    const account = await registerAccount(db, body.username, body.password);
    const rememberMe = body.rememberMe === true;
    response.setHeader("set-cookie", sessionCookie(createSession(account, rememberMe), rememberMe));
    json(response, 201, { authenticated: true, username: account.username });
    return;
  }
  if (pathname === "/api/auth/login" && method === "POST") {
    const limit = loginRateLimit(request);
    if (!limit.allowed) {
      response.setHeader("retry-after", String(limit.retryAfterSeconds));
      json(response, 429, { error: "Too many sign-in attempts. Wait a little and try again." });
      return;
    }
    const body = await readJson(request, 8_192);
    const account = await authenticateAccount(db, body.username, body.password);
    if (!account) {
      recordFailedLogin(request);
      json(response, 401, { error: "The username or password is incorrect." });
      return;
    }
    clearLoginFailures(request);
    const rememberMe = body.rememberMe === true;
    response.setHeader("set-cookie", sessionCookie(createSession(account, rememberMe), rememberMe));
    json(response, 200, { authenticated: true, username: account.username });
    return;
  }
  if (pathname === "/api/auth/logout" && method === "POST") {
    invalidateSession(request);
    response.setHeader("set-cookie", clearedSessionCookie());
    json(response, 200, { authenticated: false });
    return;
  }
  const publicLoginFiles = new Set(["/login", "/login.html", "/login.js", "/login.css", "/styles.css"]);
  if (authEnabled() && pathname !== "/api/health" && !publicLoginFiles.has(pathname) && !isAuthenticated(request)) {
    if (pathname.startsWith("/api/")) json(response, 401, { error: "Sign in to continue." });
    else if (method === "GET" || method === "HEAD") {
      response.writeHead(303, { location: "/login", "cache-control": "no-store" });
      response.end();
    } else json(response, 401, { error: "Sign in to continue." });
    return;
  }
  if ((pathname === "/login" || pathname === "/login.html") && (!authEnabled() || isAuthenticated(request))) {
    response.writeHead(303, { location: "/", "cache-control": "no-store" });
    response.end();
    return;
  }
  if (pathname.startsWith("/api/")) {
    if (method === "GET" && pathname === "/api/dashboard") {
      const documents = listDocuments(db);
      const reports = listReports(db);
      const rates = listRates(db);
      const entries = listEntries(db);
      json(response, 200, {
        documents,
        reports,
        rates: { version: rates.version, rows: rates.rows },
        metrics: {
          documents: documents.length,
          entries: entries.length,
          correct: entries.filter(item => item.status === "CORRECT").length,
          errors: entries.filter(item => item.status === "ERROR").length,
          needsReview: entries.filter(item => item.status === "NEEDS REVIEW").length,
        },
        ocrConfigured: ocrConfiguration().configured,
        provider: ocrConfiguration().provider,
        model: ocrConfiguration().model,
        formulas: getFormulaSettings(db),
      });
      return;
    }
    if (method === "GET" && pathname === "/api/settings") {
      json(response, 200, {
        ocrConfigured: ocrConfiguration().configured,
        provider: ocrConfiguration().provider,
        model: ocrConfiguration().model,
        formulas: getFormulaSettings(db),
        storagePath: DATA,
        deploymentMode: process.env.NODE_ENV === "production" ? "hosted" : "local",
      });
      return;
    }
    if (method === "PUT" && pathname === "/api/settings") {
      const settings = await readJson(request);
      saveFormulaSettings(db, settings);
      json(response, 200, { saved: true, formulas: getFormulaSettings(db) });
      return;
    }
    if (method === "GET" && pathname === "/api/documents") {
      json(response, 200, listDocuments(db));
      return;
    }
    const deleteDocumentMatch = pathname.match(/^\/api\/documents\/([^/]+)$/);
    if (method === "DELETE" && deleteDocumentMatch) {
      const document = getDocument(db, deleteDocumentMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      const activeJob = Array.from(JOBS.values()).find(job => job.documentId === document.id && job.status === "running");
      if (activeJob) throw fail("Wait for this PDF to finish reading before deleting it.", 409);
      const deleted = deleteDocument(db, document.id);
      if (!deleted) throw fail("PDF not found.", 404);
      try {
        const pageCache = path.resolve(PAGES, document.id);
        if (pathIsInside(pageCache, PAGES)) await fs.rm(pageCache, { recursive: true, force: true });
        const sourcePath = path.resolve(document.stored_path);
        if (!document.isReference && pathIsInside(sourcePath, UPLOADS)) await fs.rm(sourcePath, { force: true });
      } catch (error) {
        console.warn("Could not remove all files for deleted PDF " + document.filename + ": " + error.message);
      }
      json(response, 200, { deleted: true, reportsDeleted: deleted.reportCount, referenceOriginalKept: document.isReference });
      return;
    }
    if (method === "POST" && pathname === "/api/uploads") {
      const parts = await readMultipart(request);
      const files = parts.filter(part => part.name === "pdfs" && part.filename);
      if (!files.length) throw fail("Choose at least one PDF.");
      const created = [];
      for (const file of files) {
        if (!file.filename.toLowerCase().endsWith(".pdf") || file.data.slice(0, 5).toString() !== "%PDF-") throw fail(file.filename + " is not a valid PDF file.");
        if (file.data.length > 100 * 1024 * 1024) throw fail(file.filename + " is over the 100 MB limit.", 413);
        const id = crypto.randomUUID();
        const destination = path.join(UPLOADS, id + ".pdf");
        await fs.writeFile(destination, file.data, { flag: "wx" });
        const count = await pageCount(destination);
        if (count > 40) { await fs.rm(destination, { force: true }); throw fail(file.filename + " has more than 40 pages. Split it first.", 413); }
        const rateVersion = listRates(db).version;
        db.prepare("INSERT INTO documents(id,filename,stored_path,is_reference,document_type,upload_date,page_count,status,rate_version_id) VALUES(?,?,?,0,'unknown',?,?, 'AWAITING OCR',?)")
          .run(id, file.filename, destination, now(), count, rateVersion?.id || null);
        created.push(getDocument(db, id));
      }
      json(response, 201, { files: created.map(file => ({ id: file.id, filename: file.filename, pageCount: file.page_count })) });
      return;
    }
    if (method === "GET" && pathname === "/api/rates") {
      const current = listRates(db);
      json(response, 200, { version: current.version, rows: current.rows });
      return;
    }
    if (method === "GET" && pathname === "/api/rates/history") {
      const versions = db.prepare("SELECT v.*,COUNT(i.id) AS count FROM rate_versions v LEFT JOIN rate_items i ON i.version_id=v.id GROUP BY v.id ORDER BY v.id DESC").all()
        .map(item => ({ ...item, approved: Boolean(item.approved) }));
      json(response, 200, versions);
      return;
    }
    if (method === "GET" && pathname === "/api/rates/export.xlsx") {
      const rateData = listRates(db);
      if (!rateData.version) throw fail("Load a rate workbook before downloading rates.", 404);
      const rows = rateData.rows.map(row => ({
        "Brand / Product": row.name, "Size": row.size, "MRP / Government rate": row.rate,
        "Workbook quantity (reference only)": row.quantity, "Category": row.category,
      }));
      const file = path.join(EXPORTS, "government-rates-" + crypto.randomUUID() + ".xlsx");
      await exportWorkbook({ sheets: [{ name: "Government Rates", headers: Object.keys(rows[0] || { "Brand / Product": "", Size: "", "MRP / Government rate": "", "Workbook quantity (reference only)": "", Category: "" }), rows }] }, file, WORKBOOK_SCRIPT, TMP);
      sendFile(response, file, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "government-rates.xlsx");
      return;
    }
    if (method === "POST" && pathname === "/api/rates/preview") {
      const parts = await readMultipart(request);
      const file = parts.find(part => part.name === "workbook" && part.filename);
      if (!file || !file.filename.toLowerCase().match(/\.(xlsx|xlsm)$/)) throw fail("Choose an .xlsx or .xlsm workbook.");
      if (file.data[0] !== 0x50 || file.data[1] !== 0x4b) throw fail("This file does not look like an Excel workbook.");
      const uploadPath = path.join(TMP, crypto.randomUUID() + path.extname(file.filename));
      await fs.writeFile(uploadPath, file.data, { flag: "wx" });
      let workbook;
      try { workbook = await importWorkbook(uploadPath, WORKBOOK_SCRIPT); }
      catch (error) { throw fail("The workbook could not be read: " + error.message); }
      const errors = checkWorkbookRows(workbook);
      const previewId = crypto.randomUUID();
      db.prepare("INSERT INTO import_previews(id,data_json,created_at) VALUES(?,?,?)").run(previewId, JSON.stringify({ workbook, fileName: file.filename, errors }), now());
      json(response, 200, { previewId, valid: errors.length === 0, errors, rows: workbook.rows.length, sheetCount: workbook.sheetCount, sheets: workbook.sheets });
      return;
    }
    if (method === "POST" && pathname === "/api/rates/commit") {
      const body = await readJson(request);
      if (body.approve !== true) throw fail("Approve the preview before saving the replacement workbook.");
      const preview = db.prepare("SELECT * FROM import_previews WHERE id=?").get(body.previewId);
      if (!preview) throw fail("This workbook preview expired. Please upload it again.", 404);
      const data = JSON.parse(preview.data_json);
      if (data.errors.length) throw fail("Fix all workbook problems before saving rates.");
      const currentRows = data.workbook.rows.map(row => ({ ...row, approved: true }));
      const versionId = addRateVersion(db, {
        label: "Imported from " + data.fileName,
        sourceFile: data.fileName,
        approved: true,
        notes: "Replacement government rate workbook approved in Manage Government Rates.",
        rows: currentRows,
      });
      setMeta(db, "source_workbook", data.fileName);
      db.prepare("DELETE FROM import_previews WHERE id=?").run(body.previewId);
      json(response, 201, { versionId, count: currentRows.length });
      return;
    }
    if (method === "POST" && pathname === "/api/rates") {
      const body = await readJson(request);
      const current = listRates(db);
      const rows = cloneRateRows(current.rows);
      const newRow = { name: String(body.name || "").trim(), size: String(body.size || "").trim(), rate: Number(body.rate), quantity: null, category: body.category || "Unassigned" };
      if (!newRow.name || !newRow.size || !Number.isFinite(newRow.rate) || newRow.rate <= 0) throw fail("Enter a brand name, size, and a rate greater than zero.");
      if (rows.some(row => normalizeName(row.name) === normalizeName(newRow.name) && normalizeSize(row.size) === normalizeSize(newRow.size))) throw fail("A rate already exists for this brand and size.");
      rows.push(newRow);
      const versionId = addRateVersion(db, { label: "Rate edited on " + new Date().toLocaleDateString("en-IN"), sourceFile: "Individual edits", approved: true, rows });
      json(response, 201, { versionId });
      return;
    }
    const rateEdit = pathname.match(/^\/api\/rates\/(\d+)$/);
    if (method === "PUT" && rateEdit) {
      const body = await readJson(request);
      const current = listRates(db);
      const rows = cloneRateRows(current.rows);
      const target = current.rows.findIndex(row => row.id === Number(rateEdit[1]));
      if (target < 0) throw fail("This rate row is no longer current. Refresh and try again.", 404);
      const next = { ...rows[target] };
      if (body.name !== undefined) next.name = String(body.name).trim();
      if (body.size !== undefined) next.size = String(body.size).trim();
      if (body.category !== undefined) next.category = String(body.category);
      if (body.rate !== undefined) next.rate = Number(body.rate);
      if (!next.name || !next.size || !Number.isFinite(Number(next.rate)) || Number(next.rate) <= 0) throw fail("Enter a brand, size, and rate greater than zero.");
      if (rows.some((row, index) => index !== target && normalizeName(row.name) === normalizeName(next.name) && normalizeSize(row.size) === normalizeSize(next.size))) throw fail("Another rate has this same brand and size.");
      rows[target] = next;
      const versionId = addRateVersion(db, { label: "Rate edited on " + new Date().toLocaleDateString("en-IN"), sourceFile: "Individual edits", approved: true, rows });
      json(response, 200, { versionId });
      return;
    }
    if (method === "DELETE" && rateEdit) {
      const body = await readJson(request);
      if (body.confirmed !== true) throw fail("Confirm before deleting this brand.");
      const current = listRates(db);
      const target = current.rows.findIndex(row => row.id === Number(rateEdit[1]));
      if (target < 0) throw fail("This rate row is no longer current.", 404);
      const rows = cloneRateRows(current.rows);
      rows.splice(target, 1);
      const versionId = addRateVersion(db, { label: "Brand removed on " + new Date().toLocaleDateString("en-IN"), sourceFile: "Individual edits", approved: true, rows });
      json(response, 200, { versionId });
      return;
    }
    if (method === "GET" && pathname === "/api/reports") {
      json(response, 200, listReports(db));
      return;
    }
    if (method === "POST" && pathname === "/api/reports") {
      const body = await readJson(request);
      const document = getDocument(db, body.documentId);
      if (!document) throw fail("Choose a PDF that is in the workspace.", 404);
      const report = buildReport(db, document.id);
      const rateData = listRates(db, report.rateVersionId);
      const id = saveReport(db, {
        documentId: document.id, reportDate: report.reportDate, sourceFilename: document.filename,
        rateVersionId: report.rateVersionId, rates: rateData.rows, report,
      });
      json(response, 201, { id, report });
      return;
    }
    const savedReportMatch = pathname.match(/^\/api\/reports\/([^/]+)(?:\/report\.(xlsx|pdf))?$/);
    if (savedReportMatch) {
      const reportId = savedReportMatch[1];
      const saved = getReport(db, reportId);
      if (!saved) throw fail("Saved report not found.", 404);
      if (method === "GET" && !savedReportMatch[2]) { json(response, 200, saved.report); return; }
      if (method === "GET" && savedReportMatch[2] === "xlsx") {
        const file = path.join(EXPORTS, "saved-" + crypto.randomUUID() + ".xlsx");
        await exportWorkbook(reportWorkbook(saved.report), file, WORKBOOK_SCRIPT, TMP);
        sendFile(response, file, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "wine-shop-report.xlsx");
        return;
      }
      if (method === "GET" && savedReportMatch[2] === "pdf") {
        const file = await makeReportPdf(saved.report);
        sendFile(response, file, "application/pdf", "wine-shop-report.pdf");
        return;
      }
    }
    const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (method === "GET" && pathname === "/api/jobs/active") {
      json(response, 200, Array.from(JOBS.values()).filter(job => job.status === "running"));
      return;
    }
    if (method === "GET" && jobMatch) {
      const job = JOBS.get(jobMatch[1]);
      if (!job) throw fail("This page-reading job is no longer available.", 404);
      json(response, 200, job);
      return;
    }
    const docReportMatch = pathname.match(/^\/api\/documents\/([^/]+)\/(results|report\.(xlsx|pdf))$/);
    if (docReportMatch) {
      const document = getDocument(db, docReportMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      if (method === "GET" && docReportMatch[2] === "results") { json(response, 200, buildReport(db, document.id)); return; }
      if (method === "GET" && docReportMatch[3] === "xlsx") {
        const report = buildReport(db, document.id);
        const file = path.join(EXPORTS, "current-" + crypto.randomUUID() + ".xlsx");
        await exportWorkbook(reportWorkbook(report), file, WORKBOOK_SCRIPT, TMP);
        sendFile(response, file, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "wine-shop-report.xlsx");
        return;
      }
      if (method === "GET" && docReportMatch[3] === "pdf") {
        const report = buildReport(db, document.id);
        const file = await makeReportPdf(report);
        sendFile(response, file, "application/pdf", "wine-shop-report.pdf");
        return;
      }
    }
    const extractMatch = pathname.match(/^\/api\/documents\/([^/]+)\/extract$/);
    if (method === "POST" && extractMatch) {
      const job = await startOcrJob(extractMatch[1]);
      json(response, 202, { jobId: job.id, pageCount: job.total });
      return;
    }
    const rotationMatch = pathname.match(/^\/api\/documents\/([^/]+)\/pages\/(\d+)\/rotation$/);
    if (method === "POST" && rotationMatch) {
      const doc = getDocument(db, rotationMatch[1]);
      if (!doc) throw fail("PDF not found.", 404);
      const body = await readJson(request);
      const rotation = Number(body.rotation);
      if (![0, 90, 180, 270].includes(rotation)) throw fail("Choose a rotation of 0, 90, 180, or 270 degrees.");
      const pageNo = Number(rotationMatch[2]);
      if (pageNo < 1 || pageNo > doc.page_count) throw fail("Page number is out of range.");
      setPageRotation(db, doc.id, pageNo, rotation);
      json(response, 200, { rotation });
      return;
    }
    const summaryMatch = pathname.match(/^\/api\/documents\/([^/]+)\/pages\/(\d+)\/summary$/);
    if (method === "POST" && summaryMatch) {
      const document = getDocument(db, summaryMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      const pageNo = Number(summaryMatch[2]);
      if (pageNo < 1 || pageNo > document.page_count) throw fail("Page number is out of range.");
      const body = await readJson(request);
      const summary = body.summary;
      if (!summary || typeof summary !== "object" || !Array.isArray(summary.counterRows)) throw fail("Cash summary values could not be read.");
      for (const row of summary.counterRows) {
        for (const field of ["counter1", "counter2"]) {
          if (row[field] !== null && (!Number.isFinite(Number(row[field])) || Number(row[field]) < 0)) throw fail("Cash payment values must be zero or greater.");
        }
      }
      for (const field of ["otherCash", "expenditure", "balance", "cash", "total"]) {
        if (summary[field] !== null && (!Number.isFinite(Number(summary[field])) || Number(summary[field]) < 0)) throw fail("Cash summary values must be zero or greater.");
      }
      ensureManualPage(db, document.id, pageNo, pageNo === 8 ? "Cash and payment summary" : "Register entries");
      updatePageSummary(db, document.id, pageNo, { corrected: summary, confirmed: body.confirmed === true, status: "NEEDS REVIEW", result: null });
      const report = buildReport(db, document.id);
      json(response, 200, { status: report.pages.find(item => item.pageNumber === pageNo)?.dailySummaryStatus || "NEEDS REVIEW" });
      return;
    }
    const totalOverrideMatch = pathname.match(/^\/api\/documents\/([^/]+)\/pages\/(\d+)\/total-override$/);
    if (method === "POST" && totalOverrideMatch) {
      const document = getDocument(db, totalOverrideMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      const pageNo = Number(totalOverrideMatch[2]);
      if (pageNo < 1 || pageNo > document.page_count) throw fail("Page number is out of range.");
      const body = await readJson(request);
      if (typeof body.confirmed !== "boolean") throw fail("Choose whether the handwritten page total is correct.");
      updatePageTotalOverride(db, document.id, pageNo, body.confirmed ? "CORRECT" : null);
      const report = buildReport(db, document.id);
      json(response, 200, { page: report.pages.find(page => page.pageNumber === pageNo) });
      return;
    }
    const manualEntryMatch = pathname.match(/^\/api\/documents\/([^/]+)\/pages\/(\d+)\/manual-entries$/);
    if (method === "POST" && manualEntryMatch) {
      const document = getDocument(db, manualEntryMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      const pageNo = Number(manualEntryMatch[2]);
      if (pageNo < 1 || pageNo > document.page_count) throw fail("Page number is out of range.");
      const body = await readJson(request);
      const fields = verifyNumericFields(body.fields || {});
      fields.brand = String(fields.brand || "").trim();
      fields.size = String(fields.size || "").trim();
      if (!fields.brand || !fields.size) throw fail("Enter the brand and size from the scanned page.");
      const category = String(body.category || fields.category || "Register entries").trim().slice(0, 80) || "Register entries";
      delete fields.category;
      const currentRates = listRates(db);
      if (currentRates.version) updateDocumentRateVersion(db, document.id, currentRates.version.id);
      const id = addManualEntry(db, document.id, pageNo, category, fields);
      const report = buildReport(db, document.id);
      json(response, 201, { entryId: id, report });
      return;
    }
    const pageMatch = pathname.match(/^\/api\/documents\/([^/]+)\/pages\/(\d+)(\/image)?$/);
    if (method === "GET" && pageMatch) {
      const document = getDocument(db, pageMatch[1]);
      if (!document) throw fail("PDF not found.", 404);
      const pageNo = Number(pageMatch[2]);
      if (pageNo < 1 || pageNo > document.page_count) throw fail("Page number is out of range.");
      const page = getPage(db, document.id, pageNo);
      const filePath = allowedDocumentPath(document);
      const imagePath = await renderPage(filePath, document.id, pageNo, PAGES, page?.rotation || 0, ROTATE_SCRIPT);
      if (pageMatch[3] === "/image") {
        sendFile(response, imagePath, "image/jpeg");
        return;
      }
      json(response, 200, { page, rotation: page?.rotation || 0, imageUrl: "/api/documents/" + document.id + "/pages/" + pageNo + "/image" });
      return;
    }
    const verifyMatch = pathname.match(/^\/api\/entries\/([^/]+)\/verify$/);
    if (method === "POST" && verifyMatch) {
      const body = await readJson(request);
      const entryInfo = getEntryForId(verifyMatch[1]);
      if (!entryInfo) throw fail("This brand entry could not be found.", 404);
      const fields = verifyNumericFields(body.fields || {});
      const corrected = fields;
      updateEntry(db, verifyMatch[1], { corrected, confirmed: body.confirmed === true, status: "NEEDS REVIEW", result: null });
      const report = buildReport(db, entryInfo.document.id);
      const savedEntry = listEntries(db, entryInfo.document.id).find(entry => entry.id === verifyMatch[1]);
      json(response, 200, { status: savedEntry?.status || "NEEDS REVIEW", report });
      return;
    }
    if (method === "GET" && pathname === "/api/health") {
      json(response, 200, { ok: true, node: process.version, sqlite: true });
      return;
    }
    throw fail("This page was not found.", 404);
  }

  if (method !== "GET" && method !== "HEAD") throw fail("Use the website buttons to submit data.", 405);
  const relative = pathname === "/" ? "index.html" : pathname === "/login" ? "login.html" : pathname.replace(/^\/+/, "");
  const filename = path.resolve(PUBLIC, relative);
  if (!filename.toLowerCase().startsWith(PUBLIC.toLowerCase() + path.sep.toLowerCase())) throw fail("Page not found.", 404);
  try { await fs.access(filename); } catch { throw fail("Page not found.", 404); }
  response.writeHead(200, { "content-type": fileType(filename), "x-content-type-options": "nosniff", "cache-control": "no-cache" });
  if (method === "HEAD") return response.end();
  createReadStream(filename).pipe(response);
}

let db;
const server = http.createServer((request, response) => {
  handle(request, response).catch(error => {
    if (response.headersSent) return response.destroy();
    const status = error.status || 500;
    if (status >= 500) console.error(error.stack || error.message);
    json(response, status, { error: error.message || "Something went wrong." });
  });
});

initialize().then(() => {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 4173);
  server.listen(port, host, () => console.log("Wine shop account checker is running at http://" + host + ":" + port));
}).catch(error => {
  console.error("Website startup failed:", error.stack || error.message);
  process.exitCode = 1;
});

module.exports = { checkWorkbookRows, verifyNumericFields };

