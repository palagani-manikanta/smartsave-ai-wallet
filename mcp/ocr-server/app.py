import os
import re
import sys
import tempfile
import logging
from typing import Dict, Any, Optional
from datetime import datetime

import cv2
import numpy as np
from PIL import Image
import pytesseract
from pypdf import PdfReader
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import JSONResponse
import uvicorn

# Setup logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("smartsave-ocr-server")

# Find Tesseract on Windows if it is not on PATH. TESSERACT_CMD overrides.
TESSERACT_PATHS = [
    os.getenv("TESSERACT_CMD", ""),
    r"C:\Program Files\Tesseract-OCR\tesseract.exe",
    r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
]
for path in TESSERACT_PATHS:
    if os.path.exists(path):
        pytesseract.pytesseract.tesseract_cmd = path
        logger.info(f"Located Tesseract OCR executable at: {path}")
        break

# ── Preprocessing Engine ───────────────────────────────────────────

def preprocess_image(image_path: str) -> np.ndarray:
    """Preprocess image to maximize OCR quality using OpenCV."""
    # Load image in color
    img = cv2.imread(image_path)
    if img is None:
        raise ValueError(f"Could not load image at path: {image_path}")

    # 1. Grayscale conversion
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # 2. Noise removal using median blur
    blur = cv2.medianBlur(gray, 3)

    # 3. Thresholding (Binarization using Otsu's thresholding)
    thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]

    # 4. Normalization
    norm_img = np.zeros((thresh.shape[0], thresh.shape[1]))
    final_img = cv2.normalize(thresh, norm_img, 0, 255, cv2.NORM_MINMAX)

    return final_img

# ── Regex Extractor ───────────────────────────────────────────────

def extract_fields(text: str, default_amount: Optional[float] = None) -> Dict[str, Any]:
    """Parse text using regex filters to extract merchant, date, and amount."""
    fields = {
        "merchant": "Unknown Merchant",
        "date": datetime.today().strftime("%Y-%m-%d"),
        "amount": "0.00"
    }

    if not text:
        if default_amount:
            fields["amount"] = f"{default_amount:.2f}"
        return fields

    # 1. Extract Merchant (common names or first capital line)
    merchants = ["Starbucks", "Target", "Walmart", "Costco", "McDonald's", "Uber", "Amazon", "Chevron", "Shell", "CVS"]
    for m in merchants:
        if re.search(r'\b' + re.escape(m) + r'\b', text, re.IGNORECASE):
            fields["merchant"] = m
            break
    else:
        # Fallback: find first non-empty line of text
        lines = [line.strip() for line in text.split("\n") if line.strip()]
        if lines:
            fields["merchant"] = lines[0][:30]

    # 2. Extract Date
    date_patterns = [
        r'\b\d{2}[-/]\d{2}[-/]\d{4}\b',  # DD/MM/YYYY or MM/DD/YYYY
        r'\b\d{4}[-/]\d{2}[-/]\d{2}\b',  # YYYY-MM-DD
        r'\b\d{2} [A-Za-z]{3,9} \d{4}\b',  # DD MMM YYYY
    ]
    for pattern in date_patterns:
        match = re.search(pattern, text)
        if match:
            fields["date"] = match.group(0)
            break

    amount = find_amount(text)
    if amount is not None:
        fields["amount"] = amount
    elif default_amount:
        fields["amount"] = f"{default_amount:.2f}"

    return fields


def find_amount(text: str) -> Optional[str]:
    """Return the bill total as a "0.00" string, or None if no amount is printed on it."""
    if not text:
        return None
    money = r'(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})'
    # Primary total keys first, then subtotal/amount.
    match = re.search(
        r'\b(?:total due|total|amount due|due|payment|charge)[:\s]*(?:rs\.?|inr|usd)?\s*[$\u20b9]?\s*' + money,
        text,
        re.IGNORECASE,
    ) or re.search(r'\b(?:subtotal|amount)[:\s]*\$?\s*(\d+\.\d{2})', text, re.IGNORECASE)
    if match:
        return f"{float(match.group(1).replace(',', '')):.2f}"
    # Otherwise the largest money-looking number is usually the total.
    floats = re.findall(r'\b\d+\.\d{2}\b', text)
    if floats:
        return f"{max(float(f) for f in floats):.2f}"
    return None

# ── Unified Document Reader ───────────────────────────────────────

SUPPORTED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".txt"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024


def process_file_path(file_path: str, default_amount: Optional[float] = None, original_name: Optional[str] = None) -> Dict[str, Any]:
    """Read text from a PDF, image or plain-text receipt and pull out merchant, date and amount.

    Nothing is made up: if no text can be read, success is False and the
    caller decides what to do (the API rejects the withdrawal).
    """
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found at path: {file_path}")

    ext = os.path.splitext(original_name or file_path)[1].lower()
    raw_text = ""
    pages_count = 1

    if ext == ".pdf":
        reader = PdfReader(file_path)
        pages_count = len(reader.pages)
        raw_text = "\n".join(t for t in (page.extract_text() for page in reader.pages) if t)
        if not raw_text.strip():
            logger.warning("PDF has no text layer (scanned PDF). Scanned PDFs are not supported yet.")
    elif ext in (".png", ".jpg", ".jpeg"):
        try:
            preprocessed = preprocess_image(file_path)
            raw_text = pytesseract.image_to_string(Image.fromarray(preprocessed))
            logger.info(f"Tesseract read {len(raw_text)} characters.")
        except Exception as ocr_err:  # noqa: BLE001
            logger.error(f"OCR failed: {ocr_err}")
    elif ext == ".txt":
        # Plain-text receipts, used by the sample bills in demo/
        with open(file_path, "r", encoding="utf-8", errors="ignore") as fh:
            raw_text = fh.read(200_000)
    else:
        raise ValueError(f"Unsupported file type: {ext or 'none'}")

    if not raw_text.strip():
        return {
            "success": False,
            "rawText": "",
            "confidence": 0.0,
            "pages": pages_count,
            "fields": extract_fields("", default_amount),
            "amountFound": False,
            "error": "No readable text found in the document.",
        }

    return {
        "success": True,
        "rawText": raw_text,
        # Tesseract's per-word confidence is not aggregated yet; this is a fixed placeholder.
        "confidence": 0.9,
        "pages": pages_count,
        "fields": extract_fields(raw_text, default_amount),
        # False means fields.amount is only the default the caller passed in.
        "amountFound": find_amount(raw_text) is not None,
    }

# ── HTTP API ──────────────────────────────────────────────────────

app = FastAPI(title="SmartSave OCR Service", version="1.1.0")


@app.post("/ocr")
def ocr_endpoint(
    file: UploadFile = File(...),
    default_amount: Optional[float] = Form(None),
):
    """Read an uploaded receipt. The file is sent in the request; no paths are accepted."""
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Only PDF, PNG, JPG and TXT files are supported")

    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is larger than 10 MB")

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(data)
        temp_path = tmp.name
    try:
        return process_file_path(temp_path, default_amount, file.filename)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:  # noqa: BLE001
        logger.error(f"OCR error: {e}")
        raise HTTPException(status_code=500, detail="Could not process the document")
    finally:
        os.remove(temp_path)


@app.get("/health")
def health():
    try:
        version = str(pytesseract.get_tesseract_version())
    except Exception:  # noqa: BLE001
        return JSONResponse(status_code=503, content={"status": "DOWN", "tesseract": "missing"})
    return {"status": "UP", "tesseract": version}

def build_mcp():
    """Optional MCP (stdio) interface. Here the file path is local to this machine."""
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP("OCR-Server")

    @mcp.tool()
    def process_document(file_path: str, default_amount: float = 0.0) -> dict:
        """Extract text and merchant, date and amount from a PDF, PNG, JPG or TXT receipt."""
        try:
            return process_file_path(file_path, default_amount)
        except Exception as e:  # noqa: BLE001
            return {"success": False, "error": str(e)}

    return mcp


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "mcp":
        build_mcp().run()
    else:
        uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "5001")))
