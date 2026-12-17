import os
import sys
import unittest

# Append server root path for imports
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import OCRPayload, local_heuristic_classify

class TestAIClassification(unittest.TestCase):
    def test_medical_bill_classification(self):
        payload = OCRPayload(
            rawText="HOSPITAL EMERGENCY SERVICES INVOICE\nTreatments: ER Visit\nTotal: $750.00",
            merchant="HOSPITAL EMERGENCY SERVICES",
            amount="750.00"
        )
        res = local_heuristic_classify(payload)
        self.assertTrue(res["approved"])
        self.assertTrue(res["essential"])
        self.assertEqual(res["category"], "Medical")

    def test_electricity_bill_classification(self):
        payload = OCRPayload(
            rawText="CON EDISON POWER BILL\nElectricity Charges Due: $145.20\nDate: 2026-07-17",
            merchant="CON EDISON",
            amount="145.20"
        )
        res = local_heuristic_classify(payload)
        self.assertTrue(res["approved"])
        self.assertTrue(res["essential"])
        self.assertEqual(res["category"], "Electricity")

    def test_restaurant_bill_classification(self):
        payload = OCRPayload(
            rawText="STARBUCKS COFFEE\n1x Caffe Latte: $4.50\nTOTAL DUE: 5.25",
            merchant="STARBUCKS COFFEE",
            amount="5.25"
        )
        res = local_heuristic_classify(payload)
        self.assertFalse(res["approved"])
        self.assertFalse(res["essential"])
        self.assertEqual(res["category"], "Restaurant")

    def test_gaming_purchase_classification(self):
        payload = OCRPayload(
            rawText="STEAM GAMES INC\nPurchase: Elden Ring\nAmount: $59.99",
            merchant="STEAM GAMES",
            amount="59.99"
        )
        res = local_heuristic_classify(payload)
        self.assertFalse(res["approved"])
        self.assertFalse(res["essential"])
        self.assertEqual(res["category"], "Gaming")

    def test_unknown_document_is_not_approved(self):
        res = local_heuristic_classify(OCRPayload(rawText="ACME LLC\nItem 1\nTotal 12.00", merchant="ACME LLC"))
        self.assertFalse(res["approved"])
        self.assertEqual(res["category"], "Unrecognized")

    def test_bad_amount_does_not_crash(self):
        res = local_heuristic_classify(OCRPayload(rawText="City Hospital", amount="not a number"))
        self.assertTrue(res["approved"])


DEMO_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "demo")


class TestDemoReceipts(unittest.TestCase):
    """The sample bills in demo/ must give the results the README promises."""

    expected = {
        "hospital_bill.png.txt": (True, "Medical"),
        "electricity_bill.png.txt": (True, "Electricity"),
        "rent_receipt.png.txt": (True, "Rent"),
        "shopping_receipt.png.txt": (False, None),
        "gaming_invoice.png.txt": (False, "Gaming"),
    }

    def test_demo_files(self):
        for name, (approved, category) in self.expected.items():
            with open(os.path.join(DEMO_DIR, name), encoding="utf-8") as fh:
                text = fh.read()
            res = local_heuristic_classify(OCRPayload(rawText=text, merchant=text.splitlines()[0]))
            self.assertEqual(res["approved"], approved, f"{name}: {res}")
            if category:
                self.assertEqual(res["category"], category, f"{name}: {res}")


class TestHttpApi(unittest.TestCase):
    def test_verify_endpoint(self):
        from fastapi.testclient import TestClient
        from app import app

        client = TestClient(app)
        res = client.post("/verify", json={"rawText": "CON EDISON\nElectricity\nTotal Due: 145.20", "merchant": "CON EDISON"})
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["approved"])
        self.assertEqual(client.get("/health").json()["status"], "UP")


if __name__ == "__main__":
    unittest.main()
