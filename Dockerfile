FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json vite.config.ts glasses.html personal.html ./
COPY server ./server
COPY src ./src
COPY public ./public
COPY scripts/personal-login.ts ./scripts/personal-login.ts
COPY tests ./tests
RUN npm run build && npm run server:build
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PERSONAL_HOST=0.0.0.0 PERSONAL_PORT=3003
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY scripts/personal-approve.mjs ./scripts/personal-approve.mjs
USER node
EXPOSE 3003
CMD ["node","dist-server/server/personal/index.js","--public-demo"]
