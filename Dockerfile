# --- Builder: install deps and build the client (Vite -> dist/) ---
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# --- Runtime: run the server with tsx, serving dist/ + WS on one port ---
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# node_modules is copied from the builder (not reinstalled with --omit=dev)
# because tsx is a devDependency that we need at runtime.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json package-lock.json ./
COPY server ./server
COPY shared ./shared

EXPOSE 3001
CMD ["node_modules/.bin/tsx", "server/index.ts"]
