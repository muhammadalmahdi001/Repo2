# Optional: self-host the whole app (static site + login server) in one container.
# Render uses the Node runtime instead (see README). No solver runs in this image:
# CAD and simulation run in each visitor's browser.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000
EXPOSE 10000
CMD ["node", "server/index.js"]
