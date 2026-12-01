const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function now() { return new Date().toISOString(); }
function parseJson(value, fallback = null) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}

function openDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;\n" +
    "CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);\n" +
    "CREATE TABLE IF NOT EXISTS rate_versions(id INTEGER PRIMARY KEY AUTOINCREMENT,label TEXT NOT NULL,source_file TEXT,approved INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,notes TEXT);\n" +
    "CREATE TABLE IF NOT EXISTS rate_items(id INTEGER PRIMARY KEY AUTOINCREMENT,version_id INTEGER NOT NULL REFERENCES rate_versions(id),name TEXT NOT NULL,size TEXT NOT NULL,rate TEXT,quantity TEXT,category TEXT NOT NULL DEFAULT 'Unassigned',source_sheet TEXT,source_row INTEGER);\n" +
    "CREATE INDEX IF NOT EXISTS rate_items_version_idx ON rate_items(version_id);\n" +
    "CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,filename TEXT NOT NULL,stored_path TEXT NOT NULL,is_reference INTEGER NOT NULL DEFAULT 0,document_type TEXT NOT NULL DEFAULT 'unknown',register_date TEXT,upload_date TEXT NOT NULL,page_count INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'AWAITING OCR',rate_version_id INTEGER REFERENCES rate_versions(id),last_error TEXT);\n" +
    "CREATE TABLE IF NOT EXISTS pages(id INTEGER PRIMARY KEY AUTOINCREMENT,document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,page_number INTEGER NOT NULL,category TEXT,document_type TEXT NOT NULL DEFAULT 'unknown',register_date TEXT,handwritten_total TEXT,page_notes_json TEXT NOT NULL DEFAULT '[]',summary_json TEXT NOT NULL DEFAULT '{}',corrected_summary_json TEXT,summary_confirmed INTEGER NOT NULL DEFAULT 0,summary_status TEXT NOT NULL DEFAULT 'NEEDS REVIEW',summary_result_json TEXT,rotation INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'AWAITING OCR',UNIQUE(document_id,page_number));\n" +
    "CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,page_number INTEGER NOT NULL,category TEXT,original_json TEXT NOT NULL,corrected_json TEXT,confidence REAL,review_notes_json TEXT NOT NULL DEFAULT '[]',bbox_json TEXT,confirmed INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'NEEDS REVIEW',result_json TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);\n" +
    "CREATE INDEX IF NOT EXISTS entries_doc_idx ON entries(document_id,page_number);\n" +
    "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT NOT NULL COLLATE NOCASE UNIQUE,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);\n" +
    "CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES documents(id),report_date TEXT,source_filename TEXT NOT NULL,rate_version_id INTEGER NOT NULL REFERENCES rate_versions(id),rates_snapshot_json TEXT NOT NULL,report_json TEXT NOT NULL,created_at TEXT NOT NULL);\n" +
    "CREATE TABLE IF NOT EXISTS import_previews(id TEXT PRIMARY KEY,data_json TEXT NOT NULL,created_at TEXT NOT NULL);\n" +
    "CREATE TABLE IF NOT EXISTS deleted_reference_documents(stored_path TEXT PRIMARY KEY,deleted_at TEXT NOT NULL);");
  const pageColumns = db.prepare("PRAGMA table_info(pages)").all().map(column => column.name);
  if (!pageColumns.includes("page_total_override")) db.exec("ALTER TABLE pages ADD COLUMN page_total_override TEXT");
  return db;
}

function getMeta(db, key, fallback = null) {
  return db.prepare("SELECT value FROM meta WHERE key=?").get(key)?.value ?? fallback;
}
function setMeta(db, key, value) {
  db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value));
}

function addRateVersion(db, { label, sourceFile = null, approved = false, notes = null, rows }) {
  const result = db.prepare("INSERT INTO rate_versions(label,source_file,approved,created_at,notes) VALUES(?,?,?,?,?)")
    .run(label, sourceFile, approved ? 1 : 0, now(), notes);
  const versionId = Number(result.lastInsertRowid);
  const insert = db.prepare("INSERT INTO rate_items(version_id,name,size,rate,quantity,category,source_sheet,source_row) VALUES(?,?,?,?,?,?,?,?)");
  for (const row of rows) {
    insert.run(versionId, row.name, row.size, row.rate == null ? null : String(row.rate), row.quantity == null ? null : String(row.quantity), row.category || "Unassigned", row.sourceSheet || null, row.sourceRow || null);
  }
  setMeta(db, "active_rate_version", versionId);
  return versionId;
}

function listRates(db, versionId = Number(getMeta(db, "active_rate_version", 0))) {
  if (!versionId) return { version: null, rows: [] };
  const version = db.prepare("SELECT * FROM rate_versions WHERE id=?").get(versionId);
  if (!version) return { version: null, rows: [] };
  const rows = db.prepare("SELECT id,name,size,rate,quantity,category,source_sheet AS sourceSheet,source_row AS sourceRow FROM rate_items WHERE version_id=? ORDER BY id").all(versionId)
    .map(row => ({ ...row, approved: Boolean(version.approved) }));
  return { version: { ...version, approved: Boolean(version.approved) }, rows };
}

function seedRateWorkbook(db, workbook) {
  if (getMeta(db, "active_rate_version") || !workbook?.rows?.length) return false;
  addRateVersion(db, {
    label: "Imported from " + workbook.workbookName,
    sourceFile: workbook.workbookName,
    approved: true,
    notes: "Rate list loaded from the reference workbook. Its quantity column is kept for reference and is not used as the unit rate.",
    rows: workbook.rows,
  });
  setMeta(db, "source_workbook", workbook.workbookName);
  setMeta(db, "sold_formula_enabled", "true");
  setMeta(db, "amount_formula_enabled", "true");
  setMeta(db, "stock_value_enabled", "true");
  return true;
}

function seedDocument(db, { filename, path, isReference = true, documentType = "unknown", pageCount = 0 }) {
  if (isReferenceDeleted(db, path)) return null;
  const found = db.prepare("SELECT id FROM documents WHERE stored_path=?").get(path);
  if (found) return found.id;
  const id = crypto.randomUUID();
  const versionId = Number(getMeta(db, "active_rate_version", 0)) || null;
  db.prepare("INSERT INTO documents(id,filename,stored_path,is_reference,document_type,upload_date,page_count,status,rate_version_id) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(id, filename, path, isReference ? 1 : 0, documentType, now(), pageCount, "AWAITING OCR", versionId);
  return id;
}

function isReferenceDeleted(db, storedPath) {
  return Boolean(db.prepare("SELECT 1 FROM deleted_reference_documents WHERE stored_path=?").get(storedPath));
}

function deleteDocument(db, id) {
  const document = getDocument(db, id);
  if (!document) return null;
  const reportCount = Number(db.prepare("SELECT COUNT(*) AS count FROM reports WHERE document_id=?").get(id).count);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (document.isReference) {
      db.prepare("INSERT INTO deleted_reference_documents(stored_path,deleted_at) VALUES(?,?) ON CONFLICT(stored_path) DO NOTHING")
        .run(document.stored_path, now());
    }
    db.prepare("DELETE FROM reports WHERE document_id=?").run(id);
    db.prepare("DELETE FROM documents WHERE id=?").run(id);
    db.exec("COMMIT");
    return { document, reportCount };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function updateDocumentRateVersion(db, id, versionId) {
  db.prepare("UPDATE documents SET rate_version_id=? WHERE id=?").run(versionId, id);
}

function listDocuments(db) {
  return db.prepare("SELECT d.*,(SELECT COUNT(*) FROM entries e WHERE e.document_id=d.id) AS entry_count,(SELECT COUNT(*) FROM entries e WHERE e.document_id=d.id AND e.status='CORRECT') AS correct_count,(SELECT COUNT(*) FROM entries e WHERE e.document_id=d.id AND e.status='ERROR') AS error_count,(SELECT COUNT(*) FROM entries e WHERE e.document_id=d.id AND e.status='NEEDS REVIEW') AS review_count FROM documents d ORDER BY d.upload_date DESC")
    .all().map(row => ({
      id: row.id, filename: row.filename, isReference: Boolean(row.is_reference), documentType: row.document_type,
      registerDate: row.register_date, uploadDate: row.upload_date, pageCount: row.page_count, status: row.status,
      rateVersionId: row.rate_version_id, entryCount: row.entry_count, correctCount: row.correct_count,
      errorCount: row.error_count, reviewCount: row.review_count, lastError: row.last_error,
    }));
}

function getDocument(db, id) {
  const row = db.prepare("SELECT * FROM documents WHERE id=?").get(id);
  if (!row) return null;
  return {
    ...row, isReference: Boolean(row.is_reference), uploadDate: row.upload_date,
    pageCount: row.page_count, documentType: row.document_type, registerDate: row.register_date,
    rateVersionId: row.rate_version_id, lastError: row.last_error,
  };
}

function upsertPageExtraction(db, documentId, pageNumber, extraction) {
  db.prepare("INSERT INTO pages(document_id,page_number,category,document_type,register_date,handwritten_total,page_notes_json,summary_json,status) VALUES(?,?,?,?,?,?,?,?, 'DONE') ON CONFLICT(document_id,page_number) DO UPDATE SET category=excluded.category,document_type=excluded.document_type,register_date=excluded.register_date,handwritten_total=excluded.handwritten_total,page_notes_json=excluded.page_notes_json,summary_json=excluded.summary_json,corrected_summary_json=NULL,summary_confirmed=0,summary_status='NEEDS REVIEW',summary_result_json=NULL,page_total_override=NULL,status='DONE'")
    .run(documentId, pageNumber, extraction.category ?? null, extraction.documentType || "unknown", extraction.registerDate ?? null, extraction.handwrittenPageTotal == null ? null : String(extraction.handwrittenPageTotal), JSON.stringify(extraction.pageNotes || []), JSON.stringify(extraction.dailySummary || null));
  db.prepare("DELETE FROM entries WHERE document_id=? AND page_number=?").run(documentId, pageNumber);
  const insert = db.prepare("INSERT INTO entries(id,document_id,page_number,category,original_json,confidence,review_notes_json,bbox_json,confirmed,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,'NEEDS REVIEW',?,?)");
  for (const row of extraction.rows || []) {
    insert.run(crypto.randomUUID(), documentId, pageNumber, extraction.category || null, JSON.stringify(row), Number(row.confidence) || 0, JSON.stringify(row.reviewNotes || []), JSON.stringify(row.bbox || null), now(), now());
  }
  if (extraction.registerDate) db.prepare("UPDATE documents SET register_date=? WHERE id=? AND (register_date IS NULL OR register_date='')").run(extraction.registerDate, documentId);
  const types = db.prepare("SELECT DISTINCT document_type AS type FROM pages WHERE document_id=? AND status='DONE'").all(documentId).map(row => row.type);
  const detected = types.length === 1 ? types[0] : (types.includes("daily_register") ? "daily_register" : "unknown");
  db.prepare("UPDATE documents SET document_type=?,last_error=NULL WHERE id=?").run(detected, documentId);
}

function ensureManualPage(db, documentId, pageNumber, category = "Register entries") {
  db.prepare("INSERT INTO pages(document_id,page_number,category,document_type,status,page_notes_json) VALUES(?,?,?,'daily_register','DONE','[]') ON CONFLICT(document_id,page_number) DO UPDATE SET category=CASE WHEN pages.category IS NULL OR pages.category='' THEN excluded.category ELSE pages.category END,document_type='daily_register',status='DONE',page_notes_json='[]'")
    .run(documentId, pageNumber, category || "Register entries");
  db.prepare("UPDATE documents SET document_type='daily_register',last_error=NULL WHERE id=?").run(documentId);
}

function addManualEntry(db, documentId, pageNumber, category, fields) {
  ensureManualPage(db, documentId, pageNumber, category);
  const id = crypto.randomUUID();
  const original = { ...fields, manualEntry: true };
  db.prepare("INSERT INTO entries(id,document_id,page_number,category,original_json,confidence,review_notes_json,bbox_json,confirmed,status,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,NULL,0,'NEEDS REVIEW',?,?)")
    .run(id, documentId, pageNumber, category || "Register entries", JSON.stringify(original), JSON.stringify(["Entered manually; compare with the scanned page before confirming."]), now(), now());
  return id;
}

function listEntries(db, documentId = null, pageNumber = null) {
  let sql = "SELECT * FROM entries"; const clauses = []; const params = [];
  if (documentId) { clauses.push("document_id=?"); params.push(documentId); }
  if (pageNumber) { clauses.push("page_number=?"); params.push(pageNumber); }
  if (clauses.length) sql += " WHERE " + clauses.join(" AND ");
  sql += " ORDER BY document_id,page_number,created_at";
  return db.prepare(sql).all(...params).map(row => ({
    id: row.id, documentId: row.document_id, pageNumber: row.page_number, category: row.category,
    original: parseJson(row.original_json, {}), corrected: parseJson(row.corrected_json),
    confidence: row.confidence, reviewNotes: parseJson(row.review_notes_json, []),
    bbox: parseJson(row.bbox_json), confirmed: Boolean(row.confirmed), status: row.status,
    result: parseJson(row.result_json),
  }));
}

function getPage(db, documentId, pageNumber) {
  const page = db.prepare("SELECT * FROM pages WHERE document_id=? AND page_number=?").get(documentId, pageNumber);
  return page ? {
    ...page, handwrittenTotal: page.handwritten_total, pageNotes: parseJson(page.page_notes_json, []),
    dailySummary: parseJson(page.summary_json, null), correctedSummary: parseJson(page.corrected_summary_json),
    summaryConfirmed: Boolean(page.summary_confirmed), summaryStatus: page.summary_status,
    pageTotalOverride: page.page_total_override,
    summaryResult: parseJson(page.summary_result_json),
    entries: listEntries(db, documentId, pageNumber),
  } : null;
}

function setPageRotation(db, documentId, pageNumber, rotation) {
  db.prepare("INSERT INTO pages(document_id,page_number,rotation) VALUES(?,?,?) ON CONFLICT(document_id,page_number) DO UPDATE SET rotation=excluded.rotation")
    .run(documentId, pageNumber, rotation);
}
function updatePageSummary(db, documentId, pageNumber, { corrected, confirmed, status, result }) {
  db.prepare("UPDATE pages SET corrected_summary_json=?,summary_confirmed=?,summary_status=?,summary_result_json=? WHERE document_id=? AND page_number=?")
    .run(corrected == null ? null : JSON.stringify(corrected), confirmed ? 1 : 0, status || "NEEDS REVIEW", result ? JSON.stringify(result) : null, documentId, pageNumber);
}
function updatePageTotalOverride(db, documentId, pageNumber, override) {
  db.prepare("UPDATE pages SET page_total_override=? WHERE document_id=? AND page_number=?")
    .run(override || null, documentId, pageNumber);
}

function updateEntry(db, id, { corrected, confirmed, status, result }) {
  db.prepare("UPDATE entries SET corrected_json=?,confirmed=?,status=?,result_json=?,updated_at=? WHERE id=?")
    .run(corrected == null ? null : JSON.stringify(corrected), confirmed ? 1 : 0, status || "NEEDS REVIEW", result ? JSON.stringify(result) : null, now(), id);
}
function setDocumentStatus(db, id, status, error = null) {
  db.prepare("UPDATE documents SET status=?,last_error=? WHERE id=?").run(status, error, id);
}

function getFormulaSettings(db) {
  return {
    soldFormulaEnabled: getMeta(db, "sold_formula_enabled", "true") === "true",
    amountFormulaEnabled: getMeta(db, "amount_formula_enabled", "true") === "true",
    stockValueEnabled: getMeta(db, "stock_value_enabled", "true") === "true",
    cashSummaryFormulaEnabled: getMeta(db, "cash_summary_formula_enabled", "true") === "true",
  };
}
function saveFormulaSettings(db, settings) {
  const keys = { soldFormulaEnabled: "sold_formula_enabled", amountFormulaEnabled: "amount_formula_enabled", stockValueEnabled: "stock_value_enabled", cashSummaryFormulaEnabled: "cash_summary_formula_enabled" };
  for (const [field, key] of Object.entries(keys)) if (settings[field] !== undefined) setMeta(db, key, settings[field] ? "true" : "false");
}

function saveReport(db, { documentId, reportDate, sourceFilename, rateVersionId, rates, report }) {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO reports(id,document_id,report_date,source_filename,rate_version_id,rates_snapshot_json,report_json,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, documentId, reportDate, sourceFilename, rateVersionId, JSON.stringify(rates), JSON.stringify(report), now());
  return id;
}
function listReports(db) {
  return db.prepare("SELECT id,document_id,report_date,source_filename,rate_version_id,created_at,report_json FROM reports ORDER BY created_at DESC")
    .all().map(row => ({
      id: row.id, documentId: row.document_id, reportDate: row.report_date, sourceFilename: row.source_filename,
      rateVersionId: row.rate_version_id, createdAt: row.created_at, report: parseJson(row.report_json, {}),
    }));
}
function getReport(db, id) {
  const row = db.prepare("SELECT * FROM reports WHERE id=?").get(id);
  return row ? { ...row, report: parseJson(row.report_json, {}), rates: parseJson(row.rates_snapshot_json, []) } : null;
}

module.exports = {
  openDatabase, getMeta, setMeta, addRateVersion, listRates, seedRateWorkbook, seedDocument,
  listDocuments, getDocument, deleteDocument, updateDocumentRateVersion, upsertPageExtraction, ensureManualPage, addManualEntry, getPage, setPageRotation, updatePageSummary, updatePageTotalOverride, listEntries, updateEntry,
  setDocumentStatus, getFormulaSettings, saveFormulaSettings, saveReport, listReports, getReport, now, parseJson,
};

