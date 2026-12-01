# Hanuman Wines Daily Accounts

A local website for reading scanned wine shop registers, checking brand calculations, managing government rates, and creating page-by-page reports.

## What the reference files show

The workspace contains the original `Book1.xlsx` workbook, 13 eight-page daily register PDFs, and one two-page government supplier invoice. The register pages include different product categories, handwritten page totals, a beer-only GB column, and a payment/expense summary on page 8. Some PDFs are scanned in reverse page order. The website reads each page independently and asks the vision service to identify its category and layout.

Supplier invoice or other non-register pages remain available for review, but daily-register formulas are not applied to them.

The starting rates are imported from the workbook’s `PRODUCT`, `SIZE`, `MRP`, and `QUANTITY` columns. The workbook quantity is saved for reference; calculations use the rate. The supplied workbook remains untouched.

## Calculation checks

- Compare the handwritten `Sold` quantity with `OB + RB − CB`.
- Compare the written amount with `Sold × approved rate`.
- Calculate closing stock value as `CB × approved rate`.
- Compare each page’s handwritten total with its confirmed brand amounts.
- Process each brand independently, so one mismatch does not stop the other brands.
- Keep uncertain or unconfirmed rows out of verified totals.

The page 8 cash summary is transcribed separately. Its total check is initially off until the owner confirms the cash-total rule in Settings. It remains marked for review meanwhile.

## Run the website

Requirements:

- Node.js 22.13 or later (Node 24 is recommended).
- Windows PowerShell.
- Poppler tools `pdfinfo` and `pdftoppm` available on `PATH`.
- Microsoft Edge installed for direct PDF report export.

From this folder, run:

```powershell
npm start
```

Open `http://127.0.0.1:4173`.

On Windows, you can also double-click `Start Preview.cmd`. It starts the local server on port 4187, waits for its health check, and opens the browser. Keep the server window open while using the website.

The first launch in this workspace creates a private local database, indexes the reference PDFs, and imports the 264 rates from the actual workbook. The original Excel and PDF files are not renamed, changed, or deleted. Those source files are excluded from GitHub, so a new Render deployment starts with an empty database; upload the rates workbook and daily PDFs in the website after deployment.

The local server stays on this computer and does not require sign-in by default. To try the sign-in page locally, set `APP_USERNAME` and `APP_PASSWORD` in `.env`; use a password with at least 12 characters.

## Set up handwriting recognition

The PDFs are scanned handwriting, so automatic reading uses Google Gemini's vision API. A Gemini free-tier key can be created in [Google AI Studio](https://aistudio.google.com/apikey). Keep the key private; it is used only by the server:

1. Copy `.env.example` to `.env`.
2. Put your Gemini key after `GEMINI_API_KEY=`.
3. Save the file and restart the website.
4. Open **Verify Extracted Data** and choose **Read all pages** for a PDF.

The server renders each PDF page to an image before sending it to Google for transcription. Google says content sent through its free tier may be used to improve its products. The free tier has request limits; when a quota limit is reached, the website stops sending the remaining pages and shows the reason. Do not enable paid billing if the API must remain free. API results include a confidence estimate, but it is not a guarantee. Every row starts at **NEEDS REVIEW** and must be checked against the original page before it enters verified totals. The key is never sent to the browser. Set `GEMINI_VISION_MODEL` in `.env` to select another supported image-capable Gemini model.

After a page is read, the results show preliminary matches and possible errors without requiring manual data entry. Preliminary handwriting readings are not counted as verified totals until confirmed. Manual entry is available as an advanced fallback. On page 8, the cash-total formula remains off until enabled in Settings. All arithmetic and rate comparisons run locally in the website; they do not use AI tokens.

Google API references: [Gemini pricing and free tier](https://ai.google.dev/gemini-api/docs/pricing) and [structured outputs](https://ai.google.dev/gemini-api/docs/structured-output).

## Reports and rate history

- Excel downloads include a bilingual English/Telugu summary and one worksheet for each page in the source PDF.
- PDF downloads include the bilingual summary followed by the page-by-page results.
- Reports save a snapshot of the rate version used. Later rate edits do not change saved reports.
- Individual rate changes and replacement workbooks create new rate versions.
- Replacement workbooks are checked for missing names, sizes, invalid rates, and duplicate brand/size pairs before approval.
- New uploads are copied to `data/files`. Existing reference PDFs continue to point to their original files.

## Deploy to Render

This repository includes `Dockerfile` and `render.yaml`. The container installs Poppler for PDF pages, PowerShell for Excel import/export, ImageMagick for page rotation, Chromium for PDF reports, and Telugu fonts.

The Render Blueprint uses a paid `0.5c-512mb` web service and a 1 GB persistent disk mounted at `/var/data`. Render's free web services do not support persistent disks, and their local files can be lost on restart or deploy. Do not change this service to Render Free while it still stores the database and uploaded PDFs on its local disk.

The service is reachable on the public internet and now requires a manager sign-in before any register, rate, or report data can be viewed. The default username is `manager`. Set a private password with at least 12 characters in Render's **Environment** settings as `APP_PASSWORD`; never put it in this repository or send it in chat. You can optionally set `APP_USERNAME` there to change the username. The hosted server will not start without `APP_PASSWORD`.

When setting up the hosted service, configure these values in Render:

- `APP_PASSWORD`: your private sign-in password, at least 12 characters.
- `GEMINI_API_KEY`: your private Gemini API key.
- `GEMINI_VISION_MODEL`: `gemini-3.1-flash-lite` (the default in `render.yaml`).

Set passwords and API keys in Render's Environment settings only. Do not add credentials, PDFs, or Excel workbooks to GitHub. The app's Render configuration binds to `0.0.0.0`, uses `/var/data` for the database and uploaded files, and keeps the health check available at `/api/health`.

For an existing Render service, add `APP_PASSWORD` manually in **Environment** before deploying. Render does not automatically add a new `sync: false` secret to an already-created Blueprint service.

To deploy, connect the GitHub repository in Render and create a Blueprint from `render.yaml`. After the service is live, upload the government rate workbook from **Manage Government Rates**, then upload the daily PDFs. The reference files are deliberately not copied into the GitHub repository.

## Local data

The SQLite database, newly uploaded PDFs, rendered page images, and exported report files are stored in `data/`. `.env` and `data/` are excluded from Git.

The local server listens on `127.0.0.1` by default. The Render Blueprint uses a persistent data disk for hosted use.

