// Finds the file links inside scraper results, however deeply they are nested.

import { extensionOf, isKnownExtension } from './filetypes.js';

// Field names that usually hold a file. Matched against whole words of the field name
// ("mainImage" -> "main", "image"), so "profile" does not count as "file".
const FILE_WORDS = new Set(['image', 'images', 'img', 'imgs', 'photo', 'photos', 'picture', 'pictures', 'pic', 'pics', 'thumbnail', 'thumbnails', 'thumb', 'thumbs', 'avatar', 'logo', 'media', 'file', 'files', 'pdf', 'pdfs', 'document', 'documents', 'download', 'downloads', 'attachment', 'attachments', 'video', 'videos', 'audio', 'cover', 'poster', 'gallery', 'screenshot', 'brochure']);
const PAGE_EXTENSIONS = new Set(['html', 'php', 'asp', 'aspx', 'jsp']);
const MAX_DEPTH = 8;

const words = (key) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
const namesAFile = (keys) => keys.some((key) => words(key).some((w) => FILE_WORDS.has(w)));

export function toUrl(value) {
    if (typeof value !== 'string') return null;
    let text = value.trim();
    if (text.startsWith('//')) text = `https:${text}`;
    if (!/^https?:\/\/\S+$/i.test(text)) return null;
    try {
        const url = new URL(text);
        url.hash = '';
        return url.href;
    } catch {
        return null;
    }
}

function walk(value, keys, visit, depth = 0) {
    if (depth > MAX_DEPTH) return;
    if (typeof value === 'string') visit(value, keys);
    else if (Array.isArray(value)) for (const v of value) walk(v, keys, visit, depth + 1);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, [...keys, k], visit, depth + 1);
}

/** Reads "a.b.c" from an item. Lists along the way are looked into, so "variants.image" works. */
export function valuesAt(item, path) {
    let values = [item];
    for (const part of String(path).split('.')) {
        values = values.flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => (v && typeof v === 'object' ? v[part] : undefined)).filter((v) => v !== undefined && v !== null);
    }
    return values;
}

/** @returns {{url: string, field: string}[]} file links in one dataset item, in order, without repeats. */
export function findFileLinks(item, fields = []) {
    const found = new Map();
    const add = (url, field) => {
        if (url && !found.has(url)) found.set(url, { url, field });
    };
    if (fields.length) {
        for (const field of fields) {
            for (const value of valuesAt(item, field)) walk(value, [], (text) => add(toUrl(text), field));
        }
    } else {
        walk(item, [], (text, keys) => {
            const url = toUrl(text);
            if (!url) return;
            const ext = extensionOf(new URL(url).pathname);
            if (isKnownExtension(ext) || (!PAGE_EXTENSIONS.has(ext) && namesAFile(keys))) add(url, keys.join('.'));
        });
    }
    return [...found.values()];
}

/**
 * One job per different link. A link that appears several times is downloaded (and charged) once.
 * `entries` are {url, item, itemIndex, field}.
 */
export function buildJobs(entries, maxFiles = 0) {
    const jobs = new Map();
    let repeats = 0;
    for (const entry of entries) {
        if (jobs.has(entry.url)) repeats++;
        else jobs.set(entry.url, entry);
    }
    let list = [...jobs.values()];
    if (maxFiles > 0) list = list.slice(0, maxFiles);
    const perItem = new Map();
    list.forEach((job, i) => {
        job.n = i + 1;
        const key = job.itemIndex ?? -1;
        perItem.set(key, (perItem.get(key) || 0) + 1);
        job.nInItem = perItem.get(key);
    });
    return { jobs: list, repeats };
}
