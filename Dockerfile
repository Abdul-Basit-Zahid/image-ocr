FROM apify/actor-node:22

COPY --chown=myuser:myuser package*.json ./
# Optional dependencies stay: sharp loads its Linux binary from one.
# The English language data is part of the installed packages, so nothing is fetched during a run.
RUN npm --quiet set progress=false \
    && npm install --omit=dev \
    && node -e "require('sharp'); require('tesseract.js'); require.resolve('@hyzyla/pdfium'); require.resolve('@tesseract.js-data/eng/package.json'); console.log('OCR and PDF packages load OK')" \
    && rm -r ~/.npm

COPY --chown=myuser:myuser . ./

CMD ["npm", "start", "--silent"]
