/**
 * ChordSheetParser.js
 * Transforma o texto de uma cifra em linhas estruturadas.
 * Aceita os dois formatos usuais:
 *   1. acordes na linha de cima da letra (como no Cifra Club);
 *   2. acordes entre colchetes no meio da letra: "[G]Exemplo de [D7]letra".
 *
 * Tipos de linha: 'section' | 'blank' | 'chords' | 'lyrics' | 'tab'.
 * Linhas 'chords' e 'lyrics' têm segments: [{ chord: string|null, text: string }].
 */

import { isChord } from '../theory/ChordSymbol.js';

// Sinais que aparecem em linhas de acordes sem serem acordes: ( ) | % 2x
const CHORD_LINE_MARK = /^(?:[()|%\-–]+|\|\||x\d+|\d+x|\(\d+x\)|\(x\d+\))$/i;
const LABEL = /^(\s*)\[([^\]]+)\]/;
const INLINE_CHORD = /\[([^\]\s]+)\]/g;
const TAB_LINE = /^\s*[A-Ga-g]?[#b]?\s*\|.*-{2,}/;

/** Separa a linha em palavras com a coluna onde cada uma começa. */
function tokenize(line) {
    const tokens = [];
    for (const match of line.matchAll(/\S+/g)) {
        let text = match[0];
        let column = match.index;
        // "(C#m" e "A)" escritos sem espaço: separa o parêntese do acorde
        if (!isChord(text) && !CHORD_LINE_MARK.test(text)) {
            if (text.startsWith('(') && text.length > 1) {
                tokens.push({ text: '(', column });
                text = text.slice(1);
                column += 1;
            }
            if (text.endsWith(')') && !isChord(text) && isChord(text.slice(0, -1))) {
                tokens.push({ text: text.slice(0, -1), column });
                column += text.length - 1;
                text = ')';
            }
        }
        tokens.push({ text, column });
    }
    return tokens;
}

/** Retorna os acordes com suas colunas, ou null se a linha não for só de acordes. */
function readChordLine(line) {
    const tokens = tokenize(line);
    const onlyChords = tokens.every(t => isChord(t.text) || CHORD_LINE_MARK.test(t.text));
    return onlyChords && tokens.some(t => isChord(t.text)) ? tokens : null;
}

function hasInlineChords(line) {
    return [...line.matchAll(INLINE_CHORD)].some(m => isChord(m[1]));
}

const collapseSpaces = (text) => text.replace(/\s+/g, ' ');

/** Junta a linha de acordes com a letra logo abaixo, respeitando as colunas. */
function mergeChordsAndLyrics(tokens, lyrics) {
    const segments = [];
    if (tokens[0].column > 0) {
        segments.push({ chord: null, text: lyrics.slice(0, tokens[0].column) });
    }
    tokens.forEach((token, i) => {
        const end = i + 1 < tokens.length ? tokens[i + 1].column : undefined;
        let text = lyrics.slice(token.column, end);
        // Acorde sobre o espaço entre duas palavras pertence à palavra seguinte.
        // Vãos maiores ficam: indicam que o acorde soa antes de a letra entrar.
        if (/^ \S/.test(text)) {
            text = text.slice(1);
            if (segments.length) segments[segments.length - 1].text += ' ';
        }
        segments.push({ chord: token.text, text });
    });
    return segments
        .map(s => ({ chord: s.chord, text: collapseSpaces(s.text) }))
        .filter(s => s.chord || s.text.trim());
}

function parseInline(line) {
    const segments = [];
    let chord = null;
    let start = 0;
    for (const match of line.matchAll(INLINE_CHORD)) {
        if (!isChord(match[1])) continue;
        const text = line.slice(start, match.index);
        if (chord || text) segments.push({ chord, text });
        chord = match[1];
        start = match.index + match[0].length;
    }
    segments.push({ chord, text: line.slice(start) });
    return segments;
}

export function parseChordSheet(content) {
    const rawLines = content.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const lines = [];

    for (let i = 0; i < rawLines.length; i++) {
        let line = rawLines[i].trimEnd();

        if (!line.trim()) {
            if (lines.length && lines[lines.length - 1].type !== 'blank') lines.push({ type: 'blank' });
            continue;
        }
        if (TAB_LINE.test(line)) {
            lines.push({ type: 'tab', text: line });
            continue;
        }

        const label = LABEL.exec(line);
        if (label && !isChord(label[2])) {
            lines.push({ type: 'section', label: label[2].trim() });
            // Mantém as colunas do que vier depois do rótulo: "[Intro] C  G"
            line = ' '.repeat(label[0].length) + line.slice(label[0].length);
            if (!line.trim()) continue;
        }

        if (hasInlineChords(line)) {
            lines.push({ type: 'lyrics', segments: parseInline(line.trimStart()) });
            continue;
        }

        const chordTokens = readChordLine(line);
        if (!chordTokens) {
            lines.push({ type: 'lyrics', segments: [{ chord: null, text: collapseSpaces(line.trim()) }] });
            continue;
        }

        const next = (rawLines[i + 1] || '').trimEnd();
        const nextIsLyrics = next.trim() && !readChordLine(next) && !LABEL.test(next) && !TAB_LINE.test(next);
        if (nextIsLyrics) {
            lines.push({ type: 'lyrics', segments: mergeChordsAndLyrics(chordTokens, next) });
            i++;
        } else {
            lines.push({ type: 'chords', segments: chordTokens.map(t => ({ chord: t.text, text: '' })) });
        }
    }

    while (lines.length && lines[lines.length - 1].type === 'blank') lines.pop();
    return lines;
}

/** Acordes diferentes da cifra, na ordem em que aparecem. */
export function getUniqueChords(lines) {
    const chords = lines
        .flatMap(line => line.segments || [])
        .map(segment => segment.chord)
        .filter(chord => chord && isChord(chord));
    return [...new Set(chords)];
}
