// Reads the English text in one image with the Tesseract engine.

import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { createWorker, OEM } from 'tesseract.js';
import { studyLight } from './light.js';

const require = createRequire(import.meta.url);
// The language data is part of an installed package, so nothing is fetched while running.
const LANGUAGE_DIR = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');

export const MAX_PIXELS = 40_000_000;
/** Tesseract's page layout modes. "auto" follows columns; "block" keeps each line of a receipt or table together. */
export const LAYOUTS = { auto: '3', block: '6' };
/** Below this confidence another way of reading the picture is tried. */
const RETRY_BELOW = 65;
/** Below this confidence the text is returned but not charged. */
export const CHARGE_FROM = 50;
const ENLARGE_BELOW_PX = 1600;
const SOLID_WORDS = 3;

// One thread per image: several images are already worked on side by side.
sharp.concurrency(1);
sharp.cache(false);

export class ImageError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

/** Turns the picture upright, puts see-through areas on white and removes colour. */
export async function prepare(input) {
    let meta;
    try {
        meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata();
    } catch (err) {
        if (/pixel limit/i.test(err.message)) throw new ImageError('TOO_MANY_PIXELS', `The image is larger than ${MAX_PIXELS / 1e6} megapixels.`);
        throw new ImageError('UNREADABLE', 'This image format can\'t be read, or the file is damaged.');
    }
    if (meta.format === 'svg') throw new ImageError('SVG', 'SVG drawings are not read.');
    // sharp calls both HEIC and AVIF "heif"; the compression inside tells them apart.
    if (meta.format === 'heif' && meta.compression !== 'av1') throw new ImageError('HEIC', 'HEIC photos can\'t be read. Save them as JPEG or PNG first.');
    if (meta.width * meta.height > MAX_PIXELS) throw new ImageError('TOO_MANY_PIXELS', `The image is larger than ${MAX_PIXELS / 1e6} megapixels.`);
    try {
        const { data, info } = await sharp(input, { limitInputPixels: MAX_PIXELS }).autoOrient().flatten({ background: '#ffffff' }).greyscale().png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
        return { png: data, width: info.width, height: info.height, pages: meta.pages || 1 };
    } catch (err) {
        throw new ImageError('PROCESSING', `The image couldn't be opened: ${err.message.split('\n')[0]}`);
    }
}

const allWords = (blocks) => (blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words);

function summarise(data) {
    const words = allWords(data.blocks);
    // Pictures without text often give stray marks. Real words have two or more letters or digits.
    const clear = words.filter((w) => w.confidence >= 60 && /[\p{L}\p{N}]{2,}/u.test(w.text));
    return {
        text: (data.text || '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(),
        confidence: Math.round(data.confidence || 0),
        words: words.length,
        clearWords: clear.length,
        // How much was read well: used to pick between attempts.
        score: clear.reduce((sum, w) => sum + w.confidence, 0),
    };
}

const isWeak = (result) => !result.clearWords || result.confidence < RETRY_BELOW;

/** @returns {'read' | 'low-confidence' | 'no-text'} only "read" is charged. */
export function verdict(result) {
    if (!result.clearWords) return 'no-text';
    return result.confidence >= CHARGE_FROM ? 'read' : 'low-confidence';
}

/** One engine. It reads one picture at a time; make several to use several CPU cores. */
export async function createReader({ timeoutMs = 180_000 } = {}) {
    let engine;
    let mode;
    const start = async () => {
        engine = await createWorker('eng', OEM.LSTM_ONLY, { langPath: LANGUAGE_DIR, gzip: true, cacheMethod: 'none', errorHandler: () => {} });
        mode = undefined;
    };
    await start();

    /** @param {{png: Buffer, evened: boolean}} version */
    const pass = async (version, layout) => {
        // An evened photo also needs Tesseract's "Sauvola" black-and-white step, which judges each spot by its
        // surroundings. It read a dim, grainy test page in full where the usual step read nothing.
        const wanted = { tessedit_pageseg_mode: LAYOUTS[layout], thresholding_method: version.evened ? '2' : '0' };
        if (mode !== JSON.stringify(wanted)) {
            await engine.setParameters(wanted);
            mode = JSON.stringify(wanted);
        }
        let timer;
        const late = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new ImageError('TIMEOUT', 'Reading this image took too long.')), timeoutMs);
        });
        try {
            // rotateAuto straightens small tilts. Without it a 3 degree tilt lost almost the whole page.
            const { data } = await Promise.race([engine.recognize(version.png, { rotateAuto: true }, { text: true, blocks: true }), late]);
            return summarise(data);
        } catch (err) {
            // A stuck or broken engine is replaced, so the next image starts clean.
            await engine.terminate().catch(() => {});
            await start();
            if (err instanceof ImageError) throw err;
            throw new ImageError('PROCESSING', `The image couldn't be read: ${String(err?.message || err).split('\n')[0]}`);
        } finally {
            clearTimeout(timer);
        }
    };

    return {
        /** @param {{png: Buffer, width: number, height: number}} picture */
        async read(picture, layout = 'auto') {
            // Small pictures, such as screenshots, are doubled: the engine needs bigger letters than screens use.
            const enlarged = Math.max(picture.width, picture.height) < ENLARGE_BELOW_PX;
            const image = enlarged
                ? await sharp(picture.png).resize({ width: picture.width * 2, kernel: 'lanczos3' }).png({ compressionLevel: 1 }).toBuffer()
                : picture.png;
            let version = { png: image, evened: false };
            let best = { ...(await pass(version, layout)), tried: [] };
            /** Another attempt. It replaces the best one only if it read more. */
            const attempt = async (name, next, as) => {
                let result;
                try {
                    result = await pass(next, as);
                } catch (err) {
                    if (!(err instanceof ImageError)) throw err;
                    return false; // keep what the earlier attempt read
                }
                best.tried.push(name);
                // Evening the light can turn grain and texture into marks that look like letters. An icon and
                // a flower photo, neither with writing, came back as text that way. So a reading of an evened
                // picture only counts when it is solid.
                if (next.evened && (result.clearWords < SOLID_WORDS || result.confidence < RETRY_BELOW)) return false;
                if (!(result.score > best.score)) return false;
                best = { ...result, tried: best.tried, used: name };
                return true;
            };
            // Unevenly lit pictures are read both ways, even when the first reading seems sure of itself:
            // a half-shadowed page lost half its words while reporting 94 confidence. Reading both ways
            // also keeps light writing on dark areas, which evening out can erase.
            const light = await studyLight(image);
            if (light.uneven) {
                const evened = { png: await light.even(), evened: true };
                if (await attempt('even-light', evened, layout)) version = evened;
                // When neither reading got anywhere, further attempts work from the evened picture.
                else if (!best.clearWords) version = evened;
            }
            // Automatic layout can give up on a strongly tilted page.
            if (isWeak(best) && layout === 'auto') await attempt('one-block', version, 'block');
            if (isWeak(best)) await attempt('upside-down', { ...version, png: await sharp(version.png).rotate(180).png({ compressionLevel: 1 }).toBuffer() }, layout);
            return { ...best, enlarged, evened: version.evened };
        },
        close: () => engine.terminate(),
    };
}
