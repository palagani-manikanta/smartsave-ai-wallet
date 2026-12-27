import multer from "multer";
import path from "path";
import { Request } from "express";
import { ValidationError } from "@/utils/errors";

const ALLOWED = new Map([
  [".jpg", ["image/jpeg"]],
  [".jpeg", ["image/jpeg"]],
  [".png", ["image/png"]],
  [".pdf", ["application/pdf"]],
  [".txt", ["text/plain"]],
]);

// Files stay in memory and are passed straight to the OCR service.
// Nothing is written to disk or served back over HTTP.
export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const types = ALLOWED.get(ext);
    if (types && types.includes(file.mimetype)) return cb(null, true);
    cb(new ValidationError("Only JPG, PNG, PDF and TXT files are allowed"));
  },
});
