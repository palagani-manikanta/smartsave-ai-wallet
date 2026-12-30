import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import swaggerUi from "swagger-ui-express";
import swaggerDocument from "./config/swagger.json";

import { env } from "@/config/env";
import routes from "@/routes";
import { errorMiddleware } from "@/middleware/error";
import { prisma } from "@/prisma/client";
import { logger } from "@/config/logger";
import { servicesHealth } from "@/lib/services";
import { NotFoundError } from "@/utils/errors";

const app: Express = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    exposedHeaders: ["Idempotent-Replayed"],
  })
);

app.use(
  "/api/",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.rateLimitPer15Min,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { status: "fail", message: "Too many requests. Please wait a few minutes and try again." },
  })
);

app.use(express.json({ limit: "100kb" }));

app.use((req: Request, res: Response, next: NextFunction) => {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`);
  });
  next();
});

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// Health of the API and everything it depends on.
app.get("/health", async (_req: Request, res: Response) => {
  const dbCheck = prisma.$queryRaw`SELECT 1`
    .then(() => "UP" as const)
    .catch((err: unknown) => {
      logger.error({ err }, "Database health check failed");
      return "DOWN" as const;
    });
  const [database, others] = await Promise.all([dbCheck, servicesHealth()]);
  const services = { database, ...others };
  const status = Object.values(services).every((s) => s === "UP") ? "UP" : "DEGRADED";
  res.status(200).json({ status, demoMode: env.demoMode, timestamp: new Date().toISOString(), services });
});

app.use("/api/v1", routes);

app.use("/api", (_req: Request, _res: Response, next: NextFunction) => next(new NotFoundError("API route not found")));

app.use(errorMiddleware);

export default app;
