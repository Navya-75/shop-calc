const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);

function powershell() {
  return process.env.POWERSHELL_PATH || (process.platform === "win32" ? "powershell.exe" : "pwsh");
}

async function invoke(args, options = {}) {
  const { stdout } = await run(powershell(), ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args], {
    windowsHide: true, maxBuffer: 20_000_000, timeout: 120_000, ...options,
  });
  return stdout;
}

async function importWorkbook(filename, scriptPath) {
  const output = await invoke(["-File", scriptPath, "-Mode", "Import", "-Path", filename]);
  const firstJson = output.trim().split(/\r?\n/).filter(line => line.trim()).at(-1);
  if (!firstJson) throw new Error("The workbook did not return any data.");
  return JSON.parse(firstJson);
}

async function exportWorkbook(data, filename, scriptPath, tempRoot) {
  const input = path.join(tempRoot, "xlsx-export-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".json");
  await fs.writeFile(input, JSON.stringify(data), "utf8");
  try {
    await invoke(["-File", scriptPath, "-Mode", "Export", "-Path", filename, "-InputPath", input]);
  } finally {
    await fs.rm(input, { force: true });
  }
}

module.exports = { importWorkbook, exportWorkbook };

