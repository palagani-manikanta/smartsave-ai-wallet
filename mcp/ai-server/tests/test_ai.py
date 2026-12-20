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


def classify(text):
    return local_heuristic_classify(OCRPayload(rawText=text, merchant=text.split("\n")[0], amount="1.00"))


class TestCommonReceiptWordsDoNotUnlock(unittest.TestCase):
    """Words found on almost any receipt (fee, tax, VISA, policy, ticket) must not make it essential."""

    def test_concert_ticket_with_booking_fee(self):
        r = classify("STARLIGHT ARENA TICKETS\nVIP concert ticket x2 180.00\nBooking fee 14.50\nTotal Due: 194.50")
        self.assertFalse(r["approved"])
        self.assertEqual(r["category"], "Entertainment")

    def test_game_with_sales_tax_and_visa(self):
        r = classify("GAMESTOP\nPS5 game 59.99\nSales tax 4.80\nPaid by VISA\nTotal 64.79")
        self.assertFalse(r["approved"])
        self.assertEqual(r["category"], "Gaming")

    def test_luxury_with_return_policy(self):
        r = classify("GUCCI STORE\nHandbag 900.00\nReturn policy 30 days\nTotal 900.00")
        self.assertFalse(r["approved"])
        self.assertEqual(r["category"], "Luxury")

    def test_flight_is_vacation_like_the_gemini_prompt(self):
        self.assertFalse(classify("SKYJET AIRLINE\nFlight to Goa\nTotal 220.00")["approved"])

    def test_receipt_with_only_generic_words_is_not_approved(self):
        r = classify("SHOP 42\nService fee 2.00\nTax 1.00\nPaid by VISA\nTotal 30.00")
        self.assertFalse(r["approved"])
        self.assertEqual(r["category"], "Unrecognized")


class TestMixedSignals(unittest.TestCase):
    def test_pharmacy_inside_a_supermarket_is_medical(self):
        r = classify("WALMART PHARMACY\nPrescription: Amoxicillin\nTotal 12.40")
        self.assertTrue(r["approved"])
        self.assertEqual(r["category"], "Medical")

    def test_train_ticket_is_transport(self):
        r = classify("NATIONAL RAILWAY\nTrain ticket Chennai to Coimbatore\nTotal 45.00")
        self.assertTrue(r["approved"])
        self.assertEqual(r["category"], "Transportation")

    def test_tie_goes_to_not_essential(self):
        # One essential word and one non-essential word: do not unlock.
        r = classify("RECEIPT\nhospital cafe sandwich\nTotal 8.00")
        self.assertFalse(r["approved"])
        self.assertLess(r["confidence"], 0.95)

    def test_plain_bills_still_pass(self):
        for text in [
            "CITY CARE PHARMACY\nParacetamol 4.80\nPrescription fee 3.00\nTotal Due: 20.20",
            "STATE ELECTRICITY BOARD\nUnits 320 kWh\nTotal 145.20",
            "GREEN VALLEY APARTMENTS\nMonthly rent December\nTotal 1200.00",
            "AMRITA UNIVERSITY\nSemester tuition fee\nTotal 2000.00",
        ]:
            self.assertTrue(classify(text)["approved"], text)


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

    def test_missing_ocr_fields_are_accepted(self):
        # The OCR service sends date: null when the bill has no date.
        from fastapi.testclient import TestClient
        from app import app

        client = TestClient(app)
        res = client.post(
            "/verify",
            json={"rawText": "CITY CARE PHARMACY\nPrescription\nTotal 20.20", "fields": {"merchant": None, "date": None, "amount": "20.20"}},
        )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["category"], "Medical")


if __name__ == "__main__":
    unittest.main()
