"""The Gemini path, with the google-genai client replaced by a fake (no network, no key)."""
import json
import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import app  # noqa: E402


class FakeModels:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = []

    def generate_content(self, **kwargs):
        self.calls.append(kwargs)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return SimpleNamespace(text=reply)


def fake_client(*replies):
    return SimpleNamespace(models=FakeModels(replies))


PAYLOAD = app.OCRPayload(rawText="CITY HOSPITAL\nTotal Due: 120.00", merchant="CITY HOSPITAL", amount="120.00")


class TestGeminiPath(unittest.TestCase):
    def test_uses_model_answer_and_sends_system_prompt(self):
        client = fake_client(json.dumps({
            "approved": True, "essential": True, "category": "Medical", "confidence": 0.93, "reason": "Hospital bill",
        }))
        with mock.patch.object(app, "_gemini_client", client):
            res = app.gemini_classify(PAYLOAD)
        self.assertTrue(res["approved"])
        self.assertEqual(res["model"], app.GEMINI_MODEL)
        call = client.models.calls[0]
        self.assertEqual(call["model"], app.GEMINI_MODEL)
        self.assertEqual(call["config"].response_mime_type, "application/json")
        self.assertIn("CITY HOSPITAL", call["contents"])

    def test_approved_must_agree_with_essential(self):
        client = fake_client(json.dumps({
            "approved": True, "essential": False, "category": "Gaming", "confidence": 1.7, "reason": "Games",
        }))
        with mock.patch.object(app, "_gemini_client", client):
            res = app.gemini_classify(PAYLOAD)
        self.assertFalse(res["approved"])
        self.assertEqual(res["confidence"], 1.0)

    def test_code_fenced_json_is_accepted(self):
        body = json.dumps({"approved": True, "essential": True, "category": "Rent", "confidence": 0.8, "reason": "Rent"})
        client = fake_client(f"```json\n{body}\n```")
        with mock.patch.object(app, "_gemini_client", client):
            self.assertEqual(app.gemini_classify(PAYLOAD)["category"], "Rent")

    def test_falls_back_to_keyword_rules_when_gemini_fails(self):
        client = fake_client(RuntimeError("timeout"), "not json")
        with mock.patch.object(app, "_gemini_client", client), mock.patch.object(app.time, "sleep"):
            res = app.gemini_classify(PAYLOAD)
        self.assertEqual(res["model"], "heuristic-fallback")
        self.assertEqual(len(client.models.calls), 2)

    def test_no_second_attempt_after_a_slow_first_one(self):
        # The first call used up a full timeout. A second one would go past the
        # budget, so the keyword rules answer at once.
        client = fake_client(RuntimeError("timed out"), "never used")
        clock = iter([100.0, 100.0 + app.GEMINI_TIMEOUT_S])
        with mock.patch.object(app, "_gemini_client", client), \
                mock.patch.object(app.time, "sleep") as sleep, \
                mock.patch.object(app.time, "monotonic", lambda: next(clock)):
            res = app.gemini_classify(PAYLOAD)
        self.assertEqual(res["model"], "heuristic-fallback")
        self.assertEqual(len(client.models.calls), 1)
        sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
