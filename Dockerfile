FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV OBSERVE_HOST=0.0.0.0
ENV OBSERVE_PORT=18790
ENV OBSERVE_DATA_DIR=/app/data
ENV OBSERVE_CONTENT_POLICY=redacted_preview
ENV OBSERVE_AUTOPLAY=true
ENV OBSERVE_SCOPE_FILE=/app/fixtures/declared-scope.json
RUN addgroup -S observe && adduser -S observe -G observe
COPY --from=build /app/package.json /app/package-lock.json* ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY public ./public
COPY fixtures ./fixtures
RUN mkdir -p /app/data && chown -R observe:observe /app
USER observe
EXPOSE 18790
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:18790/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
