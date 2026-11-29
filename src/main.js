import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { Actor, log } from 'apify';

import { buildJobs, findFileLinks, toUrl } from './collect.js';
import { explainAccess, withoutEmpty } from './dataset.js';
import { download, DownloadError, hostLimiter } from './download.js';
import { identify } from './filetypes.js';
import { createReader, ImageError, LAYOUTS, prepare, verdict } from './ocr.js';
import { openPdf, readPdfPage } from './pdf.js';

// One image is one page. Every page whose text was read is charged once.
const EVENT = 'page-read';
const MB = 1024 * 1024;
const MAX_LINKS = 20_000;
const PDF_MODES = ['auto', 'ocr'];
// A picture shipped with the Actor, so the example input never depends on another website.
const SAMPLE = 'sample';
const SAMPLE_PATH = fileURLToPath(new URL('../assets/sample.png', import.meta.url));
const clamp = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));

await Actor.init();

try {
    const input = (await Actor.getInput()) || {};
    const maxFileBytes = clamp(input.maxFileSizeMb, 20, 1, 50) * MB;
    const layout = input.layout || 'auto';
    if (!Object.hasOwn(LAYOUTS, layout)) throw new Error(`"Page layout" must be one of: ${Object.keys(LAYOUTS).join(', ')}.`);
    const pdfMode = input.pdfMode || 'auto';
    if (!PDF_MODES.includes(pdfMode)) throw new Error(`"PDF text" must be one of: ${PDF_MODES.join(', ')}.`);
    const maxPages = clamp(input.maxPagesPerPdf, 50, 1, 2000);
    const fields = (input.urlFields || []).map((f) => String(f).trim()).filter(Boolean);
    const maxFiles = clamp(input.maxFiles, 0, 0, MAX_LINKS);

    // ---- Collect links ---------------------------------------------------------
    const entries = [];
    const badRows = [];
    for (const value of input.urls || []) {
        const text = (typeof value === 'string' ? value : value?.url || '').trim();
        if (!text) continue;
        if (text.toLowerCase() === SAMPLE) {
            entries.push({ url: SAMPLE, field: 'urls' });
            continue;
        }
        const url = toUrl(/^(https?:)?\/\//i.test(text) ? text : `https://${text}`);
        if (url) entries.push({ url, field: 'urls' });
        else badRows.push({ url: text, status: 'failed', errorCode: 'BAD_URL', error: 'This is not a valid web link.' });
    }
    const datasetId = input.datasetId || input.payload?.resource?.defaultDatasetId;
    let itemsRead = 0;
    let itemsWithoutLinks = 0;
    if (datasetId) {
        const dataset = await Actor.openDataset(datasetId);
        await dataset.forEach(async (item, itemIndex) => {
            if (entries.length >= MAX_LINKS) return;
            itemsRead++;
            const links = findFileLinks(item, fields);
            if (!links.length) itemsWithoutLinks++;
            for (const link of links) entries.push({ ...link, itemIndex });
        });
        if (itemsWithoutLinks) log.warning(`${itemsWithoutLinks} of ${itemsRead} dataset item(s) had no file link${fields.length ? ` in: ${fields.join(', ')}` : ''}.`);
    }
    if (entries.length >= MAX_LINKS) log.warning(`Only the first ${MAX_LINKS} links are used. Split bigger jobs into several runs.`);
    const { jobs, repeats } = buildJobs(entries.slice(0, MAX_LINKS), maxFiles);
    if (!jobs.length && !badRows.length) {
        throw new Error(datasetId
            ? 'No image or PDF links were found in the dataset. Name the fields that hold them in "Fields with file links".'
            : 'Nothing to read. Add links in "Image and PDF links", or pick a dataset.');
    }
    if (repeats) log.info(`${repeats} repeated link(s) will be read only once.`);

    const stats = { read: 0, noText: 0, lowConfidence: 0, failed: 0, skipped: 0, skippedLimit: 0 };
    const COUNTER = { read: 'read', 'no-text': 'noText', 'low-confidence': 'lowConfidence', failed: 'failed', 'skipped-type': 'skipped', 'skipped-size': 'skipped', 'skipped-limit': 'skippedLimit' };

    // ---- What a previous start of this run already finished --------------------
    // A run can start over: Apify may move it to another server, or the user may resurrect it.
    // The run's own results say which links and PDF pages are done, so they aren't charged again.
    const done = new Map();
    const ownResults = await Actor.openDataset();
    await ownResults.forEach(async (row) => {
        if (!row?.url || row.status === 'skipped-limit') return;
        const state = done.get(row.url) || { pages: new Set() };
        if (row.page) {
            state.pages.add(row.page);
            state.pageCount = row.pageCount;
        } else state.whole = true;
        done.set(row.url, state);
        stats[COUNTER[row.status]]++;
    });
    const isFinished = (url) => {
        const state = done.get(url);
        return Boolean(state) && (Boolean(state.whole) || state.pages.size >= Math.min(state.pageCount, maxPages));
    };
    if (done.size) log.info(`Resuming: ${stats.read + stats.noText + stats.lowConfidence + stats.failed + stats.skipped} result(s) from before are kept and not read again.`);

    for (const row of badRows) {
        if (done.has(row.url)) continue;
        stats.failed++;
        await Actor.pushData(row);
    }

    // ---- Spending limit --------------------------------------------------------
    const cm = Actor.getChargingManager();
    const ppe = cm.getPricingInfo().isPayPerEvent;
    let reserved = 0;
    /** Sets money aside for one page before any work is done on it. */
    const reserve = () => {
        if (!ppe) return true;
        const allowed = cm.calculateMaxEventChargeCountWithinLimit(EVENT);
        if (Number.isFinite(allowed) && allowed - reserved < 1) return false;
        reserved++;
        return true;
    };
    const release = () => {
        if (ppe) reserved--;
    };
    const LIMIT_MESSAGE = 'Not processed: the run reached your maximum cost. Not charged.';

    /** Saves one result row and gives back the money set aside for it, if any was. */
    const emit = async (row, held) => {
        const saved = withoutEmpty(row);
        // The charge and the result row are saved by one call. The row is also the record
        // that this page is finished. Only pages whose text was read are charged.
        if (saved.status === 'read' && ppe) await Actor.pushData(saved, EVENT);
        else await Actor.pushData(saved);
        if (held) release();
        stats[COUNTER[saved.status]]++;
    };

    const allowPrivate = !Actor.isAtHome() && process.env.DOWNLOADER_TEST_ALLOW_PRIVATE === '1';
    const perHost = hostLimiter(3);
    const todo = jobs.filter((job) => !isFinished(job.url));
    // Apify gives one CPU core per 4 GB of memory, and each engine keeps one core busy.
    const memMb = Number(process.env.ACTOR_MEMORY_MBYTES) || 2048;
    const engines = Math.min(clamp(Math.floor(memMb / 4096), 1, 1, 4), todo.length);
    log.info(`Reading ${todo.length} file(s) with ${engines} engine(s). Image reading language: English.`);

    const problem = (row, err) => {
        // Problems with Apify storage or charging must stop the run, not look like a bad link.
        if (!(err instanceof DownloadError) && !(err instanceof ImageError)) throw err;
        row.errorCode = err.code;
        row.error = err.message;
        if (err.statusCode) row.statusCode = err.statusCode;
        if (err.code === 'TOO_BIG') row.status = 'skipped-size';
    };
    const timed = (row, started) => Object.assign(row, { seconds: Math.round((Date.now() - started) / 100) / 10 });

    /** Copies what was read into a result row. */
    const describe = (row, result) => {
        Object.assign(row, { status: result.status, method: result.method, width: result.width, height: result.height });
        // With no text the engine's confidence number means nothing, so it is left out too.
        if (result.status !== 'no-text') Object.assign(row, { text: result.text, words: result.words, confidence: result.confidence });
        const notes = [];
        if (result.preferred) notes.push('This page has little stored text, and its picture holds more, so the text was read from the picture.');
        if (result.used === 'one-block') notes.push('Automatic layout didn\'t work well, so the page was read as one block of text. Check the line order.');
        if (result.used === 'upside-down') notes.push('The picture was upside down and was turned before reading.');
        if (result.frames > 1) notes.push('This image file has several pages or frames. Only the first was read.');
        if (result.status === 'no-text') notes.push('No readable text was found. Not charged.');
        if (result.status === 'low-confidence') notes.push('The engine is very unsure of this text, so expect mistakes. Not charged.');
        if (notes.length) row.note = notes.join(' ');
    };

    /** Downloads the file. Fills in the row and returns nothing when it can't be read. */
    async function fetchFile(job, row) {
        if (job.url === SAMPLE) return { buffer: await readFile(SAMPLE_PATH), isPdf: false };
        const file = await perHost(job.url, () => download(job.url, { maxBytes: maxFileBytes, allowPrivate, backoffMs: allowPrivate ? 10 : 1500 }));
        const type = identify(file.buffer, file.contentType, new URL(file.finalUrl).pathname);
        if (type.isPage) {
            Object.assign(row, { errorCode: 'NOT_A_FILE', error: 'The link opens a web page (often an error or sign-in page), not a file.' });
            return undefined;
        }
        const isPdf = type.mime === 'application/pdf';
        if (!isPdf && type.category !== 'image') {
            Object.assign(row, { status: 'skipped-type', contentType: type.mime, error: 'Skipped: this file is not an image or a PDF.' });
            return undefined;
        }
        return { buffer: file.buffer, isPdf };
    }

    /** Reads a PDF page by page. It starts with money already set aside for one page. */
    async function readPdf(reader, job, base, document) {
        let held = true;
        try {
            const last = Math.min(document.pageCount, maxPages);
            const finishedPages = done.get(job.url)?.pages;
            for (let number = 1; number <= last; number++) {
                if (finishedPages?.has(number)) continue;
                const row = { ...base, status: 'failed', page: number, pageCount: document.pageCount };
                held = held || reserve();
                if (!held) {
                    await emit({ ...row, status: 'skipped-limit', error: `${LIMIT_MESSAGE} Pages ${number} to ${last} weren't read.` }, false);
                    return;
                }
                const started = Date.now();
                let page;
                try {
                    page = document.page(number);
                    describe(row, await readPdfPage(page, reader, { layout, mode: pdfMode }));
                } catch (err) {
                    problem(row, err);
                } finally {
                    page?.close();
                }
                if (number === last && document.pageCount > last) {
                    row.note = [row.note, `This PDF has ${document.pageCount} pages. Only the first ${last} were read because of "Most pages per PDF".`].filter(Boolean).join(' ');
                }
                await emit(timed(row, started), true);
                held = false;
            }
        } finally {
            if (held) release();
            document.close();
        }
    }

    async function handle(reader, job) {
        const base = { url: job.url, field: job.field };
        if (job.itemIndex !== undefined) base.itemNumber = job.itemIndex + 1;
        const row = { ...base, status: 'failed' };
        if (!reserve()) {
            await emit({ ...row, status: 'skipped-limit', error: LIMIT_MESSAGE }, false);
            return;
        }
        const started = Date.now();
        let document;
        try {
            const file = await fetchFile(job, row);
            if (file?.isPdf) document = await openPdf(file.buffer);
            else if (file) {
                const picture = await prepare(file.buffer);
                const result = await reader.read(picture, layout);
                describe(row, { ...result, status: verdict(result), method: 'ocr', width: picture.width, height: picture.height, frames: picture.pages });
            }
        } catch (err) {
            problem(row, err);
        }
        if (document) await readPdf(reader, job, base, document);
        else await emit(timed(row, started), true);
    }

    let next = 0;
    let finished = 0;
    const worker = async () => {
        const reader = await createReader();
        try {
            while (next < todo.length) {
                await handle(reader, todo[next++]);
                if (++finished % 10 === 0 || finished === todo.length) await Actor.setStatusMessage(`${stats.read} page(s) read, ${stats.failed} failed (${finished}/${todo.length} files)`);
            }
        } finally {
            await reader.close();
        }
    };
    await Promise.all(Array.from({ length: engines }, worker));

    const msg = `Done: ${stats.read} read, ${stats.noText} without text, ${stats.lowConfidence} too unclear, ${stats.failed} failed, ${stats.skipped} skipped${stats.skippedLimit ? `, ${stats.skippedLimit} not finished because of your cost limit` : ''}.`;
    await Actor.setValue('OUTPUT', { links: jobs.length + badRows.length, repeatedLinks: repeats, ...stats });
    log.info(msg);
    if (stats.read + stats.noText + stats.lowConfidence === 0 && stats.failed > 0) await Actor.fail(`${msg} See the results for each link's error.`);
    else await Actor.exit(msg);
} catch (caught) {
    const err = explainAccess(caught);
    log.error(err.message);
    await Actor.fail(err.message);
}
