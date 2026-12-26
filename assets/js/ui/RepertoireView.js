/**
 * RepertoireView.js
 * Interface do repertório: lista de cifras, cifra aberta (com transposição e
 * diagramas) e editor. Os dados ficam no RepertoireStore e, com login, na conta
 * do usuário (RepertoireCloud).
 */

import { INSTRUMENTS } from '../instruments/InstrumentRegistry.js';
import { findVoicing } from '../instruments/ChordVoicing.js';
import { createChordDiagram, describeVoicing } from '../instruments/ChordDiagramRenderer.js';
import {
    parseChord, isChord, getChordNotes, transposeChord, getKeyOptions, parseKey, guessKey
} from '../theory/ChordSymbol.js';
import { parseChordSheet, getUniqueChords } from '../repertoire/ChordSheetParser.js';
import { importPdf } from '../repertoire/PdfImporter.js';

const DIAGRAM_INSTRUMENTS = ['guitar', 'ukulele', 'viola'];
const INSTRUMENT_STORAGE_KEY = 'mychords_diagram_instrument';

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
        const pieces = segment.text.match(/\S+\s*|\s+/g) || [''];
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
            keyLabel: byId('song-key-label'),
            keySelect: byId('song-key-select'),
            instrumentSelect: byId('song-instrument-select'),
            chords: byId('song-chords-list'),
            sheet: byId('song-sheet'),
            editorTitle: byId('editor-title'),
            editorArtist: byId('editor-artist'),
            editorKey: byId('editor-key'),
            editorContent: byId('editor-content'),
            editorError: byId('editor-error')
        };

        this._populateInstruments();
        this._populateEditorKeys();
        this._bindEvents(byId);
        this._bindCloud();
        this._renderList();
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
            this._renderChords();
        });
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
        document.querySelectorAll('[data-tab="repertoire"]').forEach(tab => {
            tab.addEventListener('click', () => cloud.start());
        });
        dom.accountBtn.addEventListener('click', async () => {
            dom.accountBtn.disabled = true;
            await (cloud.state.email ? cloud.signOut() : cloud.signIn());
            dom.accountBtn.disabled = false;
        });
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
    }

    /** Mostra o que chegou de outro aparelho sem tirar o usuário de onde está. */
    _refreshSongs() {
        const { list, song } = this.dom.views;
        if (!list.hidden) {
            this._renderList();
        } else if (!song.hidden) {
            const current = this.store.get(this.song.id);
            if (!current) {
                this._showList();
                this._setStatus([{ text: `"${this.dom.headings.song.textContent}" foi removida em outro aparelho.` }]);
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

    _showList() {
        this.song = null;
        this._setStatus([]);
        this._renderList();
        this._showView('list');
    }

    _renderList() {
        const query = this.dom.search.value;
        const songs = this.store.search(query);

        this.dom.list.replaceChildren(...songs.map(song => {
            const button = el('button', 'repertoire-item');
            button.type = 'button';
            button.append(
                el('span', 'repertoire-item-title', song.title),
                el('span', 'repertoire-item-artist', song.artist),
                el('span', 'repertoire-item-key', `Tom ${song.playKey || song.key}`)
            );
            button.addEventListener('click', () => this._openSong(song.id));
            const item = el('li');
            item.appendChild(button);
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

    _openSong(id) {
        const song = this.store.get(id);
        if (!song) {
            this._showList();
            return;
        }
        this._loadSong(song);
        this._showView('song');
    }

    _loadSong(song) {
        this.song = song;
        const { title, artist, composer, capo, key } = this.song;
        this.lines = parseChordSheet(this.song.content);
        this.keyOptions = getKeyOptions(key);
        this.playKey = this.keyOptions.includes(this.song.playKey) ? this.song.playKey : key;

        this.dom.headings.song.textContent = title;
        this.dom.songMeta.textContent = [
            artist,
            composer && composer !== artist ? `Composição: ${composer}` : '',
            capo ? `Capotraste na ${capo}ª casa` : ''
        ].filter(Boolean).join(' • ');
        this.dom.keyLabel.textContent = `Tom (original ${key}):`;
        this.dom.keySelect.replaceChildren(...this.keyOptions.map(name => option(name, name)));

        this._renderSong();
    }

    _renderSong() {
        this.dom.keySelect.value = this.playKey;
        this._renderChords();
        this._renderSheet();
    }

    _setPlayKey(key) {
        if (!this.store.get(this.song.id)) { // removida em outro aparelho há instantes
            this._showList();
            return;
        }
        this.playKey = key;
        this.song = this.store.save({ id: this.song.id, playKey: key });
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
        const [instrumentId, tuningId] = this.dom.instrumentSelect.value.split('/');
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
            card.appendChild(el('span', 'chord-card-notes', notes.join(' ')));
            return card;
        }));
    }

    _renderSheet() {
        const blocks = [];
        let block = null;
        this.lines.forEach(line => {
            if (line.type === 'blank') {
                block = null;
                return;
            }
            // Cada parte da música vira um bloco, para o título não se separar da letra
            if (!block || line.type === 'section') {
                block = el('div', 'song-block');
                blocks.push(block);
            }
            if (line.type === 'section') {
                block.appendChild(el('h3', 'song-section', line.label));
                blocks.push(block = el('div', 'song-block'));
            } else if (line.type === 'tab') {
                block.appendChild(el('pre', 'song-tab', line.text));
            } else {
                block.appendChild(this._createLine(line));
            }
        });
        this.dom.sheet.replaceChildren(...blocks.filter(b => b.childNodes.length));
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
        button.tabIndex = -1;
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
        this._showList();
        this._setStatus([{ text: `"${title}" foi removida.` }]);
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
