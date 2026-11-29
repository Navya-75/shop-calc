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

## Set up handwriting recognition

The PDFs are scanned handwriting, so automatic reading uses a vision-capable API. The API key is used only by the local backend:

1. Copy `.env.example` to `.env`.
2. Put your key after `OPENAI_API_KEY=`.
3. Save the file and restart the website.
4. Open **Verify Extracted Data** and choose **Read all pages** for a PDF.

The server renders each PDF page to a 2,400-pixel grayscale image before sending it for transcription. API results include a confidence estimate, but it is not a guarantee. Every row starts at **NEEDS REVIEW** and must be checked against the original page before it enters verified totals. The key is never sent to the browser. Set `OPENAI_VISION_MODEL` in `.env` if you want to use another image-capable model supported by the Responses API.

The handwriting API is optional. To avoid API charges, open **Verify Extracted Data**, read each scan, and enter product rows manually. The sales, stock, and error checks run locally. On page 8, payment labels and values can also be entered manually; the cash-total formula remains off until enabled in Settings.

OpenAI API references: [image input](https://developers.openai.com/api/docs/guides/images-vision) and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

## Reports and rate history

- Excel downloads include a bilingual English/Telugu summary and one worksheet for each page in the source PDF.
- PDF downloads include the bilingual summary followed by the page-by-page results.
- Reports save a snapshot of the rate version used. Later rate edits do not change saved reports.
- Individual rate changes and replacement workbooks create new rate versions.
- Replacement workbooks are checked for missing names, sizes, invalid rates, and duplicate brand/size pairs before approval.
- New uploads are copied to `data/files`. Existing reference PDFs continue to point to their original files.

## Deploy to Render

This repository includes `Dockerfile` and `render.yaml`. The container installs Poppler for PDF pages, PowerShell for Excel import/export, ImageMagick for page rotation, Chromium for PDF reports, and Telugu fonts.

The Render Blueprint uses a paid `0.5c-512mb` web service and a 1 GB persistent disk mounted at `/var/data`. Render's free web services do not support persistent disks, and their local files can be lost on restart or deploy. Review the plan and disk before creating the service.

The service is reachable on the public internet and does not require a sign-in. Anyone with the service URL can view and change records, upload files, change rates, and download reports. When Render prompts for the optional handwriting-recognition secret, set:

- `OPENAI_API_KEY`: your private handwriting-recognition API key.

Set the API key in Render's Environment settings only. Do not add API keys, PDFs, or Excel workbooks to GitHub. The app's Render configuration binds to `0.0.0.0`, uses `/var/data` for the database and uploaded files, and keeps the health check available at `/api/health`.

To deploy, connect the GitHub repository in Render and create a Blueprint from `render.yaml`. After the service is live, upload the government rate workbook from **Manage Government Rates**, then upload the daily PDFs. The reference files are deliberately not copied into the GitHub repository.

## Local data

The SQLite database, newly uploaded PDFs, rendered page images, and exported report files are stored in `data/`. `.env` and `data/` are excluded from Git.

The local server listens on `127.0.0.1` by default. The Render Blueprint uses a persistent data disk for hosted use.

