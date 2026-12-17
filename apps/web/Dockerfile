# Build from the repository root: docker build -f apps/web/Dockerfile .
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY apps/web/package.json apps/web/
RUN npm ci -w apps/web --include-workspace-root=false
COPY apps/web apps/web

# NEXT_PUBLIC_* values and the API proxy target are baked in at build time.
ARG NEXT_PUBLIC_DEMO_MODE=true
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
ARG API_PROXY_URL=http://server:5000
ENV NEXT_PUBLIC_DEMO_MODE=$NEXT_PUBLIC_DEMO_MODE \
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    API_PROXY_URL=$API_PROXY_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w apps/web

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --retries=5 CMD wget -qO- http://localhost:3000/sign-in > /dev/null || exit 1
CMD ["node", "apps/web/server.js"]
