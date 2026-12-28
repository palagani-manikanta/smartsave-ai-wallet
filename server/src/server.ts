import app from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { prisma } from "./prisma/client";

if (env.demoMode) {
  logger.warn("DEMO_MODE is on: anyone who can reach this API can use the shared demo account. Do not use with real data.");
} else if (!env.clerkSecretKey && !env.clerkJwtKey) {
  logger.error("Neither CLERK_SECRET_KEY nor CLERK_JWT_KEY is set and DEMO_MODE is off, so nobody can sign in. See .env.example.");
}

const server = app.listen(env.port, async () => {
  logger.info(`SmartSave API listening on http://localhost:${env.port}`);
  try {
    await prisma.$connect();
    logger.info("Database connected.");
  } catch (error) {
    logger.error(error, "Could not connect to PostgreSQL. Check DATABASE_URL.");
  }
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}. Shutting down...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  // Do not hang forever on open connections.
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
