// Downloads one file: checked redirects, a size limit, a time limit and polite retries.

import http from 'node:http';
import https from 'node:https';
import { assertUrl, guardedLookup } from './guard.js';

const MAX_REDIRECTS = 8;
const USER_AGENT = 'Mozilla/5.0 (compatible; PdfImageOcr/1.0)';

export class DownloadError extends Error {
    constructor(code, message, { retry = false, retryAfterMs = 0, statusCode } = {}) {
        super(message);
        this.code = code;
        this.retry = retry;
        this.retryAfterMs = retryAfterMs;
        this.statusCode = statusCode;
    }
}

function request(url, { allowPrivate, signal }) {
    assertUrl(url, { allowPrivate });
    const client = url.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
        const req = client.request(url, {
            lookup: guardedLookup({ allowPrivate }),
            signal,
            agent: false, // a fresh connection each time, so every connection goes through the check
            headers: { 'user-agent': USER_AGENT, accept: '*/*', 'accept-encoding': 'identity' },
        }, resolve);
        req.on('error', reject);
        req.end();
    });
}

async function once(startUrl, { maxBytes, allowPrivate, signal }) {
    let url = new URL(startUrl);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const res = await request(url, { allowPrivate, signal });
        const status = res.statusCode;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.destroy();
            url = new URL(res.headers.location, url);
            continue;
        }
        if (status !== 200) {
            res.destroy();
            const retry = status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
            const wait = Number(res.headers['retry-after']);
            throw new DownloadError('HTTP_ERROR', `The server answered with HTTP ${status}.`, { retry, statusCode: status, retryAfterMs: Number.isFinite(wait) ? Math.min(wait * 1000, 30_000) : 0 });
        }
        const tooBig = () => new DownloadError('TOO_BIG', `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`);
        const declared = Number(res.headers['content-length']);
        if (declared > maxBytes) {
            res.destroy();
            throw tooBig();
        }
        const chunks = [];
        let size = 0;
        try {
            for await (const chunk of res) {
                size += chunk.length;
                if (size > maxBytes) throw tooBig();
                chunks.push(chunk);
            }
        } finally {
            res.destroy();
        }
        if (Number.isFinite(declared) && size < declared) throw new DownloadError('INCOMPLETE', 'The download stopped before the whole file arrived.', { retry: true });
        if (size === 0) throw new DownloadError('EMPTY', 'The server sent an empty file.');
        return {
            buffer: Buffer.concat(chunks, size),
            contentType: res.headers['content-type'] || '',
            contentDisposition: res.headers['content-disposition'] || '',
            finalUrl: url.href,
        };
    }
    throw new DownloadError('TOO_MANY_REDIRECTS', `The link redirected more than ${MAX_REDIRECTS} times.`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function explain(err) {
    if (err instanceof DownloadError) return err;
    if (err.code === 'PRIVATE_ADDRESS' || err.code === 'BAD_URL') return new DownloadError(err.code, err.message);
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return new DownloadError('TIMEOUT', 'The download took too long.', { retry: true });
    if (err.code === 'ENOTFOUND') return new DownloadError('DNS', 'The website address could not be found.');
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(err.code || '')) return new DownloadError('CERTIFICATE', 'The website has an invalid security certificate.');
    return new DownloadError('NETWORK', `Connection problem: ${err.code || err.message}`, { retry: true });
}

export async function download(url, { maxBytes, timeoutMs = 60_000, retries = 2, allowPrivate = false, backoffMs = 1500 } = {}) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await once(url, { maxBytes, allowPrivate, signal: AbortSignal.timeout(timeoutMs) });
        } catch (raw) {
            const err = explain(raw);
            if (!err.retry || attempt >= retries) throw err;
            await sleep(err.retryAfterMs || backoffMs * (attempt + 1));
        }
    }
}

/** At most `limit` downloads from one website at a time, so one site is never hammered. */
export function hostLimiter(limit) {
    const hosts = new Map();
    return async (url, task) => {
        const host = new URL(url).host;
        const state = hosts.get(host) || { active: 0, queue: [] };
        hosts.set(host, state);
        if (state.active >= limit) await new Promise((r) => state.queue.push(r));
        else state.active++;
        try {
            return await task();
        } finally {
            const next = state.queue.shift();
            if (next) next();
            else state.active--;
        }
    };
}
