-- Both rows of a move between a user's own accounts get the same transferId.
ALTER TABLE "Transaction" ADD COLUMN "transferId" TEXT;

-- Backfill older rows. The wallet service wrote the two rows of a move in one
-- database transaction, a few microseconds apart: a DEBIT on one account and a
-- CREDIT of the same amount on another. The CREDIT row never had a reference.
UPDATE "Transaction" t
SET "transferId" = pairs.out_id
FROM (
  SELECT o.id AS out_id, i.id AS in_id
  FROM "Transaction" o
  JOIN LATERAL (
    SELECT c.id
    FROM "Transaction" c
    WHERE c."userId" = o."userId"
      AND c.direction = 'CREDIT'
      AND c.amount = o.amount
      AND c."walletType" <> o."walletType"
      AND c.type = CASE WHEN o.type = 'TRANSFER_OUT' THEN 'TRANSFER_IN' ELSE o.type END
      AND c.reference IS NULL
      AND c."createdAt" >= o."createdAt"
      AND c."createdAt" <= o."createdAt" + INTERVAL '1 second'
    ORDER BY c."createdAt"
    LIMIT 1
  ) i ON TRUE
  WHERE o.direction = 'DEBIT' AND o.type IN ('TRANSFER_OUT', 'WITHDRAWAL', 'DEPOSIT')
) pairs
WHERE t.id IN (pairs.out_id, pairs.in_id) AND t."transferId" IS NULL;
