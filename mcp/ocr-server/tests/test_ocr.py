import io
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.dirname(HERE))
DEMO_DIR = os.path.join(HERE, "..", "..", "..", "demo")

from fastapi.testclient import TestClient  # noqa: E402

from app import app, extract_fields, process_file_path  # noqa: E402

client = TestClient(app)


class TestExtractFields(unittest.TestCase):
    def test_basic(self):
        fields = extract_fields("STARBUCKS COFFEE\nDate: 12/25/2026\nSubtotal: $4.50\nTOTAL DUE: 5.25")
        self.assertEqual(fields["merchant"], "Starbucks")
        self.assertEqual(fields["date"], "12/25/2026")
        self.assertEqual(fields["amount"], "5.25")

    def test_fallback_to_default_amount(self):
        fields = extract_fields("Random shop line\nSome other details\nNo matching float", default_amount=99.99)
        self.assertEqual(fields["merchant"], "Random shop line")
        self.assertEqual(fields["amount"], "99.99")

    def test_no_date_on_document_gives_none(self):
        # Before, a missing date became today's date, which looked like it was read from the bill.
        self.assertIsNone(extract_fields("Corner shop\nTotal 4.00")["date"])

    def test_date_with_ocr_space_is_joined(self):
        self.assertEqual(extract_fields("Date: 2026-11 -03\nTotal 4.00")["date"], "2026-11-03")

    def test_thousands_separator(self):
        fields = extract_fields("School receipt\nDate of Payment: 10-06-2022\nTotal $92,000")
        self.assertEqual(fields["amount"], "92000.00")


class TestDemoReceipts(unittest.TestCase):
    def test_every_demo_file_is_read(self):
        expected = {
            "hospital_bill.png.txt": "750.00",
            "electricity_bill.png.txt": "145.20",
            "rent_receipt.png.txt": "1200.00",
            "shopping_receipt.png.txt": "599.99",
            "gaming_invoice.png.txt": "59.99",
        }
        for name, amount in expected.items():
            result = process_file_path(os.path.join(DEMO_DIR, name))
            self.assertTrue(result["success"], name)
            self.assertEqual(result["fields"]["amount"], amount, name)


class TestHttpApi(unittest.TestCase):
    def test_upload_text_receipt(self):
        res = client.post("/ocr", files={"file": ("bill.txt", b"CITY HOSPITAL\nTotal Due: 120.50\n", "text/plain")})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["fields"]["amount"], "120.50")
        self.assertTrue(body["amountFound"])

    def test_default_amount_is_flagged_as_not_found(self):
        res = client.post(
            "/ocr",
            files={"file": ("note.txt", b"CITY HOSPITAL\nThank you for your visit\n", "text/plain")},
            data={"default_amount": "300"},
        )
        body = res.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["fields"]["amount"], "300.00")
        self.assertFalse(body["amountFound"])

    def test_empty_file_is_not_success(self):
        res = client.post("/ocr", files={"file": ("empty.txt", b"   ", "text/plain")})
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.json()["success"])

    def test_unsupported_type(self):
        res = client.post("/ocr", files={"file": ("evil.exe", b"MZ", "application/octet-stream")})
        self.assertEqual(res.status_code, 400)

    def test_no_file_paths_accepted(self):
        res = client.post("/ocr", data={"file_path": "/etc/passwd"})
        self.assertEqual(res.status_code, 422)

    def test_real_image_ocr(self):
        try:
            from PIL import Image, ImageDraw, ImageFont
            import pytesseract
            pytesseract.get_tesseract_version()
        except Exception:  # noqa: BLE001
            self.skipTest("Tesseract not installed")
        img = Image.new("RGB", (900, 300), "white")
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("DejaVuSans.ttf", 40)
        except OSError:
            font = ImageFont.load_default(size=40)
        draw.text((30, 40), "CITY HOSPITAL INVOICE", fill="black", font=font)
        draw.text((30, 150), "Total Due: 320.00", fill="black", font=font)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        res = client.post("/ocr", files={"file": ("scan.png", buf.getvalue(), "image/png")})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["success"])
        self.assertIn("HOSPITAL", body["rawText"].upper())
        self.assertEqual(body["fields"]["amount"], "320.00")
        self.assertEqual(body["method"], "ocr")
        # Real Tesseract confidence, not a fixed number.
        self.assertGreater(body["confidence"], 0.5)
        self.assertLessEqual(body["confidence"], 1.0)

    def test_text_receipt_is_exact(self):
        body = client.post("/ocr", files={"file": ("bill.txt", b"Total Due: 10.00", "text/plain")}).json()
        self.assertEqual(body["method"], "text")
        self.assertEqual(body["confidence"], 1.0)

    def test_broken_image_is_rejected(self):
        res = client.post("/ocr", files={"file": ("photo.png", b"not really a png", "image/png")})
        self.assertEqual(res.status_code, 400)

    def test_broken_pdf_is_rejected_cleanly(self):
        res = client.post("/ocr", files={"file": ("bill.pdf", b"%PDF-1.4 garbage", "application/pdf")})
        self.assertEqual(res.status_code, 400)
        self.assertNotIn("Traceback", res.text)


class TestDemoImageReceipts(unittest.TestCase):
    """The PNG and scanned PDF in demo/ go through Tesseract, not the text reader."""

    def setUp(self):
        try:
            import pytesseract
            pytesseract.get_tesseract_version()
        except Exception:  # noqa: BLE001
            self.skipTest("Tesseract not installed")

    def test_png_receipt(self):
        result = process_file_path(os.path.join(DEMO_DIR, "pharmacy_receipt.png"))
        self.assertTrue(result["success"])
        self.assertEqual(result["method"], "ocr")
        self.assertEqual(result["fields"]["amount"], "20.20")
        self.assertTrue(result["amountFound"])
        self.assertIn("PHARMACY", result["rawText"].upper())

    def _photo(self, angle):
        """The demo PNG on a darker background, turned like a hand-held phone photo."""
        import cv2
        import numpy as np

        img = cv2.imread(os.path.join(DEMO_DIR, "pharmacy_receipt.png"), cv2.IMREAD_GRAYSCALE)
        h, w = img.shape
        canvas = np.full((h + 240, w + 240), 120, np.uint8)
        canvas[120:120 + h, 120:120 + w] = img
        m = cv2.getRotationMatrix2D((canvas.shape[1] / 2, canvas.shape[0] / 2), angle, 1.0)
        return cv2.warpAffine(canvas, m, (canvas.shape[1], canvas.shape[0]), borderValue=120)

    def test_skew_is_measured(self):
        from app import estimate_skew

        for angle in (-12, -4, 0, 7):
            self.assertAlmostEqual(estimate_skew(self._photo(angle)), -angle, delta=0.5)

    def test_tilted_photo_is_straightened_before_ocr(self):
        import cv2

        # Without deskewing, Tesseract read no words at all from this image.
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "tilted.jpg")
            cv2.imwrite(path, self._photo(12))
            result = process_file_path(path)
        self.assertTrue(result["success"], result.get("error"))
        self.assertEqual(result["fields"]["amount"], "20.20")
        self.assertIn("PHARMACY", result["rawText"].upper())

    def test_scanned_pdf_without_text_layer(self):
        result = process_file_path(os.path.join(DEMO_DIR, "concert_ticket_scan.pdf"))
        self.assertTrue(result["success"], result.get("error"))
        self.assertEqual(result["method"], "ocr")
        self.assertEqual(result["pages"], 1)
        self.assertEqual(result["fields"]["amount"], "194.50")
        self.assertIn("TICKET", result["rawText"].upper())
        self.assertGreater(result["confidence"], 0.5)


if __name__ == "__main__":
    unittest.main()
