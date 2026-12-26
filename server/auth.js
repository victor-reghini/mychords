/**
 * auth.js
 * Confere o login do Firebase usando só as chaves públicas do Google:
 * não precisa de conta de serviço nem de outro segredo.
 */

import { createRemoteJWKSet, jwtVerify } from 'jose';

const GOOGLE_KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export function firebaseVerifier(projectId, keys = createRemoteJWKSet(new URL(GOOGLE_KEYS))) {
    return async (token) => {
        const { payload } = await jwtVerify(token, keys, {
            algorithms: ['RS256'],
            issuer: `https://securetoken.google.com/${projectId}`,
            audience: projectId,
            requiredClaims: ['sub', 'exp', 'iat']
        });
        if (!payload.sub) throw new Error('token sem usuário');
        return { uid: payload.sub, email: payload.email, emailVerified: payload.email_verified === true };
    };
}

/** @param {string} allowed e-mails separados por vírgula, ou * para qualquer conta */
export function isAllowed({ email, emailVerified }, allowed) {
    const list = allowed.split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
    if (list.includes('*')) return true;
    return emailVerified === true && typeof email === 'string' && list.includes(email.toLowerCase());
}
