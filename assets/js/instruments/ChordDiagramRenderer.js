/**
 * ChordDiagramRenderer.js
 * Desenha em SVG o diagrama de um acorde (casas, pestana, cordas soltas e abafadas).
 * Responsabilidade Única (SRP): recebe a posição pronta de ChordVoicing.js.
 */

import { TheoryEngine } from '../theory/TheoryEngine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STRING_GAP = 16;
const FRET_GAP = 20;
const LEFT = 26;
const TOP = 20;
const VISIBLE_FRETS = 4;

function svg(tag, attributes, text) {
    const element = document.createElementNS(SVG_NS, tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    if (text !== undefined) element.textContent = text;
    return element;
}

function getRole(interval) {
    if (interval === 0) return 'root';
    if (interval === 3 || interval === 4) return 'third';
    if (interval >= 6 && interval <= 8) return 'fifth';
    if (interval === 10 || interval === 11) return 'seventh';
    return 'other';
}

/**
 * @param {{frets: Array<number|null>, barre: Object|null}} voicing Da corda grave para a aguda
 * @param {Object} tuning Afinação do InstrumentRegistry
 * @param {string} root Tônica do acorde
 */
export function createChordDiagram(voicing, tuning, root) {
    const { frets, barre } = voicing;
    const strings = [...tuning.strings].reverse();
    const pressed = frets.filter(f => f > 0);
    const baseFret = Math.max(0, ...pressed) <= VISIBLE_FRETS ? 1 : Math.min(...pressed);

    const right = LEFT + (frets.length - 1) * STRING_GAP;
    const bottom = TOP + VISIBLE_FRETS * FRET_GAP;
    const xOf = (string) => LEFT + string * STRING_GAP;
    const yOf = (fret) => TOP + (fret - baseFret + 0.5) * FRET_GAP;

    const diagram = svg('svg', {
        class: 'chord-diagram',
        viewBox: `0 0 ${right + 12} ${bottom + 6}`,
        width: right + 12,
        height: bottom + 6,
        'aria-hidden': 'true'
    });

    for (let f = 0; f <= VISIBLE_FRETS; f++) {
        const isNut = f === 0 && baseFret === 1;
        const y = TOP + f * FRET_GAP;
        diagram.appendChild(svg('line', {
            class: isNut ? 'diagram-nut' : 'diagram-fret', x1: LEFT, y1: y, x2: right, y2: y
        }));
    }
    frets.forEach((_, i) => {
        diagram.appendChild(svg('line', {
            class: 'diagram-string', x1: xOf(i), y1: TOP, x2: xOf(i), y2: bottom
        }));
    });
    if (baseFret > 1) {
        diagram.appendChild(svg('text', {
            class: 'diagram-position', x: LEFT - 11, y: yOf(baseFret) + 4, 'text-anchor': 'end'
        }, `${baseFret}ª`));
    }
    if (barre) {
        diagram.appendChild(svg('rect', {
            class: 'diagram-barre',
            x: xOf(barre.from) - 6,
            y: yOf(barre.fret) - 6,
            width: xOf(barre.to) - xOf(barre.from) + 12,
            height: 12,
            rx: 6
        }));
    }

    frets.forEach((fret, i) => {
        if (fret === null) {
            diagram.appendChild(svg('text', {
                class: 'diagram-muted', x: xOf(i), y: TOP - 6, 'text-anchor': 'middle'
            }, '×'));
            return;
        }
        const note = TheoryEngine.transposeNote(strings[i].openNote, fret);
        const role = `role-${getRole(TheoryEngine.getInterval(root, note))}`;
        diagram.appendChild(fret === 0
            ? svg('circle', { class: `diagram-open ${role}`, cx: xOf(i), cy: TOP - 10, r: 4 })
            : svg('circle', { class: `diagram-dot ${role}`, cx: xOf(i), cy: yOf(fret), r: 6 }));
    });

    return diagram;
}

/** Posição em texto, para leitores de tela: "x32010". */
export function describeVoicing(voicing) {
    const separator = voicing.frets.some(f => f > 9) ? ' ' : '';
    return voicing.frets.map(f => (f === null ? 'x' : f)).join(separator);
}
