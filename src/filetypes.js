// Works out what a downloaded file really is, from its first bytes, the server's header and the link.

export const CATEGORIES = ['image', 'document', 'video', 'audio', 'archive', 'other'];

const TYPES = [
    // [extension, MIME type, category]
    ['jpg', 'image/jpeg', 'image'], ['png', 'image/png', 'image'], ['gif', 'image/gif', 'image'],
    ['webp', 'image/webp', 'image'], ['avif', 'image/avif', 'image'], ['heic', 'image/heic', 'image'],
    ['svg', 'image/svg+xml', 'image'], ['bmp', 'image/bmp', 'image'], ['tif', 'image/tiff', 'image'], ['ico', 'image/x-icon', 'image'],
    ['pdf', 'application/pdf', 'document'], ['doc', 'application/msword', 'document'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document'],
    ['xls', 'application/vnd.ms-excel', 'document'],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'document'],
    ['ppt', 'application/vnd.ms-powerpoint', 'document'],
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'document'],
    ['odt', 'application/vnd.oasis.opendocument.text', 'document'], ['rtf', 'application/rtf', 'document'],
    ['epub', 'application/epub+zip', 'document'], ['csv', 'text/csv', 'document'], ['txt', 'text/plain', 'document'],
    ['json', 'application/json', 'document'], ['xml', 'application/xml', 'document'],
    ['mp4', 'video/mp4', 'video'], ['mov', 'video/quicktime', 'video'], ['webm', 'video/webm', 'video'],
    ['mkv', 'video/x-matroska', 'video'], ['avi', 'video/x-msvideo', 'video'],
    ['mp3', 'audio/mpeg', 'audio'], ['m4a', 'audio/mp4', 'audio'], ['wav', 'audio/wav', 'audio'],
    ['ogg', 'audio/ogg', 'audio'], ['flac', 'audio/flac', 'audio'],
    ['zip', 'application/zip', 'archive'], ['gz', 'application/gzip', 'archive'], ['rar', 'application/vnd.rar', 'archive'],
    ['7z', 'application/x-7z-compressed', 'archive'], ['tar', 'application/x-tar', 'archive'],
];

const byExt = new Map(TYPES.map(([ext, mime, category]) => [ext, { ext, mime, category }]));
const byMime = new Map(TYPES.map(([ext]) => [byExt.get(ext).mime, byExt.get(ext)]));
const ALIASES = { jpeg: 'jpg', tiff: 'tif', htm: 'html' };
const MIME_ALIASES = { 'image/jpg': 'image/jpeg', 'text/xml': 'application/xml', 'audio/mp3': 'audio/mpeg', 'audio/x-wav': 'audio/wav', 'application/x-zip-compressed': 'application/zip', 'image/vnd.microsoft.icon': 'image/x-icon' };

export function extensionOf(pathname) {
    const match = /\.([A-Za-z0-9]{1,5})$/.exec(pathname || '');
    if (!match) return '';
    const ext = match[1].toLowerCase();
    return ALIASES[ext] || ext;
}

export const isKnownExtension = (ext) => byExt.has(ext);

function sniff(buffer) {
    const ascii = (start, end) => buffer.toString('latin1', start, end);
    const starts = (...bytes) => bytes.every((b, i) => buffer[i] === b);
    if (starts(0xff, 0xd8, 0xff)) return 'jpg';
    if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
    if (ascii(0, 4) === 'GIF8') return 'gif';
    if (ascii(0, 4) === 'RIFF') return { WEBP: 'webp', 'WAVE': 'wav', 'AVI ': 'avi' }[ascii(8, 12)] || '';
    if (ascii(0, 5) === '%PDF-') return 'pdf';
    if (ascii(4, 8) === 'ftyp') {
        const brand = ascii(8, 12);
        if (/^avi[fs]/.test(brand)) return 'avif';
        if (/^(hei[cx]|mif1)/.test(brand)) return 'heic';
        if (brand.startsWith('qt')) return 'mov';
        if (brand.startsWith('M4A')) return 'm4a';
        return 'mp4';
    }
    if (starts(0x49, 0x49, 0x2a, 0x00) || starts(0x4d, 0x4d, 0x00, 0x2a)) return 'tif';
    if (ascii(0, 3) === 'ID3') return 'mp3';
    if (ascii(0, 4) === 'OggS') return 'ogg';
    if (ascii(0, 4) === 'fLaC') return 'flac';
    if (starts(0x1f, 0x8b)) return 'gz';
    if (ascii(0, 4) === 'Rar!') return 'rar';
    if (starts(0x37, 0x7a, 0xbc, 0xaf)) return '7z';
    return '';
}

const looksLikeHtml = (buffer) => /^﻿?\s*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html|head|body)[\s>]/i.test(buffer.toString('utf8', 0, 1024));

/**
 * @returns {{ext: string, mime: string, category: string} | {isPage: true}}
 * `isPage` means the link answered with a web page (often an error or login page), not a file.
 */
export function identify(buffer, contentType, pathname) {
    const header = String(contentType || '').split(';')[0].trim().toLowerCase();
    const urlExt = extensionOf(pathname);
    const sniffed = sniff(buffer);
    if (sniffed) return byExt.get(sniffed);
    if (looksLikeHtml(buffer)) return { isPage: true };
    const fromHeader = byMime.get(MIME_ALIASES[header] || header);
    // ZIP-based office files all start like a ZIP; the link or header says which one it is.
    if (buffer.toString('latin1', 0, 2) === 'PK') {
        const known = byExt.get(urlExt);
        if (known && ['docx', 'xlsx', 'pptx', 'odt', 'epub'].includes(known.ext)) return known;
        return fromHeader && fromHeader.mime !== 'application/zip' ? fromHeader : byExt.get('zip');
    }
    if (header === 'text/html' || header === 'application/xhtml+xml') return { isPage: true };
    if (byExt.has(urlExt) && (!fromHeader || fromHeader.ext === 'txt')) return byExt.get(urlExt);
    if (fromHeader) return fromHeader;
    return { ext: urlExt, mime: header || 'application/octet-stream', category: 'other' };
}
