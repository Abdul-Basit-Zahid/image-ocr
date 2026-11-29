// Photos of paper have shadows, lamps and desks around the page. These steps even the light out.

import sharp from 'sharp';

/** Above this the background brightness differs enough that a second, evened reading is worth making. */
const UNEVEN_FROM = 0.3;

/**
 * Estimates the brightness behind the text: a small copy with the letters filtered away.
 * @returns {Promise<{uneven: boolean, even: () => Promise<Buffer>}>}
 */
export async function studyLight(png) {
    const meta = await sharp(png).metadata();
    const small = await sharp(png).extractChannel(0)
        .resize({ width: Math.max(32, Math.round(meta.width / 8)) })
        .median(7)
        .blur(3)
        .raw().toBuffer({ resolveWithObject: true });
    const sorted = Uint8Array.from(small.data).sort();
    const at = (share) => sorted[Math.floor((sorted.length - 1) * share)];
    const spread = (at(0.95) - at(0.05)) / Math.max(1, at(0.95));

    return {
        uneven: spread >= UNEVEN_FROM,
        /** Divides every spot by the brightness around it, so paper becomes white in shadow and light alike. */
        async even() {
            const { data, info } = await sharp(png).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
            const raw = { width: info.width, height: info.height, channels: 1 };
            const light = await sharp(small.data, { raw: { width: small.info.width, height: small.info.height, channels: small.info.channels } })
                .resize({ width: info.width, height: info.height, fit: 'fill' })
                .extractChannel(0)
                .raw().toBuffer();
            const out = Buffer.alloc(data.length);
            for (let i = 0; i < data.length; i++) out[i] = Math.min(255, Math.round((data[i] * 255) / Math.max(light[i], 24)));
            return sharp(out, { raw }).png({ compressionLevel: 1 }).toBuffer();
        },
    };
}
