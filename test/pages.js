// Pictures with known text, drawn on this computer for the tests.
import sharp from 'sharp';

export const LETTER = [
    'Quarterly Delivery Report',
    'Our warehouse shipped 4,827 parcels between 3 March and 28 May.',
    'Most orders arrived within two working days, although heavy',
    'items such as desks and shelving sometimes took a full week.',
    'Customers reported 19 damaged boxes, down from 46 last year.',
    'Please send questions to orders@example.com before Friday.',
    'Reference: INV-2093-B7   Total due: $1,254.60 (incl. 17% tax)',
    'The next review meeting is planned for the second Monday of July.',
];
export const RECEIPT = [
    'CORNER MARKET', 'Apples 1kg          3.49', 'Brown bread         2.15', 'Olive oil 500ml     8.99', 'Eggs x12            4.25',
    'SUBTOTAL           18.88', 'TAX 8%              1.51', 'TOTAL              20.39', 'VISA APPROVED   08/11/2026',
];
export const SAMPLE_TEXT = [
    'Green Valley Library',
    'Opening hours: Monday to Friday, 9:00 to 17:30.',
    'Saturday: 10:00 to 14:00. Closed on Sunday.',
    'Late return fee: $0.25 per day (maximum $8.00).',
    'Reference code: LIB-4072-QX',
];
export const COLUMNS = [
    ['The harbour office opens', 'at seven each morning.', 'Visitors sign the book', 'beside the front door.', 'Boats leave every hour', 'until late afternoon.'],
    ['Tickets cost twelve', 'dollars for adults and', 'six dollars for children.', 'Dogs travel free when', 'they are kept on a lead.', 'No bicycles are allowed.'],
];

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (width, height, body, paper = '#fff') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${paper}"/>${body}</svg>`);
const text = (value, x, y, size, font, ink) => `<text xml:space="preserve" x="${x}" y="${y}" font-family="${font}" font-size="${size}" fill="${ink}">${escape(value)}</text>`;

export function page(lines, { size = 28, width = 1100, font = 'Arial', ink = '#111', paper = '#fff' } = {}) {
    const gap = size * 1.7;
    const body = lines.map((line, i) => text(line, size * 1.5, Math.round(gap * (i + 1.5)), size, font, ink)).join('');
    return sharp(svg(width, Math.round(gap * (lines.length + 2)), body, paper)).png().toBuffer();
}

export function twoColumns() {
    const body = COLUMNS.map((lines, c) => lines.map((line, i) => text(line, 40 + c * 520, 60 + i * 42, 24, 'Arial', '#111')).join('')).join('');
    return sharp(svg(1000, 340, body)).png().toBuffer();
}

/** A picture with shapes and shading but no writing. */
export function noWriting() {
    const shapes = '<defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#2b6cb0"/><stop offset="1" stop-color="#f6ad55"/></linearGradient></defs>'
        + '<rect width="800" height="600" fill="url(#g)"/><circle cx="220" cy="210" r="120" fill="#fefcbf"/><path d="M0 600 L260 330 L420 480 L600 260 L800 470 L800 600 Z" fill="#22543d"/>'
        + Array.from({ length: 40 }, (_, i) => `<line x1="${i * 21}" y1="560" x2="${i * 21 + 6}" y2="${520 - (i % 7) * 6}" stroke="#1a202c" stroke-width="3"/>`).join('');
    return sharp(svg(800, 600, shapes)).png().toBuffer();
}

/** A page lying on a darker desk, with a shadow over its right half. */
export async function shadowedPhoto(lines) {
    const sheet = await page(lines);
    const { width, height } = await sharp(sheet).metadata();
    const full = { width: width + 400, height: height + 600 };
    const desk = await sharp({ create: { ...full, channels: 3, background: '#6b5440' } }).composite([{ input: sheet, left: 200, top: 300 }]).png().toBuffer();
    const shadow = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${full.width}" height="${full.height}"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="0.25"><stop offset="0.4" stop-color="#000" stop-opacity="0"/><stop offset="0.52" stop-color="#000" stop-opacity="0.6"/><stop offset="1" stop-color="#000" stop-opacity="0.65"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/></svg>`);
    return sharp(desk).composite([{ input: shadow }]).png().toBuffer();
}

/**
 * A page on a desk, photographed in poor light: grey paper, weak contrast and grain. The grain is the same every time.
 * Adding the heavy shadow above on top of this made half the page nearly black, and most of that half is lost
 * while the engine still reports high confidence. The README says so.
 */
export async function dimGrainyPhoto(lines) {
    const sheet = await page(lines);
    const { width, height } = await sharp(sheet).metadata();
    const desk = await sharp({ create: { width: width + 400, height: height + 600, channels: 3, background: '#6b5440' } }).composite([{ input: sheet, left: 200, top: 300 }]).png().toBuffer();
    const photo = await sharp(desk).greyscale().linear(0.42, 4).raw().toBuffer({ resolveWithObject: true });
    let seed = 99;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < photo.data.length; i++) photo.data[i] = Math.max(0, Math.min(255, Math.round(photo.data[i] + (random() + random() + random() - 1.5) * 18)));
    return sharp(photo.data, { raw: photo.info }).png().toBuffer();
}

/** Black text on white under a dark banner with white text, like many web pages. */
export async function bannerPage(title, lines) {
    const body = await page(lines);
    const { width, height } = await sharp(body).metadata();
    const banner = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="150"><rect width="100%" height="100%" fill="#14233a"/><text x="42" y="95" font-family="Arial" font-size="40" fill="#fff">${title}</text></svg>`);
    return sharp({ create: { width, height: height + 150, channels: 3, background: '#ffffff' } }).composite([{ input: banner, left: 0, top: 0 }, { input: body, left: 0, top: 150 }]).png().toBuffer();
}

function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        row = next;
    }
    return row[b.length];
}
const oneLine = (value) => value.replace(/\s+/g, ' ').trim();
/** Share of characters that are right, in percent, ignoring how spaces and line breaks fall. */
export const accuracy = (lines, got) => Math.max(0, 1 - distance(oneLine(lines.join(' ')), oneLine(got)) / oneLine(lines.join(' ')).length) * 100;
