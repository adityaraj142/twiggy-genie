FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000
ENV DATA_DIR=/app/runtime
RUN mkdir -p /app/runtime && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["npm","start"]
