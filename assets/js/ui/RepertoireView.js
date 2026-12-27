/**
 * RepertoireView.js
 * Interface do repertório: lista de cifras, cifra aberta (com transposição e
 * diagramas) e editor. Os dados ficam no RepertoireStore e, com login, na conta
 * do usuário (RepertoireCloud).
 *
 * Cada cifra tem endereço próprio (?cifra=ID), para abrir várias em abas
 * diferentes e para compartilhar.
 */

import { INSTRUMENTS } from '../instruments/InstrumentRegistry.js';
import { findVoicing } from '../instruments/ChordVoicing.js';
import { createChordDiagram, describeVoicing } from '../instruments/ChordDiagramRenderer.js';
import {
    parseChord, isChord, getChordNotes, transposeChord, getKeyOptions, parseKey, guessKey
} from '../theory/ChordSymbol.js';
import { parseChordSheet, getUniqueChords } from '../repertoire/ChordSheetParser.js';
import { importPdf } from '../repertoire/PdfImporter.js';
import { STORAGE_KEY } from '../repertoire/RepertoireStore.js';
import { layoutSheet, getHeightLeft, getScreenHeight } from './SheetLayout.js';

const DIAGRAM_INSTRUMENTS = ['guitar', 'ukulele', 'viola'];
const INSTRUMENT_STORAGE_KEY = 'mychords_diagram_instrument';
const NO_DIAGRAMS = 'none';
const COLUMNS_STORAGE_KEY = 'mychords_sheet_columns';
// Altura do cartão de cada diagrama: diminui para que não tomem mais de duas colunas da letra
const CARD_HEIGHTS = [112, 100, 88];
const CARD_GAP = 6;
const COLUMN_CHOICES = [1, 2, 3, 4, 5];
const PHONE = window.matchMedia('(max-width: 600px)'); // uma coluna só, sem o seletor
const LIST_URL = '?repertorio';
const songUrl = (id) => `?cifra=${encodeURIComponent(id)}`;

function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function option(value, label) {
    const element = el('option', '', label);
    element.value = value;
    return element;
}

/**
 * Agrupa os segmentos em palavras, para que a quebra de linha no celular nunca
 * parta uma palavra ao meio só porque há um acorde sobre uma de suas sílabas.
 */
function groupIntoWords(segments) {
    const words = [];
    segments.forEach(segment => {
        // Acorde sobre um espaço: fica junto da palavra seguinte
        const pieces = segment.text.match(/^\s*\S+\s*|\S+\s*|\s+/g) || [''];
        // Se há letra de sobra até o próximo acorde, este pode avançar sobre ela
        // sem abrir um buraco no meio do verso
        const hasRoom = Boolean(segment.chord) && Boolean(pieces[0].trim())
            && segment.text.trim().length >= segment.chord.length + 2;
        pieces.forEach((text, i) => {
            const part = { chord: i === 0 ? segment.chord : null, text, hasRoom: i === 0 && hasRoom };
            const word = words[words.length - 1];
            const continuesWord = i === 0 && word
                && /\S$/.test(word[word.length - 1].text) && /^\S/.test(text);
            if (continuesWord) word.push(part);
            else words.push([part]);
        });
    });
    return words;
}

export class RepertoireView {
    /**
     * @param {Object} options
     * @param {RepertoireStore} options.store
     * @param {RepertoireCloud} options.cloud
     * @param {(notes: string[]) => void} options.onChordPlay
     */
    constructor({ store, cloud, onChordPlay }) {
        this.store = store;
        this.cloud = cloud;
        this.onChordPlay = onChordPlay;
        this.song = null;      // cifra aberta
        this.isShared = false; // a cifra aberta é de outra pessoa (só leitura)
        this.awaitedId = null; // cifra do link, enquanto não chega
        this.editingId = null; // cifra em edição (null = nova)
    }

    init() {
        const byId = (id) => document.getElementById(id);
        this.dom = {
            views: {
                list: byId('repertoire-list-view'),
                song: byId('repertoire-song-view'),
                editor: byId('repertoire-editor-view')
            },
            headings: {
                list: byId('repertoire-heading'),
                song: byId('song-title'),
                editor: byId('editor-heading')
            },
            localNote: byId('repertoire-local-note'),
            account: byId('repertoire-account'),
            accountText: byId('repertoire-account-text'),
            accountBtn: byId('repertoire-account-btn'),
            search: byId('repertoire-search'),
            importBtn: byId('repertoire-import-btn'),
            file: byId('repertoire-file'),
            status: byId('repertoire-status'),
            list: byId('repertoire-list'),
            empty: byId('repertoire-empty'),
            songMeta: byId('song-meta'),
            keySelect: byId('song-key-select'),
            instrumentSelect: byId('song-instrument-select'),
            columnsSelect: byId('song-columns-select'),
            ownerTools: byId('song-owner-tools'),
            keepBtn: byId('song-keep-btn'),
            share: byId('song-share'),
            shareBtn: byId('song-share-btn'),
            shareText: byId('song-share-text'),
            shareLink: byId('song-share-link'),
            shareMainBtn: byId('song-share-main-btn'),
            shareStopBtn: byId('song-share-stop-btn'),
            layout: document.querySelector('.song-layout'),
            chordsPanel: document.querySelector('.song-chords'),
            chords: byId('song-chords-list'),
            sheet: byId('song-sheet'),
            editorTitle: byId('editor-title'),
            editorArtist: byId('editor-artist'),
            editorKey: byId('editor-key'),
            editorContent: byId('editor-content'),
            editorError: byId('editor-error')
        };

        this._populateInstruments();
        this._populateColumns();
        this._populateEditorKeys();
        this._bindEvents(byId);
        this._bindCloud();
        this._bindNavigation();
        this._renderList();
        this._followUrl();
    }

    _bindEvents(byId) {
        const { dom } = this;

        dom.search.addEventListener('input', () => this._renderList());
        dom.importBtn.addEventListener('click', () => dom.file.click());
        dom.file.addEventListener('change', async () => {
            const files = [...dom.file.files];
            dom.file.value = ''; // permite escolher o mesmo arquivo de novo
            if (files.length) await this._importFiles(files);
        });
        byId('repertoire-new-btn').addEventListener('click', () => this._openEditor(null));

        byId('song-back-btn').addEventListener('click', () => this._showList());
        byId('song-edit-btn').addEventListener('click', () => this._openEditor(this.song));
        byId('song-remove-btn').addEventListener('click', () => this._removeSong());
        byId('song-key-down').addEventListener('click', () => this._shiftKey(-1));
        byId('song-key-up').addEventListener('click', () => this._shiftKey(1));
        dom.keySelect.addEventListener('change', () => this._setPlayKey(dom.keySelect.value));
        dom.instrumentSelect.addEventListener('change', () => {
            localStorage.setItem(INSTRUMENT_STORAGE_KEY, dom.instrumentSelect.value);
            this._renderSong();
        });
        dom.columnsSelect.addEventListener('change', () => {
            localStorage.setItem(COLUMNS_STORAGE_KEY, dom.columnsSelect.value);
            this._fitSheet();
        });
        // Também dispara quando a aba do repertório volta a aparecer
        new ResizeObserver(() => this._fitIfResized()).observe(dom.layout);
        window.addEventListener('resize', () => this._fitIfResized());

        dom.shareBtn.addEventListener('click', () => {
            this._toggleShare(dom.share.hidden);
            this._fitSheet();
        });
        dom.shareMainBtn.addEventListener('click', () => this._shareSong());
        dom.shareStopBtn.addEventListener('click', () => this._stopSharing());
        dom.keepBtn.addEventListener('click', () => this._keepSharedSong());
        [dom.sheet, dom.chords].forEach(container => {
            container.addEventListener('click', (e) => {
                const button = e.target.closest('[data-chord]');
                if (button) this._playChord(button.dataset.chord);
            });
        });

        dom.views.editor.addEventListener('submit', (e) => {
            e.preventDefault();
            this._saveEditor();
        });
        byId('editor-cancel-btn').addEventListener('click', () => {
            if (this.editingId) this._openSong(this.editingId);
            else this._showList();
        });
    }

    _bindCloud() {
        const { cloud, dom } = this;
        cloud.onState = (state) => this._renderAccount(state);
        cloud.onSongsChanged = () => this._refreshSongs();
        // Mudança feita em outra aba deste navegador
        window.addEventListener('storage', (e) => {
            if (e.key === STORAGE_KEY) this._refreshSongs();
        });
        dom.accountBtn.addEventListener('click', async () => {
            dom.accountBtn.disabled = true;
            await (cloud.state.email ? cloud.signOut() : cloud.signIn());
            dom.accountBtn.disabled = false;
        });
    }

    // ---------- Endereço da página ----------

    _bindNavigation() {
        document.querySelectorAll('.nav-tab-btn').forEach(button => {
            button.addEventListener('click', () => this._onTabChange(button.dataset.tab));
        });
        window.addEventListener('popstate', () => this._followUrl());
    }

    _onTabChange(tab) {
        if (tab === 'repertoire') {
            this.cloud.start();
            this._setUrl(this.song ? songUrl(this.song.id) : LIST_URL);
        } else if (!this.isFollowingUrl) {
            // Guarda a aba para o botão voltar do navegador
            const method = window.location.search ? 'pushState' : 'replaceState';
            window.history[method]({ tab }, '', window.location.pathname);
        }
        this._updateTitle(tab);
    }

    _setUrl(url, { replace = false } = {}) {
        if (this.isFollowingUrl || window.location.search === url) return;
        window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
    }

    /** Mostra o que o endereço pede, ao abrir a página ou ao usar voltar e avançar. */
    _followUrl() {
        const params = new URLSearchParams(window.location.search);
        const id = params.get('cifra');
        const isHere = document.getElementById('section-repertoire').classList.contains('active');
        const openTab = (tab) => document.querySelector(`.nav-tab-btn[data-tab="${tab}"]`).click();

        this.isFollowingUrl = true;
        if (id || params.has('repertorio')) {
            if (!isHere) openTab('repertoire');
            if (id) this._openFromLink(id);
            else this._showList();
        } else if (isHere) {
            openTab(window.history.state?.tab || 'lab');
        }
        this.isFollowingUrl = false;
    }

    async _openFromLink(id) {
        if (this.store.get(id)) {
            this._openSong(id);
            return;
        }
        this._showList();
        this.awaitedId = id; // se chegar pela conta, _refreshSongs abre
        this._setStatus([{ text: 'Abrindo a cifra…' }]);
        const song = await this.cloud.getShared(id).catch(() => null);
        if (this.awaitedId === id && song) {
            this.isShared = true;
            // A letra é de outra pessoa: fica fora dos buscadores
            document.head.appendChild(Object.assign(el('meta'), { name: 'robots', content: 'noindex' }));
            this._loadSong({ ...song, id });
            this._showView('song');
            return;
        }
        await this.cloud.settled;
        if (this.awaitedId !== id) return;
        this._setStatus([{
            text: 'Esta cifra não está no seu repertório nem foi compartilhada. Se ela é sua, entre com a sua conta para abri-la.',
            isError: true
        }]);
    }

    /** Título da aba do navegador: identifica cada cifra quando há várias abertas. */
    _updateTitle(tab = 'repertoire') {
        this.siteTitle ??= document.title;
        const { song } = this;
        document.title = tab === 'repertoire' && song
            ? `${[song.title, song.artist].filter(Boolean).join(' – ')} • MyChords`
            : this.siteTitle;
    }

    _renderAccount({ status, email, message }) {
        const { dom } = this;
        const texts = {
            'signed-out': 'Entre para guardar suas cifras no servidor e abri-las em qualquer aparelho.',
            syncing: `Conta ${email}: atualizando…`,
            saved: `Cifras guardadas na conta ${email}.`,
            error: 'As mudanças ficam neste aparelho e serão enviadas depois.'
        };
        dom.localNote.hidden = true;
        dom.account.hidden = false;
        dom.account.classList.toggle('is-error', status === 'error');
        dom.accountText.textContent = [message, texts[status]].filter(Boolean).join(' ');
        dom.accountBtn.hidden = status === 'error' && !email;
        dom.accountBtn.textContent = email ? 'Sair' : 'Entrar com Google';
        // Painel aberto: acompanha a conta, sem apagar um aviso que ainda vale
        if (this.song && !dom.share.hidden && this._describeShare() !== this.shareStatus) this._renderShare();
    }

    /** Mostra o que chegou de outro aparelho sem tirar o usuário de onde está. */
    _refreshSongs() {
        const { list, song } = this.dom.views;
        // A cifra do link, ou a que estava aberta só para leitura, chegou pela conta
        const arrivedId = this.awaitedId || (this.isShared && this.song.id);
        if (arrivedId && this.store.get(arrivedId)) {
            this._openSong(arrivedId, { replaceUrl: true });
        } else if (!list.hidden) {
            this._renderList();
        } else if (!song.hidden && !this.isShared) {
            const current = this.store.get(this.song.id);
            if (!current) {
                const { title } = this.song;
                this._showList({ replaceUrl: true });
                this._setStatus([{ text: `"${title}" não está mais no repertório deste aparelho.` }]);
            } else if (JSON.stringify(current) !== JSON.stringify(this.song)) {
                this._loadSong(current);
            }
        }
    }

    _showView(name) {
        Object.entries(this.dom.views).forEach(([key, view]) => { view.hidden = key !== name; });
        this.dom.headings[name].focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'instant' });
    }

    // ---------- Lista ----------

    _showList({ replaceUrl } = {}) {
        this.song = null;
        this.isShared = false;
        this.awaitedId = null;
        this._setUrl(LIST_URL, { replace: replaceUrl });
        this._setStatus([]);
        this._renderList();
        this._showView('list');
        this._updateTitle();
    }

    _renderList() {
        const query = this.dom.search.value;
        const songs = this.store.search(query);

        this.dom.list.replaceChildren(...songs.map(song => {
            // Link de verdade: dá para abrir em nova aba e copiar o endereço
            const link = el('a', 'repertoire-item');
            link.href = songUrl(song.id);
            link.append(
                el('span', 'repertoire-item-title', song.title),
                el('span', 'repertoire-item-artist', song.artist),
                el('span', 'repertoire-item-key', `Tom ${song.playKey || song.key}`)
            );
            link.addEventListener('click', (e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                this._openSong(song.id);
            });
            const item = el('li');
            item.appendChild(link);
            return item;
        }));

        this.dom.empty.hidden = songs.length > 0;
        this.dom.empty.textContent = query.trim()
            ? `Nenhuma cifra encontrada para "${query.trim()}".`
            : 'Seu repertório ainda está vazio. No Cifra Club, abra a música, salve em PDF e importe o arquivo aqui. Você pode escolher vários de uma vez.';
    }

    _setStatus(messages) {
        this.dom.status.replaceChildren(...messages.map(({ text, isError }) =>
            el('p', isError ? 'is-error' : '', text)));
    }

    async _importFiles(files) {
        const imported = [];
        const repeated = [];
        const messages = [];
        this.dom.importBtn.disabled = true;

        for (const [i, file] of files.entries()) {
            this._setStatus([{ text: `Lendo ${i + 1} de ${files.length}: ${file.name}` }]);
            try {
                const song = await importPdf(file);
                if (this.store.findSame(song)) {
                    repeated.push(song.title);
                    continue;
                }
                const key = parseKey(song.key)
                    ? song.key
                    : guessKey(getUniqueChords(parseChordSheet(song.content)));
                this.store.save({ ...song, key });
                imported.push(song.title);
            } catch (err) {
                console.error('[RepertoireView] Erro ao importar:', file.name, err);
                messages.push({ text: `Não foi possível importar "${file.name}": ${err.message}.`, isError: true });
            }
        }

        if (repeated.length) {
            messages.unshift({ text: `Já no repertório, mantida como estava: ${repeated.join(', ')}.` });
        }
        if (imported.length) {
            const label = imported.length === 1 ? '1 cifra importada' : `${imported.length} cifras importadas`;
            messages.unshift({ text: `${label}: ${imported.join(', ')}.` });
        }
        this.dom.importBtn.disabled = false;
        this.dom.search.value = '';
        this._renderList();
        this._setStatus(messages);
    }

    // ---------- Cifra aberta ----------

    _openSong(id, { replaceUrl } = {}) {
        const song = this.store.get(id);
        if (!song) {
            this._showList();
            return;
        }
        this.isShared = false;
        this._setUrl(songUrl(id), { replace: replaceUrl });
        this._loadSong(song);
        this._showView('song');
    }

    _loadSong(song) {
        if (this.song?.id !== song.id) this._toggleShare(false);
        this.song = song;
        this.awaitedId = null;
        const { title, artist, composer, capo, key } = this.song;
        this.lines = parseChordSheet(this.song.content);
        this.keyOptions = getKeyOptions(key);
        this.playKey = this.keyOptions.includes(this.song.playKey) ? this.song.playKey : key;

        this.dom.headings.song.textContent = title;
        this.dom.songMeta.textContent = [
            artist,
            composer && composer !== artist ? `Composição: ${composer}` : '',
            capo ? `Capotraste na ${capo}ª casa` : '',
            `Tom original: ${key}`
        ].filter(Boolean).join(' • ');
        this.dom.songMeta.title = this.dom.songMeta.textContent; // cortado em telas estreitas
        this.dom.ownerTools.hidden = this.isShared;
        this.dom.keepBtn.hidden = !this.isShared;
        this._renderShare();
        this._updateTitle();
        this.dom.keySelect.replaceChildren(...this.keyOptions.map(name => option(name, name)));

        this._renderSong();
    }

    _renderSong() {
        this.dom.keySelect.value = this.playKey;
        this._renderChords();
        this._renderSheet();
        this._fitSheet();
    }

    /** Colunas e tamanho da letra para a tela atual. */
    _fitSheet() {
        const { layout, sheet, chords, columnsSelect } = this.dom;
        this.fittedTo = this._getScreenKey();
        if (!layout.clientWidth || !this.blocks) return; // tela oculta: ajusta quando aparecer
        const height = getHeightLeft(layout);
        const rowsOf = (card) => Math.floor((height + CARD_GAP) / (card + CARD_GAP));
        const cardHeight = CARD_HEIGHTS.find(card => chords.children.length <= 2 * rowsOf(card)) || CARD_HEIGHTS.at(-1);
        layout.style.setProperty('--chords-height', `${height}px`);
        layout.style.setProperty('--card-height', `${cardHeight}px`);
        layoutSheet(sheet, this.blocks, PHONE.matches ? 1 : Number(columnsSelect.value));
    }

    _fitIfResized() {
        if (this.song && this.fittedTo !== this._getScreenKey()) this._fitSheet();
    }

    _getScreenKey() {
        return `${this.dom.layout.clientWidth}x${getScreenHeight()}`;
    }

    _setPlayKey(key) {
        if (!this.isShared && !this.store.get(this.song.id)) { // removida em outro aparelho há instantes
            this._showList();
            return;
        }
        this.playKey = key;
        if (!this.isShared) this.song = this.store.save({ id: this.song.id, playKey: key });
        this._renderSong();
    }

    _shiftKey(step) {
        const count = this.keyOptions.length;
        const index = this.keyOptions.indexOf(this.playKey);
        this._setPlayKey(this.keyOptions[(index + step + count) % count]);
    }

    _transpose(chord) {
        return transposeChord(chord, this.song.key, this.playKey);
    }

    _renderChords() {
        const { value } = this.dom.instrumentSelect;
        this.hasDiagrams = value !== NO_DIAGRAMS;
        this.dom.chordsPanel.hidden = !this.hasDiagrams;
        if (!this.hasDiagrams) {
            this.dom.chords.replaceChildren();
            return;
        }
        const [instrumentId, tuningId] = value.split('/');
        const tuning = INSTRUMENTS[instrumentId].tunings[tuningId];
        const symbols = [...new Set(getUniqueChords(this.lines).map(c => this._transpose(c)))];

        this.dom.chords.replaceChildren(...symbols.map(symbol => {
            const chord = parseChord(symbol);
            const notes = getChordNotes(chord);
            const voicing = findVoicing(chord, tuning);

            const card = el('button', 'chord-card');
            card.type = 'button';
            card.dataset.chord = symbol;
            card.disabled = !notes.length;
            card.appendChild(el('strong', 'chord-card-name', symbol));
            if (voicing) {
                card.appendChild(createChordDiagram(voicing, tuning, chord.root));
                card.setAttribute('aria-label',
                    `Ouvir ${symbol}. Notas: ${notes.join(', ')}. Posição: ${describeVoicing(voicing)}`);
            } else {
                card.appendChild(el('span', 'chord-card-missing', 'Sem diagrama'));
            }
            card.title = `Notas: ${notes.join(' ')}`;
            return card;
        }));
    }

    /** Monta as linhas de cada estrofe; quem as põe na tela é o _fitSheet. */
    _renderSheet() {
        this.blocks = [];
        let block = null;
        let heading = null;
        this.lines.forEach(line => {
            if (line.type === 'blank') {
                if (!heading) block = null;
                return;
            }
            if (!block || line.type === 'section') this.blocks.push(block = []);
            if (line.type === 'section') {
                heading = el('div', 'song-start');
                heading.appendChild(el('h3', 'song-section', line.label));
                block.push(heading);
                return;
            }
            const element = line.type === 'tab' ? el('pre', 'song-tab', line.text) : this._createLine(line);
            // O nome da parte nunca fica sozinho no fim de uma coluna
            if (heading) heading.appendChild(element);
            else block.push(element);
            heading = null;
        });
    }

    _createLine(line) {
        const element = el('p', `song-line is-${line.type}`);
        groupIntoWords(line.segments).forEach(parts => {
            const word = el('span', 'song-word');
            parts.forEach(({ chord, text, hasRoom }) => {
                const part = el('span', hasRoom ? 'song-part has-room' : 'song-part');
                if (chord) part.appendChild(this._createChord(chord));
                if (line.type === 'lyrics') part.appendChild(el('span', 'song-text', text || ' '));
                word.appendChild(part);
            });
            element.appendChild(word);
        });
        return element;
    }

    _createChord(text) {
        if (!isChord(text)) return el('span', 'song-mark', text);
        const symbol = this._transpose(text);
        const button = el('button', 'song-chord', symbol);
        button.type = 'button';
        button.dataset.chord = symbol;
        // Pelo teclado, os mesmos acordes são alcançados nos diagramas, sem repetição
        if (this.hasDiagrams) button.tabIndex = -1;
        return button;
    }

    _playChord(symbol) {
        const notes = getChordNotes(parseChord(symbol));
        if (notes.length) this.onChordPlay(notes);

        [...this.dom.chords.children].forEach(card => {
            const isActive = card.dataset.chord === symbol;
            card.classList.toggle('is-active', isActive);
            if (isActive) {
                // Traz o diagrama para a área visível da lista sem mover a página
                const { chords } = this.dom;
                chords.scrollLeft = card.offsetLeft - (chords.clientWidth - card.offsetWidth) / 2;
                chords.scrollTop = card.offsetTop - (chords.clientHeight - card.offsetHeight) / 2;
            }
        });
    }

    _removeSong() {
        const { id, title } = this.song;
        if (!window.confirm(`Remover "${title}" do repertório? Não é possível desfazer.`)) return;
        this.store.remove(id);
        this._showList({ replaceUrl: true });
        this._setStatus([{ text: `"${title}" foi removida.` }]);
    }

    // ---------- Compartilhar ----------

    _toggleShare(isOpen) {
        this.dom.share.hidden = !isOpen;
        this.dom.shareBtn.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) this._renderShare();
    }

    /** Só diz que o link está ativo depois que o servidor confirma. */
    _renderShare(message) {
        const { dom, cloud } = this;
        const { email } = cloud.state;
        const isWanted = Boolean(this.song.shared);
        const isOn = cloud.isShared(this.song.id);
        const isPending = isWanted !== isOn;

        this.shareStatus = this._describeShare();
        dom.shareText.textContent = message || this.shareStatus;
        dom.shareLink.hidden = !isOn || isPending;
        dom.shareLink.value = new URL(songUrl(this.song.id), window.location.href).href;
        dom.shareMainBtn.hidden = !email;
        dom.shareMainBtn.textContent = isPending ? 'Tentar de novo' : isOn ? 'Copiar link' : 'Compartilhar por link';
        dom.shareStopBtn.hidden = !email || !isWanted;
    }

    _describeShare() {
        const { status, email, message } = this.cloud.state;
        const isWanted = Boolean(this.song.shared);
        const isOn = this.cloud.isShared(this.song.id);
        if (!email) {
            if (isWanted && status === 'off') return 'Conferindo o link…';
            return `${isWanted ? 'O link não está ativo. Para ativá-lo' : 'Para compartilhar'}, volte ao repertório e entre com a sua conta Google.`;
        }
        if (isWanted !== isOn) {
            if (status === 'syncing') return 'Enviando a mudança…';
            const problem = isOn ? 'O link ainda abre para outras pessoas.' : 'O link ainda não está ativo.';
            return [problem, message].filter(Boolean).join(' ');
        }
        return isOn
            ? 'Quem tiver o link pode ver esta cifra, sem editar.'
            : 'Só você abre esta cifra. Ao compartilhar, quem tiver o link poderá vê-la, sem editar.';
    }

    async _shareSong() {
        const isWanted = Boolean(this.song.shared);
        if (isWanted !== this.cloud.isShared(this.song.id)) {
            await this._setShared(this.song.shared); // o envio anterior não chegou
        } else if (isWanted) {
            await this._copyShareLink();
        } else {
            await this._setShared(true);
        }
    }

    async _copyShareLink() {
        this.dom.shareLink.select();
        try {
            await navigator.clipboard.writeText(this.dom.shareLink.value);
            this._renderShare('Link copiado.');
        } catch {
            this._renderShare('Não foi possível copiar sozinho. O link está selecionado: copie-o.');
        }
    }

    async _stopSharing() {
        await this._setShared(undefined);
    }

    async _setShared(shared) {
        const { id } = this.song;
        const { shareMainBtn, shareStopBtn } = this.dom;
        shareMainBtn.disabled = shareStopBtn.disabled = true;
        this.song = this.store.save({ id, shared });
        await this.cloud.flush();
        shareMainBtn.disabled = shareStopBtn.disabled = false;
        if (this.song?.id !== id) return;
        const isDone = this.cloud.isShared(id) === Boolean(shared);
        const doneMessage = shared
            ? 'Link ativado. Quem o receber pode ver esta cifra, sem editar.'
            : 'O link não abre mais para outras pessoas.';
        this._renderShare(isDone ? doneMessage : undefined);
        this._fitSheet();
    }

    /** Copia para o próprio repertório uma cifra recebida por link. */
    _keepSharedSong() {
        const { id, ...song } = this.song;
        const saved = this.store.findSame(song) || this.store.save({ ...song, playKey: this.playKey });
        this._openSong(saved.id);
    }

    _populateColumns() {
        const select = this.dom.columnsSelect;
        select.append(
            option('0', 'Colunas: auto'),
            ...COLUMN_CHOICES.map(count => option(String(count), count === 1 ? '1 coluna' : `${count} colunas`))
        );
        const saved = localStorage.getItem(COLUMNS_STORAGE_KEY);
        select.value = COLUMN_CHOICES.includes(Number(saved)) ? saved : '0';
    }

    _populateInstruments() {
        const select = this.dom.instrumentSelect;
        DIAGRAM_INSTRUMENTS.forEach(id => {
            const instrument = INSTRUMENTS[id];
            const name = instrument.name.replace(/\s*\(.*\)$/, '');
            Object.entries(instrument.tunings).forEach(([tuningId, tuning]) => {
                select.appendChild(option(`${id}/${tuningId}`, `${name}: ${tuning.name}`));
            });
        });
        select.appendChild(option(NO_DIAGRAMS, 'Sem diagramas'));
        const saved = localStorage.getItem(INSTRUMENT_STORAGE_KEY);
        const values = [...select.options].map(o => o.value);
        select.value = values.includes(saved) ? saved : 'guitar/standard';
    }

    // ---------- Editor ----------

    _populateEditorKeys() {
        this.dom.editorKey.append(
            option('', 'Usar o primeiro acorde'),
            ...getKeyOptions('C').map(key => option(key, key)),
            ...getKeyOptions('Am').map(key => option(key, key))
        );
    }

    _openEditor(song) {
        const { dom } = this;
        this.editingId = song ? song.id : null;
        dom.headings.editor.textContent = song ? `Editar "${song.title}"` : 'Nova cifra';
        dom.editorTitle.value = song ? song.title : '';
        dom.editorArtist.value = song ? song.artist : '';
        dom.editorContent.value = song ? song.content : '';

        const key = song ? song.key : '';
        if (![...dom.editorKey.options].some(o => o.value === key)) {
            dom.editorKey.appendChild(option(key, key)); // grafia fora da lista, como Gb
        }
        dom.editorKey.value = key;
        this._setEditorError('');
        this._showView('editor');
    }

    _setEditorError(message) {
        this.dom.editorError.textContent = message;
        this.dom.editorError.classList.toggle('error', Boolean(message));
    }

    _saveEditor() {
        const { dom } = this;
        const title = dom.editorTitle.value.trim();
        const content = dom.editorContent.value.trimEnd();
        const chords = getUniqueChords(parseChordSheet(content));

        if (!title) {
            this._setEditorError('Informe o nome da música.');
            dom.editorTitle.focus();
            return;
        }
        if (!chords.length) {
            this._setEditorError('Nenhum acorde reconhecido na cifra. Escreva-os na linha acima da letra ou entre colchetes, como em [G].');
            dom.editorContent.focus();
            return;
        }

        const key = dom.editorKey.value || guessKey(chords);
        const previous = this.editingId ? this.store.get(this.editingId) : null;
        // Tom corrigido: a transposição escolhida antes deixa de fazer sentido
        const playKey = previous && previous.key === key ? previous.playKey : key;

        try {
            const saved = this.store.save({
                id: this.editingId,
                title,
                artist: dom.editorArtist.value.trim(),
                key,
                playKey,
                content
            });
            this._openSong(saved.id);
        } catch (err) {
            this._setEditorError(`Não foi possível salvar: ${err.message}.`);
        }
    }
}
