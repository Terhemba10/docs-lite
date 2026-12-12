FROM node:24-slim
WORKDIR /app
COPY . .
ENV PORT=3000 DB_PATH=/app/data/app.db
EXPOSE 3000
CMD ["node", "server.js"]
