/**
 * Song.js
 * Campos de uma cifra que são guardados na conta do usuário.
 * Usado pelo navegador e pela função do servidor (server/repertoire.js).
 */

/** `shared` (true) libera a leitura para quem tiver o link da cifra. */
export const SONG_FIELDS = ['title', 'artist', 'composer', 'capo', 'key', 'playKey', 'content', 'shared'];

/** Só os campos conhecidos e preenchidos, sempre na mesma ordem. */
export function pickSong(song) {
    return Object.fromEntries(SONG_FIELDS
        .filter(field => song[field] !== undefined && song[field] !== null && song[field] !== '')
        .map(field => [field, song[field]]));
}

/** Mesma cifra, sem contar o tom escolhido para tocar nem o compartilhamento. */
export function hasSameContent(a, b) {
    const text = (song) => JSON.stringify(pickSong({ ...song, playKey: undefined, shared: undefined }));
    return text(a) === text(b);
}
