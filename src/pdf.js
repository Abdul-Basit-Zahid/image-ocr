// Reads PDF pages: the text stored in the file where it can be trusted, otherwise a picture of the page.

import { PDFiumLibrary } from '@hyzyla/pdfium';
import sharp from 'sharp';
import { ImageError, verdict } from './ocr.js';

/** Resolution for turning a page into a picture. 200 and 300 mixed up columns on a test page that 150 read well. */
const DPI = 150;
const MAX_SIDE_PX = 3500;
/** A page with less stored text than this is also read from its picture, in case the rest is in a scan or drawing. */
const LITTLE_TEXT = 100;
/** The same for a page that holds pictures, which may carry more text than was typed on the page. */
const LITTLE_TEXT_WITH_PICTURES = 1500;

let library;

export async function openPdf(buffer) {
    library ??= await PDFiumLibrary.init();
    let document;
    try {
        document = await library.loadDocument(buffer);
    } catch (err) {
        if (/password/i.test(err.message)) throw new ImageError('PDF_PASSWORD', 'The PDF is locked with a password.');
        throw new ImageError('PDF_UNREADABLE', 'The PDF is damaged or isn\'t really a PDF.');
    }
    const pageCount = document.getPageCount();
    if (!pageCount) {
        document.destroy();
        throw new ImageError('PDF_UNREADABLE', 'The PDF has no pages.');
    }
    return {
        pageCount,
        /** @param {number} number starts at 1 */
        page(number) {
            const page = attempt(() => document.getPage(number - 1));
            return {
                storedText: () => attempt(() => page.getText()),
                hasPictures: () => attempt(() => {
                    for (const object of page.objects()) if (object.type === 'image' || object.type === 'form') return true;
                    return false;
                }),
                async picture() {
                    const { originalWidth, originalHeight } = page.getOriginalSize();
                    const longest = Math.max(originalWidth, originalHeight, 1);
                    let rendered;
                    try {
                        rendered = await page.render({ scale: Math.min(DPI / 72, MAX_SIDE_PX / longest), colorSpace: 'Gray', render: async ({ data }) => data });
                    } catch (err) {
                        throw new ImageError('PDF_PAGE', `This page couldn't be drawn: ${err.message.split('\n')[0]}`);
                    }
                    const { data, width, height } = rendered;
                    const png = await sharp(Buffer.from(data), { raw: { width, height, channels: data.length / (width * height) } }).png({ compressionLevel: 1 }).toBuffer();
                    return { png, width, height };
                },
                close: () => page.close(),
            };
        },
        close: () => document.destroy(),
    };
}

function attempt(task) {
    try {
        return task();
    } catch (err) {
        throw new ImageError('PDF_PAGE', `This page couldn't be opened: ${err.message.split('\n')[0]}`);
    }
}

const letters = (text) => (text.match(/[\p{L}\p{N}]/gu) || []).length;

export function cleanText(raw) {
    return raw
        .replace(/\r\n?/g, '\n')
        .replace(/\u0002/g, '-') // how the engine marks a word split at the end of a line
        .replace(/[\u0000-\u0008\u000b-\u001f￾￿]/g, '')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** Some PDFs store symbols that don't stand for the letters you see. */
export function looksGarbled(raw) {
    const visible = raw.replace(/\s/g, '');
    if (!visible) return false;
    const broken = (visible.match(/[\u0000-\u0001\u0003-\u0008\u000e-\u001f�\p{Co}]/gu) || []).length;
    return broken / visible.length > 0.05 || letters(visible) / visible.length < 0.4;
}

/**
 * @param {'auto' | 'ocr'} mode "ocr" ignores the stored text
 * @returns {Promise<{status: string, method: 'pdf-text' | 'ocr', text: string, words: number, confidence?: number, used?: string, width?: number, height?: number, preferred?: boolean}>}
 */
export async function readPdfPage(page, reader, { layout, mode }) {
    const raw = mode === 'ocr' ? '' : page.storedText();
    const stored = cleanText(raw);
    const usable = letters(stored) >= 2 && !looksGarbled(raw);
    const fromFile = () => ({ status: 'read', method: 'pdf-text', text: stored, words: stored.split(/\s+/).length });
    if (usable && letters(stored) >= LITTLE_TEXT && (letters(stored) >= LITTLE_TEXT_WITH_PICTURES || !page.hasPictures())) return fromFile();

    const picture = await page.picture();
    const result = await reader.read(picture, layout);
    const status = verdict(result);
    // The stored text is exact, so it wins unless the picture clearly holds more.
    if (usable && (status !== 'read' || letters(result.text) <= letters(stored) * 1.5 + 20)) return fromFile();
    return {
        status, method: 'ocr', text: result.text, words: result.words, confidence: result.confidence, used: result.used,
        width: picture.width, height: picture.height, preferred: usable,
    };
}
