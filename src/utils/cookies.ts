// =============================================================================
// src/utils/cookies.ts
// Cookies d'authentification : jeton d'accès + jeton de rafraîchissement.
// - HttpOnly : inaccessibles au JavaScript du navigateur (protection XSS)
// - Secure   : HTTPS uniquement en production
// - SameSite : configurable (voir COOKIE_SAMESITE), "strict" par défaut
// Le cookie de rafraîchissement est limité au chemin /api/auth : il n'est
// jamais envoyé avec les autres requêtes, ce qui réduit son exposition.
// =============================================================================
import type { CookieOptions, Response } from 'express';
import { env, isProd } from '../config/env.js';

export const ACCESS_COOKIE = 'cc_access';
export const REFRESH_COOKIE = 'cc_refresh';

const REFRESH_COOKIE_PATH = '/api/auth';

/** Réglages communs aux deux cookies. */
const baseOptions: CookieOptions = {
  httpOnly: true,
  // SameSite=None est refusé par les navigateurs sans Secure : on le force
  secure: isProd || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
};

/** Dépose les deux cookies après une connexion ou un rafraîchissement. */
export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...baseOptions,
    path: '/',
    maxAge: env.JWT_ACCESS_TTL_MINUTES * 60 * 1000,
  });

  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseOptions,
    path: REFRESH_COOKIE_PATH,
    maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

/**
 * Supprime les deux cookies (déconnexion).
 * Le navigateur ne supprime un cookie que si le chemin et les options
 * correspondent à ceux utilisés à sa création : on réutilise donc les mêmes.
 */
export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { ...baseOptions, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseOptions, path: REFRESH_COOKIE_PATH });
}