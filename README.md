# PDF & Image to Text OCR (Bulk)

Get the **text from PDF files and images**, from links or from any scraper's dataset. Typed PDF pages give the text stored in the file. Scanned pages, screenshots and other pictures are read with OCR, **in English**. No API key or account with another service is needed: the reading happens inside your own Apify run. **Pages with no readable text, pages the engine is very unsure about, and failed files are free.**

**What you get**

- 📄 **One row per page** (an image is one page) with its text and how it was read.
- ⚡ **Stored text first:** typed PDF pages don't need guessing from a picture.
- 🖨️ **Scans too:** pages without usable stored text are read with OCR.
- 📦 **Bulk input:** file links, any dataset (links are found automatically, also in nested fields), or as an integration after a scraper.
- 🔄 **Turned and tilted pictures:** slightly tilted, sideways and upside-down pages are handled in many cases.
- 💡 **Uneven light:** pictures with shadows, lamp light or dark surroundings are also read with the light evened out, and the better reading is kept.
- 🔁 **Restart-friendly:** if a run is restarted or resurrected, finished pages aren't read or charged again.

## How much does it cost?

Pay-per-event pricing: a small start fee per run, plus a fee for **each page whose text was read** (status `read`). An image counts as one page, and typed and scanned pages cost the same. Rows with any other status are free. The **Pricing** tab shows current prices.

Control the cost with **Most pages per PDF** (50 by default) and the run's maximum cost. The Actor stops reading new pages when the maximum is reached.

## Try it first

The example input contains the word `sample`. It reads a small test picture that comes with the Actor, so you can see a result before using your own files. It's billed like any other page that is read. Replace it with your links when you're ready.

## PDF files

With **PDF text** set to **Use the stored text where it can** (default):

- A page with plenty of stored text gives that text.
- A page with little stored text, or with pictures and only a modest amount of text, is **also read from its picture**. The stored text is kept unless the picture clearly holds more.
- A page with no usable stored text, such as a scan, is read from its picture.

Stored text has some limits:

- It comes **in the order the file saves it**, which can differ from what you see. For example, headings or picture captions can appear out of place.
- Wide gaps between words or columns become a single space.
- Text that is only part of a picture or drawing isn't in it. On a page that also has plenty of typed text, or where the picture holds only a little text, that picture text can be **left out**.

Choose **Always read the page picture** to read what is visible instead. It's slower, and OCR can make mistakes that stored text doesn't.

Password-locked PDFs aren't read. Text typed into fillable form fields may be missing (not tested).

## Page layout

This setting applies when text is read from a picture.

| Choice | Use it for |
|---|---|
| **Automatic** (default) | Letters, articles, pages with columns |
| **One block** | Receipts, price lists, simple tables: text on the same line stays together |

With **Automatic**, a receipt's names and prices can come out as two separate lists. With **One block**, side-by-side columns are mixed line by line.

## Input example

```json
{
    "urls": ["https://example.com/files/report.pdf", "https://example.com/photos/notice.png"],
    "maxPagesPerPdf": 20
}
```

### Read files from a dataset

Pick a dataset in **Dataset with file links**. Image and PDF links are found automatically, or name the fields in **Fields with file links**, for example `images` or `documents.pdf`. A link that appears several times is read once.

### Use it as an integration

Open your scraper → **Integrations** → **Connect Actor or Task** → pick this Actor. Open the **JSON** tab of the integration and add `"datasetId": "{{resource.defaultDatasetId}}"`. The Dataset drop-down can't take this text, and without this line the run isn't allowed to read the results.

## Output

An image:

```json
{
    "url": "sample",
    "status": "read",
    "method": "ocr",
    "text": "Green Valley Library\n\nOpening hours: Monday to Friday, 9:00 to 17:30.\n...",
    "confidence": 95,
    "words": 29,
    "width": 900,
    "height": 357,
    "seconds": 1
}
```

A typed PDF page also has `page` and `pageCount`, with `"method": "pdf-text"` and no confidence score.

| Status | Meaning | Charged |
|---|---|---|
| `read` | Text was read | Yes |
| `no-text` | No readable text was found | No |
| `low-confidence` | The engine is very unsure. The text is included, expect mistakes | No |
| `failed` | The link, file or page couldn't be used. The reason is in `error` | No |
| `skipped-type`, `skipped-size` | Not an image or PDF, or over your file size limit | No |
| `skipped-limit` | Not read because of your maximum cost | No |

The **confidence** score (OCR only) is the engine's own estimate for the text it returned. A high score doesn't prove that nothing was missed or that every character is right. Check important numbers against the original.

## What OCR reads well, and what it doesn't

Works best on clear, printed, dark-on-light or light-on-dark text that runs in straight lines.

- **English only.** OCR reads other languages badly or misses them, and accented letters can come out wrong.
- **Busy web pages and designs:** some text can be missed, for example white text on coloured buttons, and short items such as prices can be cut off.
- **Tables in scans** can come out jumbled or lose cells.
- **Footnote marks and other tiny raised characters** can be garbled.
- **Handwriting** isn't what this engine is made for, and it hasn't been tested.
- **Photos of paper** have been tested only with computer-made imitations of phone photos. Real camera photos and real paper scans (creases, dirt, fingers, glare) haven't been tested. Expect weaker results than with screenshots and clean pages.
- **Very dark areas** that are nearly black can be lost, even when the confidence score is high.
- **Curled pages, steep camera angles and strong tilts** can lose words, especially near the edges, and add stray marks.
- **Numbers on photographed receipts** can be read wrong, especially at an angle or in shadow. In one test, 27.96 came out as 21.70. Check every amount.
- Pictures with uneven light are read twice, so they take about twice as long.
- **Stylised lettering** on logos, book covers and adverts is often missed or garbled.

## Supported files

- **PDF** files.
- **Images:** JPEG, PNG, WebP, AVIF, GIF (first frame) and TIFF (first page), up to 40 megapixels. Phone photos are turned upright using their EXIF orientation. HEIC and SVG aren't read.

Files can be up to 20 MB by default (50 MB at most; scanned PDFs are often large), from public `http` or `https` links. Links to private or local network addresses are refused for security.

**Large jobs:** reading pages from pictures takes much longer than copying stored text. Each reading engine takes one file at a time. A run has one engine, plus more when you give it 8 GB of memory or more (one per 4 GB). A run stops at the time limit set in its **Run options**, so raise it for big jobs. If a run stops early, **resurrect** it.

## Credits and licenses

OCR uses the open-source **Tesseract** engine through **tesseract.js** (Apache License 2.0), with Tesseract's English language data. PDF files are opened with **PDFium**, the PDF engine used in Chromium, through **@hyzyla/pdfium** (MIT License). License texts for the two engines, the libraries listed with them and the language data are in the Actor's `THIRD-PARTY-NOTICES.md` file.

Portions of this software are copyright © 2026 The FreeType Project (www.freetype.org). All rights reserved.

This software is based in part on the work of the Independent JPEG Group.

## Privacy

Files are read inside your own Apify run and aren't sent to another OCR service. Results are stored in your run storage. The Actor runs with **limited permissions**: it can only read the dataset you choose.
