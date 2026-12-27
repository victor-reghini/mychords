/**
 * RepertoireCloud.js
 * Conta do usuário no repertório: login com Google e envio das mudanças.
 * O SDK de login só é carregado quando o repertório é aberto, e o site continua
 * funcionando sem conta quando o servidor não está configurado.
 */

import { RepertoireSync } from './RepertoireSync.js';

const API_URL = '/api/repertoire';
const FIREBASE_URL = new URL('../../vendor/firebase/firebase-auth.min.js', import.meta.url).href;
const SYNC_DELAY = 1200; // junta mudanças seguidas, como vários toques no botão de tom
const REQUEST_TIMEOUT = 20000;
const LOCK_TIMEOUT = 8000; // espera por outra aba, que pode ter sido congelada pelo navegador

const API_ERRORS = {
    401: 'Sua sessão expirou. Saia e entre de novo.',
    403: 'Este e-mail não está liberado para guardar cifras no servidor.',
    413: 'Uma das cifras é grande demais para ser enviada.',
    503: 'O servidor do repertório ainda não foi configurado.'
};

const LOGIN_ERRORS = {
    'auth/popup-blocked': 'O navegador bloqueou a janela de login. Libere os pop-ups deste site e tente de novo.',
    'auth/unauthorized-domain': 'Este endereço ainda não foi autorizado no Firebase.',
    'auth/network-request-failed': 'Sem conexão para entrar. Tente de novo em instantes.'
};

function describeSyncError(err) {
    if (err instanceof SyntaxError) return 'O servidor deu uma resposta inesperada.';
    if (err.name === 'TimeoutError') return 'Outra aba do MyChords não terminou de enviar. Feche as outras abas e tente de novo.';
    return err.message;
}

export function createApi(getToken, send = (...args) => fetch(...args)) {
    const call = async (options) => {
        let response;
        try {
            const headers = { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' };
            response = await send(API_URL, { ...options, headers, signal: AbortSignal.timeout?.(REQUEST_TIMEOUT) });
        } catch (err) {
            throw new Error('Sem conexão com o servidor.', { cause: err });
        }
        if (response.ok || response.status === 409) return response;
        throw new Error(API_ERRORS[response.status] || `O servidor respondeu com erro (${response.status}).`);
    };
    return {
        list: async () => (await (await call({ method: 'GET' })).json()).songs,
        /** Nova versão gravada, ou null se outro aparelho mudou a cifra antes. */
        save: async (id, version, data) => {
            const response = await call({ method: 'PUT', body: JSON.stringify({ id, version, data }) });
            return response.status === 409 ? null : (await response.json()).version;
        }
    };
}

export class RepertoireCloud {
    /** @param {RepertoireStore} store */
    constructor(store) {
        this.store = store;
        this.state = { status: 'off' };
        /** @type {(state: {status: string, email?: string, message?: string}) => void} */
        this.onState = () => {};
        /** Chamado quando a sincronização muda alguma cifra deste aparelho. */
        this.onSongsChanged = () => {};
        /** Resolve quando já se sabe se há login e, se houver, o que está na conta. */
        this.settled = new Promise(resolve => { this._settle = resolve; });
    }

    /** Cifra que outra pessoa compartilhou por link, ou null. */
    async getShared(id) {
        const response = await fetch(`${API_URL}?cifra=${encodeURIComponent(id)}`);
        return response.ok ? (await response.json()).song : null;
    }

    /** O link desta cifra está ativo no servidor? */
    isShared(id) {
        return Boolean(this.sync?.isShared(id));
    }

    /** Envia as mudanças agora. @returns {Promise<boolean>} se estão guardadas na conta */
    async flush() {
        clearTimeout(this.timer); // o envio agendado seria repetido
        while (this.running) await this.running;
        await this._run();
        return this.state.status === 'saved';
    }

    /** Pode ser chamado a cada abertura do repertório; só conecta uma vez. */
    start() {
        this.starting ??= this._connect().catch(err => {
            console.error('[RepertoireCloud] Conta indisponível:', err);
            this.starting = null; // tenta de novo na próxima abertura
            this._settle();
            if (RepertoireSync.isLinked()) {
                this._setState('error', 'Não foi possível abrir sua conta agora.');
            }
        });
        return this.starting;
    }

    async _connect() {
        const response = await fetch(`${API_URL}?config`);
        if (!response.ok) throw new Error(`configuração: ${response.status}`);
        const { apiKey, projectId } = await response.json();

        this.firebase = await import(FIREBASE_URL);
        const app = this.firebase.initializeApp({ apiKey, projectId, authDomain: `${projectId}.firebaseapp.com` });
        this.auth = this.firebase.getAuth(app);
        this.auth.languageCode = 'pt-BR';

        this.store.onUserChange = () => this._schedule(SYNC_DELAY);
        window.addEventListener('online', () => this._schedule(0));
        document.addEventListener('visibilitychange', () => {
            // Ao sair da página, envia já; ao voltar, busca o que mudou em outro aparelho
            this._schedule(0);
        });
        this.firebase.onAuthStateChanged(this.auth, (user) => this._setUser(user));
    }

    async signIn() {
        const provider = new this.firebase.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
            await this.firebase.signInWithPopup(this.auth, provider);
        } catch (err) {
            if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(err.code)) return;
            console.error('[RepertoireCloud] Erro no login:', err);
            this._setState('signed-out', LOGIN_ERRORS[err.code] || 'Não foi possível entrar. Tente de novo.');
        }
    }

    async signOut() {
        const { sync } = this;
        await this._run(); // última chance de enviar mudanças pendentes
        this.sync = null;
        clearTimeout(this.timer);
        await this.running;
        const kept = sync ? await this._withLock(() => sync.unlink()) : 0;
        this.signOutMessage = kept
            ? `Você saiu. ${kept === 1 ? '1 cifra não foi enviada e continua' : `${kept} cifras não foram enviadas e continuam`} só neste aparelho.`
            : 'Você saiu. Suas cifras continuam guardadas na sua conta.';
        await this.firebase.signOut(this.auth);
        this.onSongsChanged();
    }

    _setUser(user) {
        this.email = user ? user.email : undefined;
        if (!user) {
            this.sync = null;
            this._setState('signed-out', this.signOutMessage);
            this.signOutMessage = undefined;
            return;
        }
        this.sync = new RepertoireSync({
            store: this.store,
            api: createApi(() => user.getIdToken()),
            uid: user.uid
        });
        this._schedule(0);
    }

    _schedule(delay) {
        if (!this.sync) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this._run(), delay);
    }

    /** Uma sincronização por vez; um pedido no meio dispara outra no fim. */
    _run() {
        if (this.running) {
            this.runAgain = true;
            return this.running;
        }
        this.running = this._synchronize().finally(() => {
            this.running = null;
            if (this.runAgain) {
                this.runAgain = false;
                this._schedule(0);
            }
        });
        return this.running;
    }

    async _synchronize() {
        const { sync } = this;
        if (!sync) return;
        this._setState('syncing');
        try {
            const hasChanges = await this._withLock(() => sync.run(), { signal: AbortSignal.timeout?.(LOCK_TIMEOUT) });
            if (hasChanges) this.onSongsChanged();
            if (this.sync === sync) this._setState('saved');
        } catch (err) {
            console.error('[RepertoireCloud] Erro ao sincronizar:', err);
            this.onSongsChanged(); // parte das cifras pode ter chegado
            if (this.sync === sync) {
                this._setState('error', describeSyncError(err));
            }
        }
    }

    /** Impede que duas abas mexam no repertório deste aparelho ao mesmo tempo. */
    _withLock(action, options = {}) {
        return navigator.locks ? navigator.locks.request('mychords-repertoire', options, action) : action();
    }

    _setState(status, message) {
        this.state = { status, email: this.email, message };
        this.onState(this.state);
        if (status !== 'syncing') this._settle();
    }
}
