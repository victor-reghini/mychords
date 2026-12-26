/**
 * PdfImporter.js
 * Lê o PDF de uma cifra (o "Baixar PDF" / "Imprimir" do Cifra Club) direto no
 * navegador, sem enviar o arquivo para nenhum servidor.
 *
 * O corpo da cifra usa fonte de largura fixa. Por isso a coluna de cada acorde
 * é recuperada a partir da posição x do texto na página.
 */

import { parseChordSheet, getUniqueChords } from './ChordSheetParser.js';
import { isChord } from '../theory/ChordSymbol.js';

const PDFJS_URL = new URL('../../vendor/pdfjs/pdf.min.js', import.meta.url).href;
const PDFJS_WORKER_URL = new URL('../../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;

const KEY_PATTERN = /(?:^|\s)([A-G][#b]?m?)(?=[\s).,]|$)/g;

// O pdf.js é grande (cerca de 1,9 MB): só é baixado na primeira importação
let pdfjsPromise = null;
function loadPdfJs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import(PDFJS_URL).then(pdfjs => {
            pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
            return pdfjs;
        }).catch(err => {
            pdfjsPromise = null;
            throw err;
        });
    }
    return pdfjsPromise;
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

/** Agrupa os trechos de texto de uma página em linhas, de cima para baixo. */
function groupIntoLines(items) {
    const lines = [];
    [...items].sort((a, b) => b.y - a.y).forEach(item => {
        const line = lines[lines.length - 1];
        if (line && Math.abs(line.y - item.y) < 3) line.items.push(item);
        else lines.push({ y: item.y, items: [item] });
    });
    lines.forEach(line => line.items.sort((a, b) => a.x - b.x));
    return lines;
}

/** Texto do cabeçalho (fonte proporcional): espaço onde houver um vão visível. */
function joinByGaps(items) {
    return items.reduce((text, item, i) => {
        const previous = items[i - 1];
        const hasGap = previous && item.x - (previous.x + previous.width) > item.height * 0.12;
        return text + (hasGap ? ' ' : '') + item.str;
    }, '').trim();
}

/** Texto do corpo (fonte de largura fixa): cada trecho na sua coluna original. */
function joinByColumns(items, left, charWidth) {
    return items.reduce((text, item) => {
        const column = Math.round((item.x - left) / charWidth);
        return text.padEnd(column) + item.str;
    }, '');
}

function readHeader(lines) {
    const header = { title: '', artist: '', composer: '', key: '', capo: '' };
    let bodyStart = 0;
    const plain = [];

    for (let i = 0; i < lines.length; i++) {
        const text = joinByGaps(lines[i].items);
        const composer = /^Composi[cç][aã]o(?:\s+de)?:\s*(.+)$/i.exec(text);
        const key = /^Tom:\s*(.*)$/i.exec(text);
        const capo = /^Capo(?:traste)?\b\D*(\d+)/i.exec(text);

        if (composer) header.composer = composer[1];
        else if (key) {
            // "Tom: G (forma dos acordes no tom de E)": vale o tom em que a cifra está escrita
            const keys = [...key[1].matchAll(KEY_PATTERN)].map(m => m[1]);
            header.key = (/forma|acordes/i.test(key[1]) ? keys[keys.length - 1] : keys[0]) || '';
        } else if (capo) header.capo = capo[1];
        else if (!/^Afina[cç][aã]o:/i.test(text)) {
            if (!bodyStart) plain.push({ text, height: Math.max(...lines[i].items.map(it => it.height)) });
            else break;
            continue;
        }
        if (!composer) bodyStart = i + 1;
    }

    if (!bodyStart) return { ...header, bodyStart: 0 };

    // O título é a maior linha do topo; o artista vem logo abaixo
    const titleIndex = plain.reduce((best, line, i) => (line.height > plain[best].height ? i : best), 0);
    header.title = plain[titleIndex]?.text || '';
    header.artist = plain[titleIndex + 1]?.text || '';
    return { ...header, bodyStart };
}

/** "Artista - Música - Cifra Club.pdf" -> { artist, title } */
function readFileName(fileName) {
    const parts = fileName
        .replace(/\.pdf$/i, '')
        .replace(/_/g, ' ')
        .split(/\s+-\s+/)
        .map(part => part.trim())
        .filter(part => part && !/^cifra ?club$/i.test(part));
    return parts.length > 1
        ? { artist: parts[0], title: parts.slice(1).join(' - ') }
        : { artist: '', title: parts[0] || 'Cifra sem título' };
}

/**
 * Monta a cifra a partir dos trechos de texto posicionados.
 * @param {Array<Array<{str, x, y, width, height}>>} pages
 */
export function buildSongFromPages(pages, fileName = '') {
    const cleanPages = pages.map(items => items
        .filter(item => item.str.trim())
        .map(item => ({ ...item, str: item.str.normalize('NFC') })));

    const ratios = cleanPages.flat().filter(i => i.str.length > 2).map(i => i.width / i.str.length);
    if (!ratios.length) {
        throw new Error('o PDF não tem texto selecionável (parece ser uma imagem)');
    }
    const charWidth = median(ratios);
    const isFixedWidth = (item) => Math.abs(item.width / item.str.length - charWidth) < charWidth * 0.02;
    const hasFixedFont = ratios.filter(r => Math.abs(r - charWidth) < charWidth * 0.02).length > ratios.length * 0.6;

    const pageLines = cleanPages.map(groupIntoLines);
    const firstPage = pageLines.findIndex(lines => lines.length);
    const { bodyStart, ...header } = readHeader(pageLines[firstPage]);
    pageLines[firstPage] = pageLines[firstPage].slice(bodyStart);

    // Fora da fonte da cifra só há rodapé do navegador e números de casa dos diagramas
    const body = pageLines.map(lines => lines
        .map(line => ({ ...line, items: hasFixedFont ? line.items.filter(isFixedWidth) : line.items }))
        .filter(line => line.items.length));

    const bodyItems = body.flat().flatMap(line => line.items);
    if (!bodyItems.length) throw new Error('nenhuma cifra encontrada no arquivo');
    const left = Math.min(...bodyItems.map(item => item.x));
    const gaps = body.flatMap(lines => lines.slice(1).map((line, i) => lines[i].y - line.y));
    const lineHeight = gaps.length ? median(gaps) : 0;

    const isOffGrid = (item) => {
        const column = (item.x - left) / charWidth;
        return Math.abs(column - Math.round(column)) > 0.05;
    };
    // Os diagramas do fim do PDF têm só nomes de acordes, fora da grade de colunas
    const isDiagramRow = (line) => hasFixedFont
        && line.items.some(isOffGrid)
        && line.items.every(item => isChord(item.str.trim()));

    const output = [];
    readBody:
    for (const lines of body) {
        for (let i = 0; i < lines.length; i++) {
            if (isDiagramRow(lines[i])) break readBody;
            if (i > 0 && lines[i - 1].y - lines[i].y > lineHeight * 1.5) output.push('');
            output.push(joinByColumns(lines[i].items, left, charWidth));
        }
    }

    const content = output.join('\n').trimEnd();
    if (!getUniqueChords(parseChordSheet(content)).length) {
        throw new Error('nenhum acorde encontrado no arquivo');
    }

    const fromName = readFileName(fileName);
    return {
        ...header,
        title: header.title || fromName.title,
        artist: header.artist || fromName.artist,
        content
    };
}

/** @param {File} file */
export async function importPdf(file) {
    const pdfjs = await loadPdfJs();
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
    try {
        const pdf = await task.promise;
        const pages = [];
        for (let number = 1; number <= pdf.numPages; number++) {
            const page = await pdf.getPage(number);
            const { items } = await page.getTextContent();
            pages.push(items.filter(item => item.str).map(item => ({
                str: item.str,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width,
                height: Math.abs(item.transform[3])
            })));
        }
        return buildSongFromPages(pages, file.name);
    } catch (err) {
        if (err.name === 'InvalidPDFException') throw new Error('o arquivo não é um PDF válido');
        if (err.name === 'PasswordException') throw new Error('o PDF está protegido por senha');
        throw err;
    } finally {
        task.destroy();
    }
}
