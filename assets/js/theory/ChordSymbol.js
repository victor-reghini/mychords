/**
 * ChordSymbol.js
 * Leitura e transposição de cifras escritas na notação usada no Brasil
 * (C7M, Bm7(b5), D7(9), E/G#, Fº...).
 * Responsabilidade Única (SRP): texto da cifra <-> teoria, sem DOM.
 */

import { TheoryEngine } from './TheoryEngine.js';
import { CHORD_TYPES } from './ChordsData.js';

const CHORD_PATTERN = /^([A-G])([#b♯♭]?)((?:maj|Maj|min|dim|aug|sus|add|m|M|º|°|ø|\+|-|\d|[#b♯♭](?=\d)|\(|\)|,|\/(?=[#b♯♭]?\d))*)(?:\/([A-G])([#b♯♭]?))?$/;

/**
 * Grafias equivalentes -> id em CHORD_TYPES. As chaves já estão sem parênteses,
 * vírgulas e barras (ver normalizeQuality).
 * Atenção: nas cifras brasileiras "C9" é o acorde com nona adicionada; a nona
 * dominante é escrita "C7(9)" ou "C7/9".
 */
const QUALITY_TO_TYPE = {
    '': 'maj', 'M': 'maj', 'maj': 'maj',
    'm': 'min',
    '°': 'dim', '°7': 'dim7',
    'aug': 'aug', '+': 'aug', '5+': 'aug', '+5': 'aug', '#5': 'aug',
    'sus2': 'sus2', '2': 'sus2',
    'sus4': 'sus4', 'sus': 'sus4', '4': 'sus4',
    '5': '5',
    'maj7': 'maj7', '7M': 'maj7', 'M7': 'maj7', '7+': 'maj7',
    '7': '7',
    'm7': 'm7',
    'm7b5': 'm7b5', 'm75-': 'm7b5', 'm7-5': 'm7b5', 'mb57': 'm7b5', 'ø': 'm7b5', 'ø7': 'm7b5',
    'mmaj7': 'mmaj7', 'm7M': 'mmaj7', 'mM7': 'mmaj7', 'm7+': 'mmaj7',
    '7sus4': '7sus4', '7sus': '7sus4', '74': '7sus4', '47': '7sus4', 'sus47': '7sus4',
    '6': '6', 'm6': 'm6',
    '69': '69', '6add9': '69',
    '9': 'add9', 'add9': 'add9', 'add2': 'add9',
    'm9': 'madd9', 'madd9': 'madd9', 'madd2': 'madd9',
    '79': '9',
    '7M9': 'maj9', 'maj79': 'maj9', 'maj9': 'maj9', 'M79': 'maj9', '9M': 'maj9',
    'm79': 'm9',
    'm711': 'm711', 'm11': 'm711',
    '11': '11', '711': '11', '7911': '11',
    '13': '13', '713': '13', '7913': '13',
    '7b9': '7b9', '79-': '7b9', '7-9': '7b9',
    '7#9': '7sharp9', '79+': '7sharp9', '7+9': '7sharp9',
    '7b5': '7b5', '75-': '7b5', '7-5': '7b5',
    '7#5': '7sharp5', '75+': '7sharp5', '7+5': '7sharp5'
};

// Posição de cada nota natural na linha de quintas (F = -1, C = 0, G = 1 ...).
// Somar 1 é subir uma quinta; um sustenido vale +7 e um bemol, -7.
const NATURAL_FIFTHS = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
const NATURALS_BY_FIFTHS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

// Distância em quintas correspondente a cada intervalo em semitons (0 a 11)
const FIFTHS_BY_INTERVAL = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

function normalizeQuality(quality) {
    return quality
        .replace(/♯/g, '#')
        .replace(/♭/g, 'b')
        .replace(/º|dim/g, '°')
        .replace(/Maj/g, 'maj')
        .replace(/min|^-/g, 'm')
        .replace(/[(),/]/g, '');
}

function hasBalancedParentheses(symbol) {
    return symbol.split('(').length === symbol.split(')').length;
}

function noteToFifths(note) {
    const accidental = note[1] === '#' ? 7 : note[1] === 'b' ? -7 : 0;
    return NATURAL_FIFTHS[note[0]] + accidental;
}

/** Nome da nota, sempre entre Gb e A# (evita E#, Cb e dobrados). */
function fifthsToNote(position) {
    let p = position;
    while (p > 10) p -= 12;
    while (p < -6) p += 12;
    const octave = Math.floor((p + 1) / 7);
    const natural = NATURALS_BY_FIFTHS[(p + 1) - octave * 7];
    return natural + (octave === 1 ? '#' : octave === -1 ? 'b' : '');
}

/** Desloca a posição em voltas de 12 quintas (enarmonia) até cair em [min, min + 11]. */
function wrapFifths(position, min) {
    return min + (((position - min) % 12) + 12) % 12;
}

function toAscii(accidental) {
    return (accidental || '').replace('♯', '#').replace('♭', 'b');
}

/**
 * Interpreta uma cifra. Retorna null quando o texto não é um acorde.
 * `type` é null quando a cifra é válida mas não existe em CHORD_TYPES.
 */
export function parseChord(symbol) {
    const match = CHORD_PATTERN.exec(symbol);
    if (!match || !hasBalancedParentheses(symbol)) return null;

    const [, letter, accidental, quality, bassLetter, bassAccidental] = match;
    const typeId = QUALITY_TO_TYPE[normalizeQuality(quality)];
    return {
        root: letter + toAscii(accidental),
        quality,
        bass: bassLetter ? bassLetter + toAscii(bassAccidental) : null,
        type: CHORD_TYPES.find(t => t.id === typeId) || null
    };
}

export function isChord(symbol) {
    return CHORD_PATTERN.test(symbol) && hasBalancedParentheses(symbol);
}

/** Notas do acorde com a grafia correta (Gm7 -> G Bb D F), com o baixo primeiro. */
export function getChordNotes(chord) {
    if (!chord || !chord.type) return [];
    const root = noteToFifths(chord.root);
    const notes = chord.type.intervals.map(i => fifthsToNote(root + FIFTHS_BY_INTERVAL[i]));
    if (!chord.bass) return notes;
    const bassIndex = TheoryEngine.getNoteIndex(chord.bass);
    return [chord.bass, ...notes.filter(n => TheoryEngine.getNoteIndex(n) !== bassIndex)];
}

/** Tonalidade provável quando a cifra não informa o tom: a do primeiro acorde. */
export function guessKey(symbols) {
    const chord = parseChord(symbols[0] || '');
    if (!chord) return 'C';
    const intervals = chord.type ? chord.type.intervals : [];
    return chord.root + (intervals.includes(3) && !intervals.includes(4) ? 'm' : '');
}

/** Separa uma tonalidade ("F#m") em tônica e modo. Retorna null se não reconhecer. */
export function parseKey(key) {
    const match = /^([A-G][#b]?)(m?)$/.exec(key || '');
    return match ? { tonic: match[1], isMinor: match[2] === 'm' } : null;
}

/** As 12 tonalidades do mesmo modo, em ordem cromática, preservando a grafia de `key`. */
export function getKeyOptions(key) {
    const current = parseKey(key);
    const currentIndex = TheoryEngine.getNoteIndex(current.tonic);
    return TheoryEngine.getCircleOfFifthsData()
        .map(item => (current.isMinor ? item.relativeMinor : item.key))
        .map(name => ({ name, index: TheoryEngine.getNoteIndex(parseKey(name).tonic) }))
        .map(({ name, index }) => ({ name: index === currentIndex ? key : name, index }))
        .sort((a, b) => a.index - b.index)
        .map(({ name }) => name);
}

/**
 * Transpõe uma cifra de uma tonalidade para outra do mesmo modo.
 * Textos que não são acordes voltam inalterados.
 */
export function transposeChord(symbol, fromKey, toKey) {
    const chord = parseChord(symbol);
    const from = parseKey(fromKey);
    const to = parseKey(toKey);
    if (!chord || !from || !to || fromKey === toKey) return symbol;

    // Tônica maior da armadura: referência para escolher entre # e b
    const relative = from.isMinor ? -3 : 0;
    const fromCenter = noteToFifths(from.tonic) + relative;
    const toCenter = noteToFifths(to.tonic) + relative;

    // Diminutos costumam ser de passagem para o grau acima (C#° -> Dm), daí o sustenido
    const isDiminished = /^°/.test(normalizeQuality(chord.quality));
    const offset = wrapFifths(noteToFifths(chord.root) - fromCenter, isDiminished ? -2 : -5);
    const newRoot = fifthsToNote(toCenter + offset);

    let bass = '';
    if (chord.bass) {
        const interval = TheoryEngine.getInterval(chord.root, chord.bass);
        bass = '/' + fifthsToNote(toCenter + offset + FIFTHS_BY_INTERVAL[interval]);
    }
    return newRoot + chord.quality + bass;
}
