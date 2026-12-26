# SmartSave OCR service

Reads the bill a user uploads for a strict savings withdrawal and pulls out the
merchant, date and total. FastAPI, OpenCV and Tesseract.

## What it reads

| File | How |
| --- | --- |
| `.txt` | Read as plain text. `method: "text"`, confidence 1.0. |
| `.pdf` with a text layer | Text taken from the PDF. `method: "text"`, confidence 1.0. |
| `.pdf` without a text layer (scanned) | Pages rendered with pypdfium2 at 300 dpi and OCR'd with Tesseract. First 5 pages only (`OCR_MAX_PDF_PAGES`). |
| `.png`, `.jpg`, `.jpeg` | Grayscale, median blur, Otsu threshold, then Tesseract. |

For OCR, `confidence` is the mean of Tesseract's per-word confidences (0 to 1).
It is reported to the API and the AI service; it does not decide anything on its own.

Nothing is made up. If no text is found, `success` is `false`. If no total is
printed, `amountFound` is `false` and `fields.amount` is only the `default_amount`
the caller sent. The API rejects the withdrawal in both cases.

## Run

Needs Tesseract on the machine (`apt install tesseract-ocr`, or the Windows
installer; set `TESSERACT_CMD` if it is not on PATH).

```bash
pip install -r requirements.txt
python app.py        # HTTP on port 5001 (PORT to change)
python app.py mcp    # optional MCP stdio interface (takes a local file path)
```

## API

`POST /ocr` (multipart): `file` (required, max 10 MB), `default_amount` (optional).

```json
{
  "success": true,
  "rawText": "CITY CARE PHARMACY\n...\nTotal Due: 20.20",
  "confidence": 0.93,
  "method": "ocr",
  "pages": 1,
  "fields": { "merchant": "CITY CARE PHARMACY", "date": "2026-11-03", "amount": "20.20" },
  "amountFound": true
}
```

Errors: 400 for an unsupported, damaged or unreadable file, 413 for a file over 10 MB.

`GET /health` returns `{"status": "UP", "tesseract": "<version>"}`, or 503 if Tesseract is missing.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q tests
```

The tests read every file in `demo/`, including `pharmacy_receipt.png` and the
scanned `concert_ticket_scan.pdf`. Those two are made by `scripts/make-demo-receipts.py`.
