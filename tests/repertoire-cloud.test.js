import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { firebaseVerifier, isAllowed } from '../server/auth.js';
import { handleRepertoire } from '../server/repertoire.js';
import { RepertoireStore } from '../assets/js/repertoire/RepertoireStore.js';
import { RepertoireSync } from '../assets/js/repertoire/RepertoireSync.js';
import { createApi } from '../assets/js/repertoire/RepertoireCloud.js';

const SONG = { title: 'Teste', artist: 'Autor', key: 'C', playKey: 'C', content: 'C  G\nla la' };

function memoryStorage() {
    const data = new Map();
    return {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
        removeItem: (key) => data.delete(key)
    };
}

function memoryDatabase() {
    const rows = new Map();
    return {
        rows,
        list: async (uid) => [...rows.values()].filter(row => row.uid === uid).map(({ id, version, data }) => ({ id, version, data })),
        getShared: async (id) => [...rows.values()].find(row => row.id === id && row.data?.shared)?.data ?? null,
        async save(uid, id, version, data) {
            const row = rows.get(`${uid}/${id}`);
            if (row && row.version !== version) return null;
            const next = row ? row.version + 1 : 1;
            rows.set(`${uid}/${id}`, { uid, id, version: next, data });
            return next;
        }
    };
}

/** Um servidor em memória; o token é o próprio usuário. */
function createServer() {
    const db = memoryDatabase();
    const verify = async (token) => ({ uid: token, email: `${token}@teste.com`, emailVerified: true });
    const send = (url, options) => handleRepertoire(new Request(new URL(url, 'http://teste'), options), { verify, allowed: '*', db });
    const device = (uid = 'ana', storage = memoryStorage()) => {
        const store = new RepertoireStore(storage);
        const link = { send };
        const api = createApi(async () => uid, (...args) => link.send(...args));
        return { store, storage, link, sync: new RepertoireSync({ store, storage, uid, api }) };
    };
    return { db, send, device };
}

const titles = ({ store }) => store.list().map(song => song.title);

test('a cifra chega ao outro aparelho, com edição e remoção', async () => {
    const { device } = createServer();
    const [phone, desktop] = [device(), device()];
    const { id } = phone.store.save(SONG);
    await phone.sync.run();
    assert.equal(await desktop.sync.run(), true);
    assert.deepEqual(desktop.store.get(id), { ...SONG, id });

    desktop.store.save({ id, playKey: 'D' });
    assert.equal(await desktop.sync.run(), false);
    await phone.sync.run();
    assert.equal(phone.store.get(id).playKey, 'D');

    phone.store.remove(id);
    await phone.sync.run();
    await desktop.sync.run();
    assert.deepEqual(titles(desktop), []);
});

test('sem mudanças, nada é gravado', async () => {
    const { device, db } = createServer();
    const phone = device();
    const { id } = phone.store.save(SONG);
    await phone.sync.run();
    await phone.sync.run();
    assert.equal(db.rows.get(`ana/${id}`).version, 1);
});

test('duas edições da mesma cifra são mantidas', async () => {
    const { device } = createServer();
    const [phone, desktop] = [device(), device()];
    const { id } = phone.store.save(SONG);
    await phone.sync.run();
    await desktop.sync.run();
    phone.store.save({ id, content: 'C  F\ncelular' });
    desktop.store.save({ id, content: 'C  Am\ncomputador' });
    await phone.sync.run();
    await desktop.sync.run();
    await phone.sync.run();
    for (const { store } of [phone, desktop]) {
        assert.deepEqual(store.list().map(song => song.content).sort(), ['C  Am\ncomputador', 'C  F\ncelular']);
    }
    assert.deepEqual(titles(phone), ['Teste', 'Teste (cópia deste aparelho)']);
});

test('edição vence remoção, nos dois sentidos', async () => {
    for (const editorSyncsFirst of [true, false]) {
        const { device } = createServer();
        const [editor, remover] = [device(), device()];
        const { id } = editor.store.save(SONG);
        await editor.sync.run();
        await remover.sync.run();
        editor.store.save({ id, content: 'Am\neditada' });
        remover.store.remove(id);
        const order = editorSyncsFirst ? [editor, remover, editor] : [remover, editor, remover];
        for (const { sync } of order) await sync.run();
        for (const { store } of [editor, remover]) assert.equal(store.get(id).content, 'Am\neditada');
    }
});

test('a mesma cifra importada em dois aparelhos antes do login não duplica', async () => {
    const { device } = createServer();
    const [phone, desktop] = [device(), device()];
    phone.store.save(SONG);
    desktop.store.save({ ...SONG, playKey: 'E' });
    await phone.sync.run();
    await desktop.sync.run();
    await phone.sync.run();
    assert.deepEqual(titles(phone), ['Teste']);
    assert.deepEqual(phone.store.list(), desktop.store.list());
});

test('sem conexão, a mudança fica no aparelho e sobe depois', async () => {
    const { device, db, send } = createServer();
    const phone = device();
    phone.link.send = async () => { throw new TypeError('offline'); };
    const { id } = phone.store.save(SONG);
    await assert.rejects(phone.sync.run(), /Sem conexão/);
    assert.deepEqual(titles(phone), ['Teste']);
    phone.link.send = send;
    await phone.sync.run();
    assert.equal(db.rows.get(`ana/${id}`).data.title, 'Teste');
});

test('servidor esvaziado não apaga as cifras do aparelho', async () => {
    const { device, db } = createServer();
    const phone = device();
    phone.store.save(SONG);
    await phone.sync.run();
    db.rows.clear();
    await phone.sync.run();
    assert.deepEqual(titles(phone), ['Teste']);
    assert.equal(db.rows.size, 1);
});

test('sair retira do aparelho só o que já está na conta', async () => {
    const { device } = createServer();
    const phone = device();
    phone.store.save(SONG);
    await phone.sync.run();
    phone.store.save({ ...SONG, title: 'Não enviada' });
    assert.equal(phone.sync.unlink(), 1);
    assert.deepEqual(titles(phone), ['Não enviada']);
    await phone.sync.run();
    assert.deepEqual(titles(phone), ['Não enviada', 'Teste']);
});

test('as cifras de uma conta não passam para outra', async () => {
    const { device, db } = createServer();
    const ana = device('ana');
    ana.store.save(SONG);
    await ana.sync.run();
    const bia = device('bia', ana.storage); // mesmo navegador, sem ter saído da conta
    await bia.sync.run();
    assert.deepEqual(titles(bia), []);
    assert.deepEqual([...db.rows.values()].map(row => row.uid), ['ana']);
});

test('o link só abre para outras pessoas enquanto a cifra está compartilhada', async () => {
    const { device, send } = createServer();
    const ana = device();
    const { id } = ana.store.save(SONG);
    const other = ana.store.save({ ...SONG, title: 'Particular' });
    const open = async (songId) => {
        const response = await send(`/api/repertoire?cifra=${songId}`, { method: 'GET' });
        return response.ok ? (await response.json()).song : response.status;
    };
    await ana.sync.run();
    assert.equal(await open(id), 404);

    ana.store.save({ id, shared: true });
    assert.equal(ana.sync.isShared(id), false); // só vale depois que o servidor confirma
    await ana.sync.run();
    assert.equal(ana.sync.isShared(id), true);
    assert.deepEqual(await open(id), SONG);
    assert.equal(await open(other.id), 404);

    ana.store.save({ id, shared: undefined });
    await ana.sync.run();
    assert.equal(await open(id), 404);

    ana.store.save({ id, shared: true });
    await ana.sync.run();
    ana.store.remove(id);
    await ana.sync.run();
    assert.equal(await open(id), 404);
});

test('o aparelho só considera o link ativo quando o envio chega', async () => {
    const { device } = createServer();
    const ana = device();
    const { id } = ana.store.save(SONG);
    await ana.sync.run();

    const { send } = ana.link;
    ana.link.send = async (url, options) => (options.method === 'PUT' ? new Response('{}', { status: 500 }) : send(url, options));
    ana.store.save({ id, shared: true });
    await assert.rejects(ana.sync.run(), /500/);
    assert.equal(ana.sync.isShared(id), false);

    ana.link.send = send;
    await ana.sync.run();
    assert.equal(ana.sync.isShared(id), true);

    // Registro de uma versão anterior do site, sem a informação do link
    const key = 'mychords_repertoire_sync';
    const base = JSON.parse(ana.storage.getItem(key));
    delete base.items[id].shared;
    ana.storage.setItem(key, JSON.stringify(base));
    await ana.sync.run();
    assert.equal(ana.sync.isShared(id), true);
});

test('a API recusa pedidos inválidos', async () => {
    const { send } = createServer();
    const put = async (body, headers = { Authorization: 'Bearer ana' }) =>
        (await send('/api/repertoire', { method: 'PUT', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })).status;
    assert.equal(await put({ id: 'a', version: 0, data: SONG }, {}), 401);
    assert.equal(await put('{'), 400);
    assert.equal(await put('null'), 400);
    assert.equal(await put({ id: '../a', version: 0, data: SONG }), 400);
    assert.equal(await put({ id: 'a', version: -1, data: SONG }), 400);
    assert.equal(await put({ id: 'a', version: 0, data: { title: 'sem cifra' } }), 400);
    assert.equal(await put({ id: 'a', version: 0, data: { ...SONG, capo: { a: 1 } } }), 400);
    assert.equal(await put({ id: 'a', version: 0, data: { ...SONG, shared: 'sim' } }), 400);
    assert.equal(await put({ id: 'a', version: 0, data: { ...SONG, content: 'x'.repeat(200_001) } }), 413);
    assert.equal(await put({ id: 'a', version: 0, data: SONG }), 200);
    assert.equal(await put({ id: 'a', version: 0, data: SONG }), 409);
    assert.equal((await send('/api/repertoire', { method: 'DELETE' })).status, 405);
});

test('só aceita tokens do Firebase deste projeto', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    const verify = firebaseVerifier('projeto', publicKey);
    const token = (project = 'projeto', key = privateKey, exp = '1h') =>
        new SignJWT({ email: 'a@teste.com', email_verified: true })
            .setProtectedHeader({ alg: 'RS256' }).setSubject('u1').setIssuedAt()
            .setIssuer(`https://securetoken.google.com/${project}`).setAudience(project)
            .setExpirationTime(exp).sign(key);
    assert.deepEqual(await verify(await token()), { uid: 'u1', email: 'a@teste.com', emailVerified: true });
    await assert.rejects(async () => verify(await token('outro')));
    await assert.rejects(async () => verify(await token('projeto', other.privateKey)));
    await assert.rejects(async () => verify(await token('projeto', privateKey, '-1h')));
});

test('lista de e-mails liberados', () => {
    const user = { email: 'Ana@teste.com', emailVerified: true };
    assert.equal(isAllowed(user, 'x@y.com, ana@teste.com'), true);
    assert.equal(isAllowed({ ...user, emailVerified: false }, 'ana@teste.com'), false);
    assert.equal(isAllowed({ uid: 'u' }, 'ana@teste.com'), false);
    assert.equal(isAllowed(user, ''), false);
    assert.equal(isAllowed(user, '*'), true);
});
