-- One document can back only one withdrawal per user.
-- While a request is being checked (VERIFYING) or after it was paid out
-- (APPROVED), no other request of the same user may use the same file.
-- Rejected, cancelled and expired requests free the document again.
ALTER TABLE "VerificationRequest" ADD COLUMN "documentHash" TEXT;

CREATE UNIQUE INDEX "VerificationRequest_userId_documentHash_in_use_key"
  ON "VerificationRequest" ("userId", "documentHash")
  WHERE "status" IN ('VERIFYING', 'APPROVED') AND "documentHash" IS NOT NULL;
