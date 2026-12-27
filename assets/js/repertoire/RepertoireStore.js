/**
 * RepertoireStore.js
 * Guarda as cifras do usuário no próprio navegador (localStorage).
 * Com login, o RepertoireSync mantém esta cópia igual à da conta.
 * As letras nunca fazem parte do site publicado.
 */

export const STORAGE_KEY = 'mychords_repertoire';

const normalize = (text) => (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export const createSongId = () =>
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class RepertoireStore {
    constructor(storage = window.localStorage) {
        this.storage = storage;
        /** Chamado quando o usuário muda algo neste aparelho. */
        this.onUserChange = () => {};
    }

    /** Todas as cifras, em ordem alfabética. */
    list() {
        return this._read().sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
    }

    /** Busca por título ou artista, sem diferenciar acentos. */
    search(query) {
        const terms = normalize(query).split(/\s+/).filter(Boolean);
        return this.list().filter(song => {
            const text = normalize(`${song.title} ${song.artist}`);
            return terms.every(term => text.includes(term));
        });
    }

    get(id) {
        return this._read().find(song => song.id === id) || null;
    }

    /** Já existe uma cifra com o mesmo título e artista? */
    findSame({ title, artist }) {
        return this._read().find(song =>
            normalize(song.title) === normalize(title) && normalize(song.artist) === normalize(artist)
        ) || null;
    }

    /** Cria (sem id) ou atualiza (com id) uma cifra. */
    save(song) {
        const songs = this._read();
        const index = songs.findIndex(item => item.id === song.id);
        const saved = index === -1
            ? { ...song, id: createSongId() }
            : { ...songs[index], ...song };
        if (index === -1) songs.push(saved);
        else songs[index] = saved;
        this._write(songs);
        this.onUserChange();
        return saved;
    }

    remove(id) {
        this.drop(id);
        this.onUserChange();
    }

    // ---------- Usados pela sincronização: não contam como mudança do usuário ----------

    /** Grava a cifra exatamente como veio, com o id dela. */
    put(song) {
        this._write([...this._read().filter(item => item.id !== song.id), song]);
    }

    drop(id) {
        this._write(this._read().filter(song => song.id !== id));
    }

    _read() {
        try {
            const songs = JSON.parse(this.storage.getItem(STORAGE_KEY));
            return Array.isArray(songs) ? songs : [];
        } catch (err) {
            console.error('[RepertoireStore] Repertório ilegível:', err);
            return [];
        }
    }

    _write(songs) {
        try {
            this.storage.setItem(STORAGE_KEY, JSON.stringify(songs));
        } catch (err) {
            console.error('[RepertoireStore] Falha ao salvar:', err);
            throw new Error('o navegador não permitiu salvar (armazenamento cheio ou bloqueado)');
        }
    }
}
