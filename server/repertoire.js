/**
 * repertoire.js
 * API do repertório: cada cifra é uma linha, com número de versão para que um
 * aparelho desatualizado não sobrescreva a mudança feita em outro.
 */

import { pickSong } from '../assets/js/repertoire/Song.js';
import { isAllowed } from './auth.js';

const MAX_BYTES = 200_000; // uma cifra comum tem de 2 a 6 KB

export const reply = (status, body) =>
    Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** @param {(text: string, params?: unknown[]) => Promise<object[]>} query */
export async function createDatabase(query) {
    await query(`create table if not exists mychords_songs (
        user_id    text not null,
        id         text not null,
        data       jsonb,
        version    integer not null,
        updated_at timestamptz not null default now(),
        primary key (user_id, id)
    )`);
    // Um link compartilhado aponta para uma única cifra, seja de quem for
    await query(`create unique index if not exists mychords_songs_shared
        on mychords_songs (id) where data->>'shared' = 'true'`);

    return {
        /** Cifras removidas voltam com data nula, para sumirem também dos outros aparelhos. */
        list: (uid) => query('select id, version, data from mychords_songs where user_id = $1', [uid]),

        /** Cifra que o dono liberou para quem tiver o link, ou null. */
        async getShared(id) {
            const [row] = await query("select data from mychords_songs where id = $1 and data->>'shared' = 'true'", [id]);
            return row ? row.data : null;
        },

        /** Grava se a versão ainda for a informada. Devolve a nova versão, ou null se outro aparelho mudou antes. */
        async save(uid, id, version, data) {
            const [row] = await query(
                `insert into mychords_songs as saved (user_id, id, data, version) values ($1, $2, $3::jsonb, 1)
                 on conflict (user_id, id) do update
                 set data = excluded.data, version = saved.version + 1, updated_at = now()
                 where saved.version = $4
                 returning version`,
                [uid, id, data && JSON.stringify(data), version]
            );
            return row ? Number(row.version) : null;
        }
    };
}

function readChange(text) {
    const { id, version, data } = JSON.parse(text);
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return null;
    if (!Number.isInteger(version) || version < 0) return null;
    if (data === null) return { id, version, data };
    if (typeof data !== 'object' || Array.isArray(data)) return null;

    const song = pickSong(data);
    const isValid = typeof song.title === 'string' && typeof song.content === 'string'
        && Object.entries(song).every(([field, value]) =>
            (field === 'shared' ? value === true : typeof value === 'string' || Number.isFinite(value)));
    return isValid ? { id, version, data: song } : null;
}

/** @param {{verify: Function, allowed: string, db: {list: Function, getShared: Function, save: Function}}} deps */
export async function handleRepertoire(req, { verify, allowed, db }) {
    if (req.method !== 'GET' && req.method !== 'PUT') return reply(405, { error: 'metodo' });

    // Única leitura sem login: uma cifra que o dono compartilhou
    const sharedId = new URL(req.url).searchParams.get('cifra');
    if (req.method === 'GET' && sharedId !== null) {
        const song = await db.getShared(sharedId);
        return song ? reply(200, { song: pickSong({ ...song, shared: undefined }) }) : reply(404, { error: 'nao-encontrada' });
    }

    const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return reply(401, { error: 'sem-login' });
    let user;
    try {
        user = await verify(token);
    } catch {
        return reply(401, { error: 'sessao-invalida' });
    }
    if (!isAllowed(user, allowed)) return reply(403, { error: 'nao-liberado' });

    if (req.method === 'GET') return reply(200, { songs: await db.list(user.uid) });

    const text = await req.text();
    if (new TextEncoder().encode(text).length > MAX_BYTES) return reply(413, { error: 'grande-demais' });
    let change = null;
    try {
        change = readChange(text);
    } catch {
        // JSON inválido: mesma resposta de formato errado
    }
    if (!change) return reply(400, { error: 'formato' });

    const version = await db.save(user.uid, change.id, change.version, change.data);
    return version ? reply(200, { version }) : reply(409, { error: 'conflito' });
}
