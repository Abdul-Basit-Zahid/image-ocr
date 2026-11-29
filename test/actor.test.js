// Runs the whole Actor with local storage and pretend pay-per-event charging.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { accuracy, LETTER, noWriting, page, SAMPLE_TEXT } from './pages.js';
import { makePdf } from './pdfs.js';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(new URL('../.actor/dataset_schema.json', import.meta.url))).fields;
const files = {};
const hits = [];
let server;
let base;

before(async () => {
    files['/letter.png'] = await page(LETTER);
    files['/second.png'] = await page(LETTER.slice(2));
    files['/third.png'] = await page(LETTER.slice(4));
    files['/scene.png'] = await noWriting();
    files['/doc.pdf'] = Buffer.from('%PDF-1.4\n%%EOF\n');
    files['/data.zip'] = Buffer.from('PK\u0005\u0006'.padEnd(22, '\u0000'), 'latin1');
    const typed = (i) => ({ lines: [`Section ${i} of the handbook`, ...LETTER] });
    files['/mixed.pdf'] = await makePdf([typed(1), { image: files['/letter.png'] }, {}]);
    files['/long.pdf'] = await makePdf([1, 2, 3, 4].map(typed));
    files['/five.pdf'] = await makePdf([1, 2, 3, 4, 5].map(typed));
    files['/locked.pdf'] = await makePdf([typed(1)], { encrypted: true });
    files['/broken.jpg'] = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200, 7)]);
    files['/login.png'] = Buffer.from('<!doctype html><html><body>Please sign in</body></html>');
    server = http.createServer((req, res) => {
        hits.push(req.url);
        const body = files[req.url];
        const type = { pdf: 'application/pdf', zip: 'application/zip' }[req.url.split('.').pop()] || 'image/png';
        res.writeHead(body ? 200 : 404, { 'content-type': type });
        res.end(body || 'no');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
    server.closeAllConnections();
    server.close();
});

const newStorage = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
const done = (storage) => fs.rmSync(storage, { recursive: true, force: true });

function runActor(storage, input, env = {}, nodeArgs = []) {
    const inputDir = path.join(storage, 'key_value_stores', 'default');
    fs.mkdirSync(inputDir, { recursive: true });
    fs.writeFileSync(path.join(inputDir, 'INPUT.json'), JSON.stringify(input));
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [...nodeArgs, MAIN], {
            env: { ...process.env, CRAWLEE_STORAGE_DIR: storage, CRAWLEE_PURGE_ON_START: '0', DOWNLOADER_TEST_ALLOW_PRIVATE: '1', ACTOR_TEST_PAY_PER_EVENT: 'true', ACTOR_USE_CHARGING_LOG_DATASET: 'true', ...env },
        });
        let log = '';
        child.stdout.on('data', (d) => { log += d; });
        child.stderr.on('data', (d) => { log += d; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, log }));
    });
}

function readItems(storage, name) {
    const dir = path.join(storage, 'datasets', name);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}
const charged = (storage) => readItems(storage, 'charging_log').filter((e) => e.eventName === 'page-read').reduce((sum, e) => sum + e.chargedCount, 0);

/** Apify rejects rows whose values don't match the dataset schema. */
function matchesSchema(row) {
    for (const key of SCHEMA.required) assert.ok(key in row, `${key} missing in ${JSON.stringify(row)}`);
    for (const [key, value] of Object.entries(row)) {
        const rule = SCHEMA.properties[key];
        assert.ok(rule, `"${key}" is not in the dataset schema`);
        if (rule.type === 'integer') assert.ok(Number.isInteger(value), `${key} = ${value}`);
        else assert.equal(typeof value, rule.type, `${key} = ${value}`);
        if (rule.enum) assert.ok(rule.enum.includes(value), `${key} = ${value}`);
    }
}

test('whole run: charges only for images that were read, then resumes without charging again', async () => {
    const storage = newStorage();
    const urls = ['sample', ...['/letter.png', '/scene.png', '/data.zip', '/broken.jpg', '/login.png', '/missing.png'].map((p) => `${base}${p}`)];
    const first = await runActor(storage, { urls });
    assert.equal(first.code, 0, first.log);
    assert.match(first.log, /Done: 2 read, 1 without text, 0 too unclear, 3 failed, 1 skipped\./);
    assert.equal(readItems(storage, 'default').find((r) => r.url.endsWith('/data.zip')).contentType, 'application/zip');
    assert.equal(charged(storage), 2, first.log);
    const rows = readItems(storage, 'default');
    rows.forEach(matchesSchema);
    const by = Object.fromEntries(rows.map((r) => [r.url.replace(base, ''), r]));
    assert.deepEqual(urls.map((u) => by[u.replace(base, '')].status), ['read', 'read', 'no-text', 'skipped-type', 'failed', 'failed', 'failed']);
    assert.ok(accuracy(LETTER, by['/letter.png'].text) > 99.5);
    assert.equal('text' in by['/scene.png'], false);
    assert.equal(by['/login.png'].errorCode, 'NOT_A_FILE');
    assert.match(by['/data.zip'].error, /not an image or a PDF/);

    hits.length = 0;
    const second = await runActor(storage, { urls: [...urls, `${base}/second.png`] });
    assert.equal(second.code, 0, second.log);
    assert.deepEqual(hits, ['/second.png'], 'finished links are not downloaded again');
    assert.equal(charged(storage), 3);
    assert.equal(readItems(storage, 'default').length, 8);
    done(storage);
});

test('the spending limit stops the work, and resurrecting with more money finishes it', async () => {
    const storage = newStorage();
    const urls = ['sample', `${base}/letter.png`, `${base}/second.png`, `${base}/third.png`];
    // Local pretend pricing is 1 dollar per image.
    const first = await runActor(storage, { urls }, { ACTOR_MAX_TOTAL_CHARGE_USD: '2' });
    assert.equal(first.code, 0, first.log);
    assert.equal(charged(storage), 2, first.log);
    assert.equal(readItems(storage, 'default').filter((r) => r.status === 'skipped-limit').length, 2);
    hits.length = 0;
    const second = await runActor(storage, { urls }, { ACTOR_MAX_TOTAL_CHARGE_USD: '10' });
    assert.equal(second.code, 0, second.log);
    assert.equal(charged(storage), 4, second.log);
    assert.deepEqual(hits, ['/second.png', '/third.png']);
    assert.equal(readItems(storage, 'default').filter((r) => r.status === 'read').length, 4);
    done(storage);
});

test('the untouched example input works with every network connection blocked', async () => {
    const storage = newStorage();
    const blocker = path.join(storage, 'no-network.cjs');
    fs.writeFileSync(blocker, `const net = require('node:net');
const refuse = () => { process.stderr.write('NETWORK USED\\n'); throw new Error('network is blocked in this test'); };
net.Socket.prototype.connect = refuse;
globalThis.fetch = async () => refuse();`);
    const properties = JSON.parse(fs.readFileSync(new URL('../.actor/input_schema.json', import.meta.url))).properties;
    const input = Object.fromEntries(Object.entries(properties).filter(([, p]) => 'prefill' in p || 'default' in p).map(([k, p]) => [k, p.prefill ?? p.default]));
    const run = await runActor(storage, input, { DOWNLOADER_TEST_ALLOW_PRIVATE: '' }, ['--require', blocker]);
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /NETWORK USED/);
    const [row] = readItems(storage, 'default');
    matchesSchema(row);
    assert.ok(accuracy(SAMPLE_TEXT, row.text) === 100, row.text);
    assert.equal(charged(storage), 1);
    done(storage);
});

test('private addresses are refused in every spelling and nothing is charged', async () => {
    const storage = newStorage();
    const port = server.address().port;
    hits.length = 0;
    const urls = [`${base}/letter.png`, `http://[::ffff:127.0.0.1]:${port}/letter.png`, `http://localhost:${port}/letter.png`, 'http://169.254.169.254/latest/meta-data/'];
    const run = await runActor(storage, { urls }, { DOWNLOADER_TEST_ALLOW_PRIVATE: '' });
    assert.notEqual(run.code, 0, run.log);
    assert.deepEqual(readItems(storage, 'default').map((r) => r.errorCode), Array(4).fill('PRIVATE_ADDRESS'));
    assert.deepEqual(hits, []);
    assert.equal(charged(storage), 0);
    done(storage);
});

test('links are found in a dataset, and mistakes in the input are explained', async () => {
    const storage = newStorage();
    const dir = path.join(storage, 'datasets', 'products');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '000000001.json'), JSON.stringify({ title: 'a', page: `${base}/shop.html`, media: { photos: [`${base}/letter.png`] } }));
    const run = await runActor(storage, { datasetId: 'products' });
    assert.equal(run.code, 0, run.log);
    const [row] = readItems(storage, 'default');
    assert.deepEqual([row.status, row.field, row.itemNumber], ['read', 'media.photos', 1]);
    done(storage);
    for (const [input, message] of [[{}, /Nothing to read/], [{ urls: ['sample'], layout: 'wild' }, /Page layout/], [{ urls: ['sample'], pdfMode: 'wild' }, /PDF text/]]) {
        const other = newStorage();
        const bad = await runActor(other, input);
        assert.notEqual(bad.code, 0);
        assert.match(bad.log, message);
        assert.equal(charged(other), 0);
        done(other);
    }
});

const pageList = (rows) => rows.map((r) => [r.url.replace(base, ''), r.page ?? 0, r.status]);

test('PDFs give one row per page and charge only the pages that were read', async () => {
    const storage = newStorage();
    const urls = ['/mixed.pdf', '/locked.pdf', '/doc.pdf'].map((p) => `${base}${p}`);
    const first = await runActor(storage, { urls });
    assert.equal(first.code, 0, first.log);
    const rows = readItems(storage, 'default');
    rows.forEach(matchesSchema);
    assert.deepEqual(pageList(rows), [['/mixed.pdf', 1, 'read'], ['/mixed.pdf', 2, 'read'], ['/mixed.pdf', 3, 'no-text'], ['/locked.pdf', 0, 'failed'], ['/doc.pdf', 0, 'failed']]);
    assert.deepEqual(rows.slice(0, 3).map((r) => [r.method, r.pageCount]), [['pdf-text', 3], ['ocr', 3], ['ocr', 3]]);
    assert.ok(accuracy(LETTER, rows[1].text) > 99, rows[1].text);
    assert.deepEqual(rows.slice(3).map((r) => r.errorCode), ['PDF_PASSWORD', 'PDF_UNREADABLE']);
    assert.equal(charged(storage), 2, first.log);

    hits.length = 0;
    const second = await runActor(storage, { urls });
    assert.equal(second.code, 0, second.log);
    assert.deepEqual(hits, [], 'finished PDFs are not downloaded again');
    assert.equal(charged(storage), 2);
    assert.equal(readItems(storage, 'default').length, 5);
    done(storage);
});

test('the spending limit can stop inside a PDF, and resurrecting reads only the remaining pages', async () => {
    const storage = newStorage();
    const urls = [`${base}/long.pdf`, `${base}/letter.png`];
    const first = await runActor(storage, { urls }, { ACTOR_MAX_TOTAL_CHARGE_USD: '2' });
    assert.equal(first.code, 0, first.log);
    assert.equal(charged(storage), 2, first.log);
    let rows = readItems(storage, 'default');
    rows.forEach(matchesSchema);
    assert.deepEqual(pageList(rows), [['/long.pdf', 1, 'read'], ['/long.pdf', 2, 'read'], ['/long.pdf', 3, 'skipped-limit'], ['/letter.png', 0, 'skipped-limit']]);
    assert.match(rows[2].error, /Pages 3 to 4/);

    hits.length = 0;
    const second = await runActor(storage, { urls }, { ACTOR_MAX_TOTAL_CHARGE_USD: '20' });
    assert.equal(second.code, 0, second.log);
    assert.equal(charged(storage), 5, second.log);
    rows = readItems(storage, 'default').filter((r) => r.status === 'read');
    assert.deepEqual(pageList(rows).map(([url, number]) => `${url} ${number}`), ['/long.pdf 1', '/long.pdf 2', '/long.pdf 3', '/long.pdf 4', '/letter.png 0']);
    assert.match(rows[3].text, /^Section 4 of the handbook/);
    assert.deepEqual(hits, ['/long.pdf', '/letter.png']);
    done(storage);
});

test('only the first pages of a long PDF are read when a page limit is set', async () => {
    const storage = newStorage();
    const input = { urls: [`${base}/five.pdf`], maxPagesPerPdf: 2 };
    const first = await runActor(storage, input);
    assert.equal(first.code, 0, first.log);
    const rows = readItems(storage, 'default');
    assert.deepEqual(rows.map((r) => [r.page, r.pageCount, r.status]), [[1, 5, 'read'], [2, 5, 'read']]);
    assert.match(rows[1].note, /has 5 pages\. Only the first 2/);
    assert.equal('note' in rows[0], false);
    hits.length = 0;
    await runActor(storage, input);
    assert.deepEqual(hits, []);
    assert.equal(charged(storage), 2);
    done(storage);
});

test('PDF pages are read with every network connection blocked', async () => {
    const storage = newStorage();
    const blocker = path.join(storage, 'no-network.cjs');
    fs.writeFileSync(blocker, `const net = require('node:net');
net.Socket.prototype.connect = () => { throw new Error('network is blocked in this test'); };
globalThis.fetch = async () => { throw new Error('network is blocked in this test'); };`);
    const file = path.join(storage, 'mixed.pdf');
    fs.writeFileSync(file, files['/mixed.pdf']);
    const load = (name) => JSON.stringify(pathToFileURL(fileURLToPath(new URL(`../src/${name}`, import.meta.url))).href);
    const script = path.join(storage, 'read.mjs');
    fs.writeFileSync(script, `import fs from 'node:fs';
const { openPdf, readPdfPage } = await import(${load('pdf.js')});
const { createReader } = await import(${load('ocr.js')});
const reader = await createReader();
const document = await openPdf(fs.readFileSync(process.argv[2]));
for (const number of [1, 2]) console.log('RESULT', (await readPdfPage(document.page(number), reader, { layout: 'auto', mode: 'auto' })).status);
document.close();
await reader.close();`);
    const output = await new Promise((resolve) => {
        const child = spawn(process.execPath, ['--require', blocker, script, file]);
        let text = '';
        child.stdout.on('data', (d) => { text += d; });
        child.stderr.on('data', (d) => { text += d; });
        child.on('close', (code) => resolve({ code, text }));
    });
    assert.equal(output.code, 0, output.text);
    assert.equal(output.text.match(/RESULT read/g)?.length, 2, output.text);
    done(storage);
});
