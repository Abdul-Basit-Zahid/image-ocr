// Reading PDF pages: when the stored text is used and when the page picture is read.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { createReader } from '../src/ocr.js';
import { cleanText, looksGarbled, openPdf, readPdfPage } from '../src/pdf.js';
import { accuracy, LETTER, noWriting, page } from './pages.js';
import { makePdf } from './pdfs.js';

let reader;
let scan;
before(async () => {
    reader = await createReader();
    scan = await page(LETTER);
});
after(() => reader.close());

/** An engine that must not be needed. */
const noEngine = { read: () => assert.fail('the page picture should not have been read') };

async function readFirst(definition, { mode = 'auto', layout = 'auto', engine = reader } = {}) {
    const document = await openPdf(await makePdf([definition]));
    const sheet = document.page(1);
    try {
        return await readPdfPage(sheet, engine, { layout, mode });
    } finally {
        sheet.close();
        document.close();
    }
}

test('a typed page gives its stored text exactly, without reading the picture', async () => {
    const result = await readFirst({ lines: LETTER }, { engine: noEngine });
    assert.deepEqual([result.status, result.method, result.confidence], ['read', 'pdf-text', undefined]);
    // The engine gives runs of spaces back as one space, so wide column gaps aren't kept.
    assert.equal(result.text, LETTER.join('\n').replace(/ +/g, ' '));
});

test('a typed page with a picture and plenty of text keeps the exact text', async () => {
    const result = await readFirst({ image: await noWriting(), lines: Array(5).fill(LETTER).flat() }, { engine: noEngine });
    assert.equal(result.method, 'pdf-text');
});

test('a short typed page keeps the exact text', async () => {
    const result = await readFirst({ lines: ['Thank you for visiting.'] });
    assert.deepEqual([result.status, result.method, result.text], ['read', 'pdf-text', 'Thank you for visiting.']);
});

test('a typed page with a picture that has no writing keeps the exact text', async () => {
    const lines = LETTER.slice(0, 4);
    const result = await readFirst({ image: await noWriting(), lines });
    assert.deepEqual([result.method, result.text], ['pdf-text', lines.join('\n')]);
});

test('a scanned page is read from its picture', async () => {
    const result = await readFirst({ image: scan });
    assert.deepEqual([result.status, result.method], ['read', 'ocr']);
    assert.ok(accuracy(LETTER, result.text) > 99, result.text);
});

test('a typed header does not hide the scanned text under it', async () => {
    for (const lines of [['Scanned copy'], ['Scanned copy, received by the accounts office on 4 June.', 'Filed under delivery reports for the second quarter of the year.']]) {
        const result = await readFirst({ image: scan, lines });
        assert.deepEqual([result.status, result.method, result.preferred], ['read', 'ocr', true]);
        assert.ok(accuracy([...LETTER, ...lines], result.text) > 97, result.text);
    }
});

test('"always read the picture" ignores the stored text', async () => {
    const result = await readFirst({ lines: LETTER }, { mode: 'ocr' });
    assert.equal(result.method, 'ocr');
    assert.ok(accuracy(LETTER, result.text) > 99, result.text);
});

test('an empty page, and a page with only a picture without writing, are not charged', async () => {
    for (const definition of [{}, { image: await noWriting() }]) assert.notEqual((await readFirst(definition)).status, 'read');
});

test('very large pages are drawn no bigger than the limit', async () => {
    const document = await openPdf(await makePdf([{ width: 3000, height: 4000 }]));
    const sheet = document.page(1);
    const picture = await sheet.picture();
    assert.ok(Math.max(picture.width, picture.height) <= 3501, `${picture.width}x${picture.height}`);
    sheet.close();
    document.close();
});

test('locked and damaged files give a clear reason', async () => {
    await assert.rejects(openPdf(await makePdf([{ lines: ['secret'] }], { encrypted: true })), { code: 'PDF_PASSWORD' });
    await assert.rejects(openPdf(Buffer.from('%PDF-1.4\n%%EOF\n')), { code: 'PDF_UNREADABLE' });
});

test('the licence notices match the installed engine packages', () => {
    const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    const notices = read('THIRD-PARTY-NOTICES.md');
    // After upgrading one of these, it may hold other libraries or data: redo the notices.
    for (const name of ['@hyzyla/pdfium', 'tesseract.js-core', '@tesseract.js-data/eng']) {
        const { version } = JSON.parse(read(`node_modules/${name}/package.json`));
        assert.ok(notices.includes(`\`${name}\` ${version}`), `the notices don't cover ${name} ${version}`);
    }
    for (const library of ['Leptonica', 'libpng', 'libtiff', 'libwebp', 'giflib', 'OpenLibm', 'FreeType', 'HarfBuzz']) {
        assert.match(notices, new RegExp(`^## ${library}`, 'm'));
    }
    for (const credit of ['The FreeType Project', 'based in part on the work of the Independent JPEG Group']) {
        assert.ok(notices.includes(credit) && read('README.md').includes(credit), credit);
    }
    assert.equal(read('.dockerignore').includes('NOTICES'), false, 'the notices must go into the built Actor');
});

test('stored text is tidied, and unreadable symbol soup is not trusted', () => {
    assert.equal(cleanText('Report \r\n\r\n\r\n\r\ninfor\u0002\r\nmation￾\u0000'), 'Report\n\ninfor-\nmation');
    assert.equal(looksGarbled('An ordinary sentence, with 3 numbers: 1, 2 and 3.'), false);
    assert.equal(looksGarbled('  ab'), true);
    assert.equal(looksGarbled('\u0003\u0004\u0005\u0006\u0007 text'), true);
    assert.equal(looksGarbled('}{ ~^ %$ #@ !* )( ][ <> ?/'), true);
});
