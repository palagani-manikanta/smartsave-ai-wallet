-- Idempotency-Key for starting a strict withdrawal. NULLs do not clash, so
-- older rows and requests sent without a key are not affected.
ALTER TABLE "VerificationRequest" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "VerificationRequest_userId_idempotencyKey_key" ON "VerificationRequest"("userId", "idempotencyKey");
