# Build the client, then run the server (static files + multiplayer WebSocket) on one port.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_CESIUM_ION_TOKEN=""
ARG VITE_MP_SERVER=""
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/dist ./dist
EXPOSE 8787
USER node
CMD ["node", "server/index.js"]
