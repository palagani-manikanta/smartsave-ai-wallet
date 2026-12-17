import { Router } from "express";
import { StrictSavingsController } from "@/controllers/strictSavings.controller";
import { authMiddleware } from "@/middleware/auth";
import { uploadMiddleware } from "@/middleware/upload";
import { validateBody } from "@/middleware/validation";
import { amountSchema, cancelSchema, thresholdSchema } from "@/utils/validation-schemas";

const router = Router();

router.use(authMiddleware);

router.get("/", StrictSavingsController.getStrict);
router.post("/deposit", validateBody(amountSchema), StrictSavingsController.deposit);
// Step 1: start a withdrawal (always needs a document)
router.post("/withdraw", validateBody(amountSchema), StrictSavingsController.withdraw);
// Step 2: upload the document; the server checks it and approves or rejects
router.post("/upload", uploadMiddleware.single("document"), StrictSavingsController.uploadProof);
// Cancel a pending withdrawal (status must be REJECTED; approval is not accepted here)
router.post("/decide", validateBody(cancelSchema), StrictSavingsController.decideRequest);
router.post("/threshold", validateBody(thresholdSchema), StrictSavingsController.updateThreshold);

export default router;
