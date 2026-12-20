import os
import re
import sys
import tempfile
import logging
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image
import pytesseract
import pypdfium2 as pdfium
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

def estimate_skew(gray: np.ndarray, max_angle: float = 20.0) -> float:
    """Angle in degrees that makes the text lines horizontal (0 if unsure).

    Phone photos of bills are often a few degrees off, and Tesseract loses most
    words past about 10 degrees. We try angles and keep the one where the rows of
    text pixels are sharpest (largest variance of the row sums).
    """
    scale = 800 / max(gray.shape)
    small = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else gray
    ink = cv2.adaptiveThreshold(small, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 15)
    if cv2.countNonZero(ink) < 50:
        return 0.0
    h, w = ink.shape
    center = (w / 2, h / 2)

    def score(angle: float) -> float:
        m = cv2.getRotationMatrix2D(center, angle, 1.0)
        rotated = cv2.warpAffine(ink, m, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
        return float(np.var(rotated.sum(axis=1, dtype=np.float64)))

    coarse = max(np.arange(-max_angle, max_angle + 0.5, 1.0), key=score)
    best = max(np.arange(coarse - 1.0, coarse + 1.01, 0.1), key=score)
    return float(round(best, 1))


def deskew(gray: np.ndarray) -> np.ndarray:
    angle = estimate_skew(gray)
    if abs(angle) < 0.3:
        return gray
    h, w = gray.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    # Fill the new corners with the paper colour so they do not look like ink.
    return cv2.warpAffine(gray, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def preprocess_image(img: np.ndarray) -> np.ndarray:
    """Grayscale, straighten, denoise and binarize a BGR or grayscale image for OCR."""
    gray = img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray = deskew(gray)
    blur = cv2.medianBlur(gray, 3)
    return cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]

def ocr_image(img: np.ndarray) -> Tuple[str, Optional[float]]:
    """Run Tesseract once and return (text, confidence from 0 to 1).

    Confidence is the mean of Tesseract's per-word confidences. It is None
    when Tesseract found no words.
    """
    data = pytesseract.image_to_data(Image.fromarray(preprocess_image(img)), output_type=pytesseract.Output.DICT)
    lines: Dict[Tuple[int, int, int], List[str]] = {}
    confs: List[float] = []
    for i, word in enumerate(data["text"]):
        word = (word or "").strip()
        conf = float(data["conf"][i])
        if not word or conf < 0:
            continue
        confs.append(conf)
        key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
        lines.setdefault(key, []).append(word)
    text = "\n".join(" ".join(words) for _, words in sorted(lines.items()))
    confidence = round(sum(confs) / len(confs) / 100, 2) if confs else None
    return text, confidence


def render_pdf_pages(file_path: str, max_pages: int) -> List[np.ndarray]:
    """Render the first pages of a PDF to grayscale images (for scanned PDFs)."""
    pdf = pdfium.PdfDocument(file_path)
    try:
        images = []
        for index in range(min(len(pdf), max_pages)):
            bitmap = pdf[index].render(scale=300 / 72, grayscale=True)
            images.append(np.array(bitmap.to_pil().convert("L")))
        return images
    finally:
        pdf.close()

# ── Regex Extractor ───────────────────────────────────────────────

def extract_fields(text: str, default_amount: Optional[float] = None) -> Dict[str, Any]:
    """Parse text using regex filters to extract merchant, date, and amount."""
    # date stays None when the document has none. Do not guess one.
    fields: Dict[str, Any] = {
        "merchant": "Unknown Merchant",
        "date": None,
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
        r'\b\d{2} ?[-/] ?\d{2} ?[-/] ?\d{4}\b',  # DD/MM/YYYY or MM/DD/YYYY
        r'\b\d{4} ?[-/] ?\d{2} ?[-/] ?\d{2}\b',  # YYYY-MM-DD
        r'\b\d{2} [A-Za-z]{3,9} \d{4}\b',  # DD MMM YYYY
    ]
    for pattern in date_patterns:
        match = re.search(pattern, text)
        if match:
            # OCR often puts a space next to a separator: "2026-11 -03".
            fields["date"] = match.group(0).replace(" ", "")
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
# Scanned PDFs are OCR'd page by page; a bill rarely needs more than this.
MAX_OCR_PAGES = int(os.getenv("OCR_MAX_PDF_PAGES", "5"))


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
    # How the text was read: "text" (plain text or a PDF text layer, exact) or "ocr".
    method = "text"
    confidence: Optional[float] = 1.0

    if ext == ".pdf":
        try:
            reader = PdfReader(file_path)
            pages_count = len(reader.pages)
        except Exception as pdf_err:  # noqa: BLE001
            raise ValueError("The PDF could not be opened. Is the file damaged?") from pdf_err
        raw_text = "\n".join(t for t in (page.extract_text() for page in reader.pages) if t)
        if not raw_text.strip():
            # Scanned PDF: no text layer, so render the pages and OCR them.
            method = "ocr"
            texts, confs = [], []
            for page_img in render_pdf_pages(file_path, MAX_OCR_PAGES):
                text, conf = ocr_image(page_img)
                texts.append(text)
                if conf is not None:
                    confs.append(conf)
            raw_text = "\n".join(t for t in texts if t)
            confidence = round(sum(confs) / len(confs), 2) if confs else None
            logger.info(f"Scanned PDF: OCR read {len(raw_text)} characters from {len(texts)} page(s).")
    elif ext in (".png", ".jpg", ".jpeg"):
        method = "ocr"
        img = cv2.imread(file_path)
        if img is None:
            raise ValueError("The image could not be opened. Is the file a valid PNG or JPG?")
        try:
            raw_text, confidence = ocr_image(img)
            logger.info(f"Tesseract read {len(raw_text)} characters (confidence {confidence}).")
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
            "method": method,
            "pages": pages_count,
            "fields": extract_fields("", default_amount),
            "amountFound": False,
            "error": "No readable text found in the document.",
        }

    return {
        "success": True,
        "rawText": raw_text,
        # 1.0 for exact text; for OCR, the mean Tesseract word confidence.
        "confidence": confidence if confidence is not None else 0.0,
        "method": method,
        "pages": pages_count,
        "fields": extract_fields(raw_text, default_amount),
        # False means fields.amount is only the default the caller passed in.
        "amountFound": find_amount(raw_text) is not None,
    }

# ── HTTP API ──────────────────────────────────────────────────────

app = FastAPI(title="SmartSave OCR Service", version="1.2.0")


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
