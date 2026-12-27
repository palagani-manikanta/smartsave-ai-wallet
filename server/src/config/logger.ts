import pino from "pino";

const pretty = process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test";

// Pretty output for local development, plain JSON lines otherwise.
export const logger = pino({
  level: process.env.NODE_ENV === "test" ? "silent" : process.env.LOG_LEVEL || "info",
  ...(pretty
    ? {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname" },
        },
      }
    : {}),
});

export default logger;
