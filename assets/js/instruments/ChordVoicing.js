/**
 * ChordVoicing.js
 * Calcula a posição mais confortável de um acorde em qualquer instrumento de
 * cordas do InstrumentRegistry, em qualquer afinação.
 * Responsabilidade Única (SRP): só matemática do braço, sem desenho.
 */

import { TheoryEngine } from '../theory/TheoryEngine.js';

const MAX_POSITION = 9;   // última casa em que a mão pode começar
const HAND_SPAN = 4;      // casas alcançadas sem mudar de posição
const MAX_FINGERS = 4;

const cache = new Map();

/** Intervalos que definem a sonoridade; os demais podem faltar na posição. */
function getEssentialIntervals(type) {
    const { id, intervals } = type;
    if (id === 'add9' || id === 'madd9') {
        // Na prática do violão a 3ª costuma ficar de fora (A9 = x02200)
        return id === 'madd9' ? [0, 3, 2] : [0, 2];
    }
    if (intervals.length <= 3) return intervals;
    const extension = intervals[intervals.length - 1];
    const third = intervals.find(i => i === 3 || i === 4 || i === 5);
    const seventh = intervals.find(i => i === 10 || i === 11);
    return [...new Set([0, third, seventh, extension, ...intervals.filter(i => i === 6 || i === 8)])]
        .filter(i => i !== undefined);
}

/** Conta dedos, tratando como pestana a menor casa quando ela se repete. */
function analyzeFingers(frets) {
    const pressed = frets.filter(f => f > 0);
    if (pressed.length === 0) return { fingers: 0, barre: null };

    const lowest = Math.min(...pressed);
    const first = frets.indexOf(lowest);
    const last = frets.lastIndexOf(lowest);
    const canBarre = last > first && frets.slice(first, last + 1).every(f => f !== null && f >= lowest);
    const lowestCount = pressed.filter(f => f === lowest).length;

    // Com 2 ou 3 notas a pestana só vale a pena quando faltam dedos
    if (canBarre && pressed.length > MAX_FINGERS) {
        return { fingers: pressed.length - lowestCount + 1, barre: { fret: lowest, from: first, to: last } };
    }
    return { fingers: pressed.length, barre: null };
}

/**
 * Quanto menor a nota, mais natural é a posição para a mão. null = impossível.
 * Os pesos foram calibrados para reproduzir as posições tradicionais do violão.
 */
function scoreShape(frets, { missing, bassPenalty, isSlashChord }) {
    const { fingers, barre } = analyzeFingers(frets);
    if (fingers > MAX_FINGERS) return null;

    const isSmall = frets.length <= 4;
    const pressed = frets.filter(f => f > 0);
    const lowest = pressed.length ? Math.min(...pressed) : 0;
    const highest = pressed.length ? Math.max(...pressed) : 0;
    const stretch = highest - lowest;
    const muted = frets.filter(f => f === null).length;
    const open = frets.filter(f => f === 0).length;
    const topString = frets.length - 1;

    let score = highest * 0.5 + stretch * 0.5 + fingers * 0.5 + (barre ? 0.8 : 0)
        + muted * (isSmall ? 3 : 1.3)
        + missing * 1.2
        + bassPenalty;

    if (stretch >= HAND_SPAN - 1) score += 3;
    if (highest > HAND_SPAN) score += open * 3;
    if (frets[topString] === null) score += 2.5;
    // Pestana não combina com corda solta mais aguda
    if (barre && frets.slice(barre.to + 1).includes(0)) score += 3;

    // Com o baixo preso, cordas soltas no meio do acorde soam emboladas
    // (F = 133211 e não 103211; Gm = 355333 e não 310033)
    const bassString = frets.findIndex(f => f !== null);
    if (!isSmall && !isSlashChord && frets[bassString] > 0) {
        const lastPressed = frets.reduce((last, f, i) => (f > 0 ? i : last), 0);
        const hasInnerOpen = frets.slice(bassString, lastPressed).includes(0);
        if (frets[bassString + 1] === 0) score += 4;
        if (hasInnerOpen && highest >= HAND_SPAN) score += 3;
        if (hasInnerOpen && fingers === MAX_FINGERS && stretch >= 2) score += 2.5;
    }

    return { score, barre };
}

function search(strings, chordType, rootIndex, bassIndex) {
    const pitches = strings.map(s => s.octave * 12 + TheoryEngine.getNoteIndex(s.openNote));
    // No ukulele (afinação reentrante) a corda de cima não é a mais grave
    const isReentrant = pitches.some((p, i) => i > 0 && p < pitches[i - 1]);
    const count = strings.length;

    const chordTones = new Set(chordType.intervals.map(i => (rootIndex + i) % 12));
    const essentials = getEssentialIntervals(chordType).map(i => (rootIndex + i) % 12);
    // Com 4 cordas, acordes de 5 notas ou mais não cabem: a tônica pode sair
    const canDropRoot = count <= 4 && chordType.intervals.length > 4;
    const required = canDropRoot ? essentials.filter(n => n !== rootIndex) : essentials;
    const maxMuted = Math.max(0, count - 4);
    const isSlashChord = bassIndex !== rootIndex;

    let best = null;

    for (let position = 1; position <= MAX_POSITION; position++) {
        const options = pitches.map(openPitch => {
            const frets = [null];
            for (const fret of [0, ...Array.from({ length: HAND_SPAN }, (_, i) => position + i)]) {
                const note = (openPitch + fret) % 12;
                if (chordTones.has(note) || note === bassIndex) frets.push(fret);
            }
            return frets;
        });

        const shape = new Array(count);
        const visit = (string) => {
            if (string === count) {
                evaluate(shape);
                return;
            }
            for (const fret of options[string]) {
                // Cordas abafadas só do lado grave, e a mais aguda opcionalmente
                if (fret === null) {
                    const onlyMutedBefore = shape.slice(0, string).every(f => f === null);
                    const isTopString = string === count - 1 && count > 4;
                    if (!onlyMutedBefore && !isTopString) continue;
                    if (onlyMutedBefore && string + 1 > maxMuted) continue;
                }
                shape[string] = fret;
                visit(string + 1);
            }
        };

        const evaluate = (frets) => {
            const sounding = frets
                .map((fret, i) => (fret === null ? null : pitches[i] + fret))
                .filter(p => p !== null);
            const notes = new Set(sounding.map(p => p % 12));
            if (required.some(n => !notes.has(n))) return;

            const lowestNote = Math.min(...sounding) % 12;
            const bassIsWrong = !isReentrant && lowestNote !== bassIndex;
            // O baixo de C/D não pertence à tríade: só pode soar como nota mais grave
            if (!chordTones.has(bassIndex)) {
                if (sounding.filter(p => p % 12 === bassIndex).length > 1) return;
                if (!isReentrant && bassIsWrong) return;
            }

            const missing = [...chordTones].filter(n => !notes.has(n)).length;
            // A viola caipira é tocada com todos os pares soando: a 5ª no baixo é natural
            const isFifthInBass = lowestNote === (rootIndex + 7) % 12 && !isSlashChord;
            const bassPenalty = !bassIsWrong ? 0 : count === 5 && isFifthInBass ? 1 : 6;
            const result = scoreShape(frets, { missing, bassPenalty, isSlashChord });
            if (result && (!best || result.score < best.score)) {
                best = { frets: [...frets], ...result };
            }
        };

        visit(0);
    }
    return best;
}

/**
 * @param {Object} chord Resultado de parseChord()
 * @param {Object} tuning Afinação do InstrumentRegistry (cordas da aguda para a grave)
 * @returns {{frets: Array<number|null>, barre: Object|null}|null}
 *          Casas da corda grave para a aguda: null = abafada, 0 = solta.
 */
export function findVoicing(chord, tuning) {
    if (!chord || !chord.type) return null;

    const rootIndex = TheoryEngine.getNoteIndex(chord.root);
    const bassIndex = chord.bass ? TheoryEngine.getNoteIndex(chord.bass) : rootIndex;
    const strings = [...tuning.strings].reverse();
    const key = [
        strings.map(s => s.openNote + s.octave).join(' '), chord.type.id, rootIndex, bassIndex
    ].join('|');

    if (!cache.has(key)) {
        cache.set(key, search(strings, chord.type, rootIndex, bassIndex));
    }
    return cache.get(key);
}
