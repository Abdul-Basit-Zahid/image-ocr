// How well the reading works on pictures with known text.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';

import { createReader, prepare, verdict } from '../src/ocr.js';
import { accuracy, bannerPage, COLUMNS, dimGrainyPhoto, LETTER, noWriting, page, RECEIPT, shadowedPhoto, twoColumns } from './pages.js';
import { studyLight } from '../src/light.js';

let reader;
before(async () => { reader = await createReader(); });
after(() => reader.close());

const read = async (buffer, layout) => reader.read(await prepare(buffer), layout);
async function expectText(buffer, lines, least, layout) {
    const result = await read(buffer, layout);
    const score = accuracy(lines, result.text);
    assert.ok(score >= least, `${score.toFixed(1)}% right, wanted ${least}%. Read: ${JSON.stringify(result.text.slice(0, 200))}`);
    assert.equal(verdict(result), 'read');
    return result;
}

test('a clean page, dark and light', async () => {
    await expectText(await page(LETTER), LETTER, 99.5);
    await expectText(await page(LETTER, { ink: '#f2f2f2', paper: '#1d2733' }), LETTER, 99);
});

test('slightly tilted pages are straightened', async () => {
    const clean = await page(LETTER);
    for (const degrees of [1, -3, 3]) await expectText(await sharp(clean).rotate(degrees, { background: '#ffffff' }).png().toBuffer(), LETTER, 99);
});

test('a strongly tilted page falls back to reading it as one block', async () => {
    const result = await expectText(await sharp(await page(LETTER)).rotate(8, { background: '#ffffff' }).png().toBuffer(), LETTER, 80);
    assert.equal(result.used, 'one-block');
});

test('sideways and upside-down pages', async () => {
    const clean = await page(LETTER);
    await expectText(await sharp(clean).rotate(90).png().toBuffer(), LETTER, 99);
    const flipped = await expectText(await sharp(clean).rotate(180).png().toBuffer(), LETTER, 99);
    assert.equal(flipped.used, 'upside-down');
});

test('a photo tagged as turned is read the right way up', async () => {
    const sideways = await sharp(await page(LETTER)).rotate(270).jpeg({ quality: 90 }).withMetadata({ orientation: 6 }).toBuffer();
    const picture = await prepare(sideways);
    assert.ok(picture.width > picture.height);
    await expectText(sideways, LETTER, 99);
});

test('tiny letters in small pictures are read, because those pictures are enlarged', async () => {
    const result = await expectText(await page(LETTER, { size: 8, width: 320 }), LETTER, 97);
    assert.equal(result.enlarged, true);
});

test('two columns are read one after the other', async () => {
    await expectText(await twoColumns(), COLUMNS.flat(), 99);
});

test('a receipt keeps its lines together with the one-block layout', async () => {
    const result = await expectText(await page(RECEIPT, { font: 'Courier New', width: 560, size: 24 }), RECEIPT, 97, 'block');
    assert.match(result.text, /TOTAL\s+20\.39/);
});

test('see-through backgrounds do not hide black text', async () => {
    const lines = LETTER.slice(0, 3);
    const body = lines.map((line, i) => `<text x="40" y="${60 + i * 50}" font-family="Arial" font-size="28" fill="#000">${line}</text>`).join('');
    const clear = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="200">${body}</svg>`)).png().toBuffer();
    await expectText(clear, lines, 99);
});

/** The share of the page's words that came back. Desk edges can add stray marks, so extra marks aren't counted here. */
const wordsFound = (lines, got) => {
    const have = got.split(/\s+/);
    const want = lines.join(' ').split(/\s+/);
    return (want.filter((word) => { const at = have.indexOf(word); if (at >= 0) have.splice(at, 1); return at >= 0; }).length / want.length) * 100;
};

test('a half-shadowed photo of a page keeps the words in the shadow', async () => {
    const result = await read(await shadowedPhoto(LETTER));
    assert.equal(result.evened, true);
    assert.ok(wordsFound(LETTER, result.text) >= 97, `${wordsFound(LETTER, result.text).toFixed(1)}%: ${result.text}`);
    assert.equal(verdict(result), 'read');
});

test('a dim, grainy photo of a page is read', async () => {
    const result = await read(await dimGrainyPhoto(LETTER));
    assert.ok(wordsFound(LETTER, result.text) >= 95, `${wordsFound(LETTER, result.text).toFixed(1)}%: ${result.text}`);
    assert.equal(verdict(result), 'read');
});

test('white text on a dark banner is not lost when the light is evened', async () => {
    const title = 'Annual Harbour Festival Programme';
    const result = await read(await bannerPage(title, LETTER));
    assert.ok(result.text.includes(title), result.text);
    assert.ok(wordsFound(LETTER, result.text) >= 97, result.text);
});

test('clean pages are read once, without evening the light', async () => {
    for (const buffer of [await page(LETTER), await page(LETTER, { ink: '#f2f2f2', paper: '#1d2733' }), await page(RECEIPT, { font: 'Courier New', width: 560, size: 24 })]) {
        assert.equal((await studyLight((await prepare(buffer)).png)).uneven, false);
    }
});

test('pictures without writing are not charged', async () => {
    for (const picture of [
        await noWriting(),
        await sharp({ create: { width: 600, height: 400, channels: 3, background: '#ffffff' } }).png().toBuffer(),
        await sharp({ create: { width: 600, height: 400, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer(),
    ]) {
        const result = await read(picture);
        assert.notEqual(verdict(result), 'read', JSON.stringify([result.confidence, result.text.slice(0, 100)]));
    }
});

test('an icon without writing is not charged after the light is evened', async () => {
    // The first version of the shadow fix read junk in this picture and would have charged for it.
    const result = await read(fs.readFileSync(new URL('./fixtures/no-writing-icon.png', import.meta.url)));
    assert.notEqual(verdict(result), 'read', JSON.stringify([result.confidence, result.text]));
});

test('files that cannot be read give a clear reason', async () => {
    await assert.rejects(prepare(Buffer.from('not a picture')), { code: 'UNREADABLE' });
    await assert.rejects(prepare(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')), { code: 'SVG' });
    await assert.rejects(prepare(await sharp({ create: { width: 7000, height: 6000, channels: 3, background: '#fff' } }).png().toBuffer()), { code: 'TOO_MANY_PIXELS' });
});

test('an image that takes too long is given up, and the next one still works', async () => {
    const quick = await createReader({ timeoutMs: 5 });
    try {
        await assert.rejects(quick.read(await prepare(await page(LETTER))), { code: 'TIMEOUT' });
    } finally {
        await quick.close();
    }
    await expectText(await page(LETTER), LETTER, 99.5);
});
