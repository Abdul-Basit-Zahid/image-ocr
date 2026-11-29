# Publishing checklist: PDF & Image to Text OCR

Folder `actors/image-ocr`; Actor name `pdf-image-ocr`.

**State (28 Nov 2026): uploaded PRIVATE and priced** (build 0.1.2, Actor ID `zGROyCOIWLOT7jkxh`, limited permissions). Not published.

## Saved price (28 Nov, the user's "Yes, save price"; checked through the API)

| Event (exact) | Title | Price |
|---|---|---|
| `apify-actor-start` | Actor Start | $0.00005 per GB |
| `page-read` (primary) | Read page | **$0.003** |

Minimum run limit $0.01. The automatic Result charge was removed. Users don't pay platform usage separately. No new terms were asked for.

**Priced checks on Apify, both passed:**

- 12 typed pages with a $0.012 limit: 3 pages read and charged, then a `skipped-limit` row. Resurrected with $0.05: the other 9 read; `page-read` 12 for 12 different pages.
- 4 scanned pages, aborted after the first row appeared (`page-read` 1), then resurrected: 4 different pages, `page-read` 4.

The start fee was charged again on each resurrect (`apify-actor-start` 2, then 4, at 2 GB). A stop in the instant between a page's charge and its saved row wasn't tested. Both tests together moved the used credit from $0.739 to about $0.752.

## Measured on Apify (28 Nov, build 0.1.1, settled figures, $0.20 per compute unit on this free account)

All runs succeeded except the one expected to fail. 10 runs cost $0.023 and the build $0.0042. The build log ended with "OCR and PDF packages load OK".

| Test | Memory | Run time | Peak memory used | Cost |
|---|---|---|---|---|
| Untouched example input (text exact) | 2 GB | 4.7 s | 184 MB | $0.00063 |
| 4 dense "scanned" pages | 1 GB | 100 s | 226 MB | $0.0057 |
| 4 dense "scanned" pages | 2 GB | 55 s | 213 MB | $0.0063 |
| 4 dense "scanned" pages | 4 GB | 29 s | 202 MB | $0.0066 |
| 12 typed pages (identical to stored text) | 2 GB | 2 s | 145 MB | $0.00038 |
| 39 MP picture (text 100% right) | 1 GB | 10 s | 711 MB | $0.00066 |
| 39 MP picture | 2 GB | 9 s | 687 MB | $0.0011 |

The scans were clean copies made from a browser-made PDF of a Wikipedia article. Words found per page were the same at all three sizes: 99.3, 98.0, 97.8 and 98.9%. Single scanned pages took 4 to 41 s.

Also passed on Apify:

- A dataset chosen in the dataset field was read under limited permissions.
- An integration payload alone was refused with the how-to-fix message.
- Two disguised private addresses, `localtest.me`, and redirects to a plain and a disguised private address were refused (redirects through postman-echo.com).

**Not tested on Apify:** integration auto-fill, 8 GB (two engines), a 50-page scan, real paper scans or photos (extra reading attempts can raise their cost, and unclear pages are free).

**Seen in the account:** the saved default memory is **4 GB** although `actor.json` says 2 GB, and the API example is still `{"helloWorld":123}`. Not changed. For scans, 4 GB was about twice as fast as 2 GB for about 5% more cost; for small jobs it would likely cost more.

**Package warnings:** `npm audit` reported 8 (6 high, 2 moderate). All come through the `apify` 3.8.0 toolkit (`basic-ftp` by way of `proxy-agent`, and `minimatch` in `@crawlee/core`), none through the OCR or PDF packages. The offered fix would move `apify` back to an old version, so it wasn't applied.

The test files sit in a temporary unnamed key-value store (`uXYCGcPYbInJ2qJsp`) and dataset (`htj7HkFVbv63wGIpI`), private, not deleted.

## Imitation phone photos and the shadow fix (28 Nov, on this PC only)

The user asked me to do the photo testing myself. 11 pictures were made on this PC: browser-set pages with camera angle, shadow, lamp light, dim grain, soft focus, page curl and two receipts. **They are imitations, not real photos.** Score: share of the page's words that came back.

| Picture | Before | After |
|---|---|---|
| Flat, camera angle, uneven lamp, soft focus | 100% | 100% |
| Half in shadow | 50.6% at confidence 94 (charged) | 100% |
| Dim and grainy | 27.6%, 1,265 stray words, 69 s | 100%, about 7 s |
| Steep angle | 76.9% | 84.6% |
| Curled page | 59.6% at confidence 91 | 89.1%, with 24 stray words |
| Curled with shadow | 20.5% at confidence 91 | 91.7%, with 34 stray words |
| Receipt, flat / angled with shadow | 83.3% / 60% | 86.7% / 90% |
| Average | 70.8% | 94.7% |

**Fix** (`src/light.js`, `src/ocr.js`): when background brightness differs by 0.3 or more, the picture is also read with the light divided out, using Tesseract's Sauvola threshold. The reading with more well-read words wins, which keeps white text on dark banners. A reading of the evened picture only counts with at least 3 clear words and 65 confidence: the first version read junk in an icon without writing and would have charged for it. Clean test pages are read once, as before.

**Still weak:**

- Amounts on receipts can be wrong while charged: on the angled receipt, 27.96 read as 21.70 (confidence 72).
- Heavy shadow on top of a dim photo left half the page nearly black: 35.2% found at confidence 88. The first version of the new dim test used that picture and failed; it now uses the dim page without the extra shadow.
- Curled and steep pages lose words and add stray marks.

**Rechecked after the fix:** 38 tests pass; bookshop screenshot 87.6% (was 85.8%); Wikipedia screenshot 98.5% (same); 4 clean scanned PDF pages 99.3, 98.2, 97.8, 98.7% (were 99.3, 98.0, 97.8, 98.9%); two photos and an icon without writing are `no-text`.

**Cost:** unevenly lit pictures, including some screenshots and PDF pages with large pictures, now take about twice as long (photos 7 to 10 s here against 4 to 5 s; the two such PDF pages 16 and 19 s). **Their Apify cost isn't measured** and could leave little or nothing at $0.003. **Apify's build 0.1.2 doesn't have this fix.**

**Real photos and scans are still untested.** Candidates for a check, not downloaded (needs the user's OK): `naptha/tesseract.js` `benchmarks/data/meditations.jpg` (876 KB) and `tyger.jpg` (377 KB), not yet seen; `tesseract-ocr/test` `testing/8071_093.3B.tif` + `.txt` (110 + 4 KB) and `8087_054.3B.tif` + `.txt` (84 + 4 KB), pages with their text files by the names. About 1.5 MB, from GitHub. commons.wikimedia.org couldn't be reached from this PC.

## What was installed

All from the npm registry, with install scripts off on this PC.

- "Download OCR" approval: `tesseract.js` 6.0.1, `tesseract.js-core` 6.1.2 and `@tesseract.js-data/eng` 1.0.0, about 46 MB unpacked, plus about 5 MB of supporting packages (`zlibjs` is most of it). Version 7 wasn't used: its core package is 45 MB instead of 31 MB, more than the approved size. Only the 3 MB `4.0.0_best_int` language file is used.
- "Yes, add PDFs" approval: `@hyzyla/pdfium` 3.0.0, about 14 MB unpacked, no other packages needed.

## How PDF pages are read

- Stored text is used for a page with at least 100 letters or digits and either no pictures or at least 1,500 letters or digits.
- Otherwise the page is also drawn at 150 dpi (longest side 3,500 px at most) and read with OCR. The stored text still wins unless OCR finds clearly more (over 1.5 times as many letters plus 20), or the stored text is missing or looks like symbol soup.
- 150 dpi was chosen on test pages: on a browser-made page with a table and two columns, 200 and 300 dpi scored 57.5% (mixed columns, lost table cells) against 99.1% at 150, with the engine claiming 95 confidence all three times.
- One event per page read; an image is one page. Restart state comes from the run's own result rows (`url` + `page`).

## Tests on this PC

38 tests pass (`npm test`). They use pictures and simple PDFs made on this PC, so they are easier than real documents. They cover: reading (tilts, sideways, upside down, tiny text, two columns, receipt, pictures without writing); typed, scanned and mixed PDF pages, including a typed header over a scan; locked and damaged PDFs; charging per page; restart; a spending limit reached inside a PDF; the page limit; the untouched example and PDF reading with network connections blocked; refused private addresses.

## Real pictures and pages (small checks, 28 Nov)

| Input | Result |
|---|---|
| Screenshot of a Wikipedia article, 1280x900 | 98.5% of visible words found (before PDF work; this page timed out on one rerun) |
| Screenshot of books.toscrape.com | 85.8% of visible words found |
| A photo of a flower (two sizes) and an icon | `no-text`, not charged |
| Wikipedia article saved as PDF by a browser, 12 pages | All pages used stored text; 3 s in total |
| The same, first 4 pages turned into clean "scans" | 97.8% to 99.3% of the stored words found |
| A bookshop product page as PDF, 2 pages, as clean "scans" | 99.0% and 100% |
| All 12 Wikipedia pages with "Always read the page picture" | All read; 119 s; peak memory 295 MB |

Close-up of Wikipedia page 1: OCR text matched the page closely; mistakes included "Bamegat" (Barnegat), "Corufa" (Coruña) and a garbled footnote mark. The **stored text** had the right words in a different order (captions first, headings at the end), without the logo lettering. In the screenshot check, white "Add to basket" button text was missed, prices were cut short and book cover lettering was garbled.

**Not tested:** real paper scans, camera photos, handwriting, PDFs from word processors or scanner software, filled-in forms, rotated PDF pages, PDFs near 50 MB or hundreds of pages, TIFF or AVIF through a whole run.

## Speed on this PC

Screenshots and short pictures mostly 1 to 4 s; full dense pages by OCR about 6 to 14 s; stored-text pages almost instant. Weak pictures get up to two extra tries, so unclear pages cost more time even though they're free.

## Running cost and price (from the measurements above)

- Dense scanned page: about **$0.0016** including the run's overhead (4-page runs). The earlier estimate of $0.002 to $0.004 was too high.
- Typed page: about $0.00003 in a 12-page run. A one-picture run: about $0.0006 to $0.0013, much of it the cost of starting a run.

Kept per dense scanned page = 80% of the price minus about $0.0016 (start fee not counted):

| Price per page | Kept, dense scan |
|---|---|
| $0.002 | about $0 (break-even) |
| $0.003 | about $0.0008 |
| $0.005 | about $0.0024 |

**Saved: $0.003 per page** (see the top), the same as the strongest rival's standard price. Thin on scans, much better on typed pages. Messy real scans may cost more and weren't tested.

## Rival check (public Store, 28 Nov)

Searches "ocr" and "image to text" (each returned the 100-result maximum); 52 had OCR or image-to-text in the name, 19 of them with 2 or fewer users in 30 days. This shows users and prices, not sales.

| Rival | Users, 30 days | Price |
|---|---|---|
| `borderline/google-lens` (does more than OCR) | 277 | OCR $0.0025 |
| `steadydata/image-ocr-text` | 207 | $0.003 per image read, plus $0.001 for a checked image |
| `memo23/pdf-text-extractor` (PDFs) | 172 | $0.005 per PDF, $0.015 per OCR page |
| `zenomastro/image-ocr-text-extractor` | 120 | $0.005 per image |

`steadydata` is still stronger on its public page: it also reads scanned PDFs, gives a position for each line, covers Latin scripts and Chinese, and uses a different engine (PaddleOCR). Accuracy wasn't compared. **This Actor's OCR is English only, with no text positions, so expect it to struggle.**

## Before publishing

1. **Licence notices.**
   - **PDF engine: added 28 Nov** (the user's "Yes, add them"): `THIRD-PARTY-NOTICES.md` (16 components, 19 texts copied unchanged apart from line endings), plus the FreeType and Independent JPEG Group credit lines in it and in the README. Sources: PDFium branch `chromium/8046` and the revisions its `DEPS` file pins; Emscripten 6.0.0. The engine comes from `pdfium-lib` release `8046d` (named in `@hyzyla/pdfium`'s `LAST_RELEASE.txt`; its `config.py` gives the branch). The list follows PDFium's build files and messages in the engine file; it can't prove every listed library is inside, or that none is missing. Not legal advice. A test fails if the package version changes: redo the notices then.
   - **OCR engine and language data: added 28 Nov** (the user's "Yes, add those"): 14 entries, 17 texts. Source: `tesseract.js-core` commit `3d12e9b` (the npm 6.1.2 `gitHead`), its `build.sh` and linked library revisions, built with Emscripten 3.1.38. giflib and libwebp are listed because the script builds them; no clear messages from them were seen in the engine file checked. The English data package says MIT; the Tesseract "Tessdata Best" Apache 2.0 text is included too, read from that project's main branch (not a pinned version). Other npm packages weren't reviewed; they carry their own licence files or weren't checked. The same test fails if any of the three packages changes version.
   - **Uploaded privately as build 0.1.2** (28 Nov, the user's "Yes, upload privately"): all 27 uploaded files matched this PC, including the notices. Still private, price unchanged. On 0.1.2 at 4 GB the untouched example passed (3.9 s, text exact, `page-read` 1, $0.00098) and the 12-page typed PDF matched the 0.1.1 text on all pages (5.9 s, `page-read` 12, $0.0015). Build $0.0008. The other tests in "Measured on Apify" were run on 0.1.1; the main code (`src/`) didn't change.
2. Test on real paper scans, phone photos and PDFs from other programs.
3. Choose the default memory (4 GB is saved).
4. EU AI Act: the OCR engine uses a small neural network, so check what applies before publishing (not checked for this Actor; not legal advice).
5. Icon, integration auto-fill, API example, and the user's OK to publish.
