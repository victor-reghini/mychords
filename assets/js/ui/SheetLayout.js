/**
 * SheetLayout.js
 * Distribui a cifra em colunas para caber na tela sem rolagem.
 *
 * Procura a maior letra em que a música inteira cabe. Se não couber nem na menor,
 * divide em páginas da altura da tela, para que a leitura siga sempre de uma
 * coluna para a próxima e nunca volte ao topo no meio da música.
 */

const FONT_SIZES = [17, 16, 15, 14, 13];
const COLUMN_GAP = 28;
const MIN_COLUMN_EM = 16; // abaixo disso, quase todo verso quebraria em duas linhas
const MAX_COLUMNS = 6;
const MAX_PAGES = 30;
const SCREEN_MARGIN = 10;

/** Altura da tela que não muda quando a barra do navegador do celular some. */
export function getScreenHeight() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;height:100svh;visibility:hidden';
    document.body.appendChild(probe);
    const height = probe.offsetHeight;
    probe.remove();
    return height || window.innerHeight;
}

/** Espaço do elemento até o fim da tela, com a página no topo. */
export function getHeightLeft(element) {
    const screen = getScreenHeight();
    const left = screen - (element.getBoundingClientRect().top + window.scrollY) - SCREEN_MARGIN;
    // Sobrou pouco, como no celular deitado: vale rolar até a cifra ocupar a tela toda
    return left > screen * 0.5 ? left : screen - 2 * SCREEN_MARGIN;
}

function createPage(blocks, { fontSize, columns }, height) {
    const page = document.createElement('div');
    page.className = 'song-page';
    page.style.fontSize = `${fontSize}px`;
    page.style.columns = columns;
    page.style.columnGap = `${COLUMN_GAP}px`;
    if (height) page.style.height = `${height}px`;
    page.append(...blocks.map(lines => {
        const block = document.createElement('div');
        block.className = 'song-block';
        block.append(...lines);
        return block;
    }));
    return page;
}

/** Retira da página as linhas que passaram da última coluna. */
function takeOverflow(page) {
    const { right } = page.getBoundingClientRect();
    const rest = [];
    [...page.children].forEach(block => {
        const lines = [...block.children];
        const first = rest.length ? 0 : lines.findIndex(line => line.getBoundingClientRect().left >= right - 1);
        if (first === -1) return;
        rest.push(lines.slice(first));
        lines.slice(first).forEach(line => line.remove());
        if (first === 0) block.remove();
    });
    return rest;
}

/** @returns {number} páginas usadas, ou Infinity se passar do limite */
function paginate(sheet, blocks, size, heights, maxPages) {
    sheet.replaceChildren();
    let rest = blocks;
    for (let count = 0; rest.length; count++) {
        if (count === maxPages) return Infinity;
        const page = createPage(rest, size, count ? heights.next : heights.first);
        sheet.appendChild(page);
        rest = takeOverflow(page);
    }
    return sheet.children.length;
}

/** Menos páginas; depois, letra maior; depois, menos colunas. */
function chooseSize(sheet, blocks, heights, width, requested) {
    let best = null;
    for (const fontSize of FONT_SIZES) {
        const fitting = Math.floor((width + COLUMN_GAP) / (fontSize * MIN_COLUMN_EM + COLUMN_GAP));
        const most = requested || Math.min(Math.max(fitting, 1), MAX_COLUMNS);
        // Em uma coluna não há ganho em diminuir a letra: a leitura já é contínua
        if (most === 1 && best) continue;

        const count = (columns, limit) => paginate(sheet, blocks, { fontSize, columns }, heights, limit);
        const pages = count(most, best ? best.pages - 1 : MAX_PAGES);
        if (pages === Infinity) continue;

        let columns = most;
        for (let fewer = 2; !requested && fewer < most; fewer++) {
            if (count(fewer, pages) !== Infinity) {
                columns = fewer;
                break;
            }
        }
        best = { fontSize, columns, pages };
        if (pages === 1) break;
    }
    return best;
}

/**
 * @param {HTMLElement} sheet
 * @param {HTMLElement[][]} blocks Linhas de cada estrofe
 * @param {number} requested Número de colunas, ou 0 para escolher
 */
export function layoutSheet(sheet, blocks, requested) {
    const { scrollY } = window;
    const style = getComputedStyle(sheet);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 2; // 2: bordas
    const width = sheet.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const heights = {
        first: getHeightLeft(sheet) - padding,
        next: getScreenHeight() - 2 * SCREEN_MARGIN - padding
    };

    const size = requested === 1 ? null : chooseSize(sheet, blocks, heights, width, requested);
    if (!size || size.columns === 1) {
        sheet.replaceChildren(createPage(blocks, { fontSize: FONT_SIZES[0], columns: 1 }));
    } else {
        paginate(sheet, blocks, size, heights, size.pages);
        // Na última página, colunas de altura parecida em vez de uma cheia e outra vazia
        const last = sheet.lastElementChild;
        last.style.maxHeight = last.style.height;
        last.style.height = 'auto';
        last.classList.add('is-balanced');
    }
    if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY, behavior: 'instant' });
}
