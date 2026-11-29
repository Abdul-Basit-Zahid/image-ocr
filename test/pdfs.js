// Builds small PDF files for the tests, so no outside files are needed.
import sharp from 'sharp';

const escape = (text) => text.replace(/[\\()]/g, '\\$&');

/**
 * Each page is {lines: string[]} (real PDF text, as a word processor makes it),
 * {image: Buffer} (a picture filling the page, as a scanner makes it), or {} (empty).
 * A page may have both, and its own {width, height} in points. The default is A4.
 */
export async function makePdf(pages, { encrypted = false } = {}) {
    const objects = [null, null, null]; // 1 catalog, 2 page list, 3 font
    // push() returns the new length, which is the number of the object just added.
    const add = (body) => objects.push(body);
    const stream = (dictionary, data) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]);
    const kids = [];
    for (const page of pages) {
        const width = page.width || 595;
        const height = page.height || 842;
        let content = '';
        let resources = '/Font << /F1 3 0 R >>';
        let textTop = height - 70;
        if (page.image) {
            const { data, info } = await sharp(page.image).flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
            const image = add(stream(`/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, data));
            // The picture keeps its shape and sits at the top of the page.
            const drawn = Math.min(height, (width * info.height) / info.width);
            content += `q ${width} 0 0 ${drawn} 0 ${height - drawn} cm /Im0 Do Q\n`;
            resources += ` /XObject << /Im0 ${image} 0 R >>`;
            textTop = height - drawn - 40;
        }
        for (const [i, line] of (page.lines || []).entries()) content += `BT /F1 11 Tf 56 ${textTop - i * 20} Td (${escape(line)}) Tj ET\n`;
        const contents = add(stream('', Buffer.from(content, 'latin1')));
        kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << ${resources} >> /Contents ${contents} 0 R >>`));
    }
    objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((n) => `${n} 0 R`).join(' ')}] >>`;
    objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    // A password check that no password passes: what a locked file looks like to a reader.
    let lock = '';
    if (encrypted) {
        const number = add(`<< /Filter /Standard /V 1 /R 2 /O <${'a1'.repeat(32)}> /U <${'b2'.repeat(32)}> /P -4 >>`);
        lock = ` /Encrypt ${number} 0 R /ID [<${'0f'.repeat(16)}> <${'0f'.repeat(16)}>]`;
    }

    const parts = [Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    let length = parts[0].length;
    const offsets = [];
    objects.forEach((body, i) => {
        offsets.push(length);
        const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n')]);
        parts.push(part);
        length += part.length;
    });
    const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${lock} >>\nstartxref\n${length}\n%%EOF\n`));
    return Buffer.concat(parts);
}
