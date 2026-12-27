/**
 * RepertoireSync.js
 * Mantém as cifras deste aparelho iguais às da conta do usuário.
 *
 * Para cada cifra, guarda a última versão recebida do servidor e um resumo do
 * conteúdo daquele momento. Comparando os dois lados com esse registro, dá para
 * saber quem mudou. Se os dois mudaram, nenhuma edição é descartada.
 */

import { pickSong, hasSameContent } from './Song.js';
import { createSongId } from './RepertoireStore.js';

const STORAGE_KEY = 'mychords_repertoire_sync';
const MAX_PASSES = 4;

/** Resumo curto (FNV-1a) para perceber mudanças sem guardar a letra duas vezes. */
function fingerprint(song) {
    if (!song) return '';
    const text = JSON.stringify(pickSong(song));
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return `${text.length}:${(hash >>> 0).toString(36)}`;
}

/** O que se sabe da cifra no servidor depois de enviá-la ou recebê-la. */
const createRecord = (version, song) => ({ version, print: fingerprint(song), shared: Boolean(song?.shared) });

export class RepertoireSync {
    /**
     * @param {Object} options
     * @param {RepertoireStore} options.store
     * @param {{list: Function, save: Function}} options.api
     * @param {string} options.uid
     */
    constructor({ store, api, uid, storage = window.localStorage }) {
        this.store = store;
        this.api = api;
        this.uid = uid;
        this.storage = storage;
    }

    /** O aparelho já foi ligado a alguma conta? */
    static isLinked(storage = window.localStorage) {
        return Boolean(storage.getItem(STORAGE_KEY));
    }

    /** O servidor já confirmou que o link desta cifra está ativo? */
    isShared(id) {
        const { uid, items } = this._readBase();
        return uid === this.uid && Boolean(items[id]?.shared);
    }

    /** @returns {Promise<boolean>} se alguma cifra deste aparelho mudou */
    async run() {
        this.changedHere = false;
        this._leaveOtherAccount();
        for (let pass = 0; pass < MAX_PASSES; pass++) {
            if (await this._pass()) return this.changedHere;
        }
        throw new Error('As cifras estão mudando em outro aparelho. Tente de novo em instantes.');
    }

    /**
     * Desliga o aparelho da conta. As cifras já guardadas no servidor saem daqui;
     * as que têm mudança não enviada ficam.
     * @returns {number} quantas ficaram
     */
    unlink() {
        this._dropSaved(this._readBase().items);
        this.storage.removeItem(STORAGE_KEY);
        return this.store.list().length;
    }

    _leaveOtherAccount() {
        const base = this._readBase();
        if (base.uid === this.uid) return;
        this._dropSaved(base.items);
        this._writeBase({});
        if (Object.keys(base.items).length) this.changedHere = true;
    }

    _dropSaved(items) {
        Object.entries(items).forEach(([id, { print }]) => {
            const song = this.store.get(id);
            if (song && fingerprint(song) === print) this.store.drop(id);
        });
    }

    /** Uma comparação completa. Devolve false se outro aparelho gravou no meio e é preciso repetir. */
    async _pass() {
        const remote = new Map((await this.api.list()).map(item => [item.id, item]));
        const { items } = this._readBase();
        this._joinTwins(remote, items);

        let isDone = true;
        const ids = new Set([...remote.keys(), ...Object.keys(items), ...this.store.list().map(song => song.id)]);
        for (const id of ids) {
            const local = this.store.get(id);
            const there = remote.get(id);
            const known = there ? items[id] : undefined; // sumiu do servidor: vale como nova
            const action = this._decide(local, there, known);
            if (action === 'none') {
                const isShared = Boolean(there?.data?.shared);
                if (!known || known.shared === isShared) continue;
                known.shared = isShared; // registro de antes de existir o compartilhamento
            } else if (action === 'forget') {
                delete items[id];
            } else if (action === 'receive' || action === 'keep-both') {
                if (action === 'keep-both') {
                    this.store.put({
                        ...local,
                        id: createSongId(),
                        title: `${local.title} (cópia deste aparelho)`,
                        shared: undefined // o link compartilhado continua sendo o da original
                    });
                    isDone = false; // a cópia sobe na próxima passada
                }
                this._receive(there, items);
            } else if (action === 'send') {
                const version = await this.api.save(id, there ? there.version : 0, local && pickSong(local));
                if (version) items[id] = createRecord(version, local);
                else isDone = false;
            }
            this._writeBase(items);
        }
        return isDone;
    }

    _decide(local, there, known) {
        const remoteSong = there && there.data;
        if (!local && !remoteSong) return 'forget';
        const changedHere = known ? fingerprint(local) !== known.print : Boolean(local);
        const changedThere = Boolean(there) && there.version !== known?.version;

        if (!changedThere) return changedHere ? 'send' : 'none';
        if (!changedHere) return 'receive';
        // Os dois lados mudaram: uma edição sempre vence uma remoção
        if (!local) return 'receive';
        if (!remoteSong) return 'send';
        if (hasSameContent(local, remoteSong)) return known ? 'send' : 'receive'; // só diferem o tom de tocar ou o compartilhamento
        return 'keep-both';
    }

    _receive({ id, version, data }, items) {
        if (data) this.store.put({ ...data, id });
        else this.store.drop(id);
        items[id] = createRecord(version, data);
        this.changedHere = true;
    }

    /** A mesma cifra importada em dois aparelhos antes do login vira uma só. */
    _joinTwins(remote, items) {
        this.store.list().filter(song => !remote.has(song.id)).forEach(song => {
            const twin = [...remote.values()].find(item =>
                item.data && !this.store.get(item.id) && !items[item.id] && hasSameContent(item.data, song));
            if (!twin) return;
            this._receive(twin, items);
            this.store.drop(song.id);
            delete items[song.id];
        });
        this._writeBase(items);
    }

    _readBase() {
        try {
            const base = JSON.parse(this.storage.getItem(STORAGE_KEY));
            if (base && base.items) return base;
        } catch (err) {
            console.error('[RepertoireSync] Registro ilegível:', err);
        }
        return { uid: null, items: {} };
    }

    _writeBase(items) {
        this.storage.setItem(STORAGE_KEY, JSON.stringify({ uid: this.uid, items }));
    }
}
