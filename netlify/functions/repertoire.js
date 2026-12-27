/**
 * repertoire.js
 * /api/repertoire: guarda o repertório de cada usuário no Neon.
 * GET ?config devolve a configuração pública do login e GET ?cifra=ID, uma cifra
 * compartilhada. Os demais pedidos exigem login.
 */

import { neon } from '@neondatabase/serverless';
import { firebaseVerifier } from '../../server/auth.js';
import { createDatabase, handleRepertoire, reply } from '../../server/repertoire.js';

let database = null;
let verify = null; // reaproveita as chaves do Google entre chamadas

export default async (req) => {
    const { DATABASE_URL, FIREBASE_API_KEY, FIREBASE_PROJECT_ID, ALLOWED_EMAILS } = process.env;
    if (!DATABASE_URL || !FIREBASE_API_KEY || !FIREBASE_PROJECT_ID || !ALLOWED_EMAILS) {
        return reply(503, { error: 'nao-configurado' });
    }
    if (req.method === 'GET' && new URL(req.url).searchParams.has('config')) {
        return reply(200, { apiKey: FIREBASE_API_KEY, projectId: FIREBASE_PROJECT_ID });
    }

    try {
        if (!database) {
            const sql = neon(DATABASE_URL);
            database = createDatabase((text, params) => sql.query(text, params));
        }
        verify ??= firebaseVerifier(FIREBASE_PROJECT_ID);
        return await handleRepertoire(req, { verify, allowed: ALLOWED_EMAILS, db: await database });
    } catch (err) {
        database = null; // a próxima chamada tenta conectar de novo
        console.error('[Repertoire] Erro:', err);
        return reply(500, { error: 'servidor' });
    }
};
