const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);

function command(name, envName) {
  return process.env[envName] || name;
}

async function pageCount(filename) {
  const { stdout } = await run(command("pdfinfo", "PDFINFO_PATH"), [filename], { windowsHide: true, maxBuffer: 2_000_000 });
  const match = stdout.match(/^\s*Pages:\s+(\d+)/mi);
  if (!match) throw new Error("Could not read the number of pages in this PDF.");
  return Number(match[1]);
}

async function renderPage(filename, documentId, pageNumber, cacheRoot, rotation = 0, rotateScript) {
  const folder = path.join(cacheRoot, documentId);
  await fs.mkdir(folder, { recursive: true });
  const prefix = path.join(folder, "page-" + String(pageNumber).padStart(3, "0"));
  const rawPath = prefix + "-raw.jpg";
  const outputBase = prefix + "-raw";
  try { await fs.access(rawPath); } catch {
    await run(command("pdftoppm", "PDFTOPPM_PATH"), [
      "-f", String(pageNumber), "-l", String(pageNumber), "-jpeg", "-gray", "-scale-to", "2400",
      "-jpegopt", "quality=93", "-singlefile", filename, outputBase,
    ], { windowsHide: true, maxBuffer: 2_000_000, timeout: 90_000 });
    await fs.access(rawPath);
  }
  const degrees = ((Number(rotation) % 360) + 360) % 360;
  if (!degrees) return rawPath;
  const imagePath = prefix + "-r" + degrees + ".jpg";
  try { await fs.access(imagePath); return imagePath; } catch { /* rotate below */ }
  if (process.platform === "win32") {
    const ps = process.env.POWERSHELL_PATH || "powershell.exe";
    await run(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", rotateScript, "-InputPath", rawPath, "-OutputPath", imagePath, "-Rotation", String(degrees)], {
      windowsHide: true, maxBuffer: 2_000_000, timeout: 60_000,
    });
  } else {
    await run(process.env.IMAGEMAGICK_CONVERT_PATH || "convert", [rawPath, "-rotate", String(degrees), imagePath], {
      maxBuffer: 2_000_000, timeout: 60_000,
    });
  }
  return imagePath;
}

module.exports = { pageCount, renderPage };

