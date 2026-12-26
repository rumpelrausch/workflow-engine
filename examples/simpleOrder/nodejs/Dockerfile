FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY SDK/Nodejs ./SDK/Nodejs
COPY examples/simpleOrder/nodejs/worker.js ./examples/simpleOrder/nodejs/worker.js

CMD ["node", "examples/simpleOrder/nodejs/worker.js"]
