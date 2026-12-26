# Build from the repository root: docker build -f server/Dockerfile .
FROM node:20-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY apps/web/package.json apps/web/
RUN npm ci -w server --include-workspace-root=false
COPY server server
RUN npm run prisma:generate -w server && npm run build -w server

FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY apps/web/package.json apps/web/
RUN npm ci -w server --include-workspace-root=false --omit=dev && npm cache clean --force
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/server/dist ./server/dist
COPY server/prisma ./server/prisma

WORKDIR /app/server
USER node
EXPOSE 5000
HEALTHCHECK --interval=10s --timeout=5s --retries=5 CMD wget -qO- http://127.0.0.1:5000/health > /dev/null || exit 1
# Apply database migrations, then start the API.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
