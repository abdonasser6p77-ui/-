FROM node:22-slim
RUN apt-get update && apt-get install -y poppler-utils tesseract-ocr tesseract-ocr-ara unzip
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
ENV OCR_LANG=ara+eng
CMD ["npm","start"]
