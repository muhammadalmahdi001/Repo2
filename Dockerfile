FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends gmsh calculix-ccx \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node . .
RUN mkdir -p data && chown node:node data /app
ENV HOST=0.0.0.0
USER node
CMD ["node", "src/server.js"]
