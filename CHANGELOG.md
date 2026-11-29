# Changelog

## 0.1 (first version, not released yet)

- Gets text from PDF files and images, from links, datasets or as an integration. One row per page.
- Typed PDF pages use their stored text. Other pages and images are read with the Tesseract engine inside the Actor (English).
- Automatic or one-block page layout. Small pictures are enlarged. Tries other ways when the first reading is weak, including turning the page upside down.
- Charges only for pages whose text was read. Restarted runs don't read or charge finished pages again.
- Refuses links to private network addresses, also after redirects.
- Unevenly lit pictures (shadows, lamp light, dim photos, a desk around the page) are also read with the light evened out.
- Includes license notices for the PDF engine, the OCR engine and the English language data in `THIRD-PARTY-NOTICES.md`.
