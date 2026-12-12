// =============================================================================
// src/middlewares/authenticate.ts
// Protège les routes privées : vérifie le jeton d'accès, contrôle l'état du
// compte en base, puis renseigne req.user (userId, institutionId, role).
// Express 5 : un middleware async qui échoue transmet l'erreur automatiquement
// à errorHandler, aucun try/catch n'est nécessaire.
// =============================================================================
import type { Request, RequestHandler } from 'express';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/tokens.js';

/**
 * Extrait le jeton d'accès : cookie HttpOnly en priorité (cas du frontend),
 * sinon en-tête "Authorization: Bearer <jeton>" (outils de test, clients non-navigateur).
 */
function extractAccessToken(req: Request): string | undefined {
  const fromCookie: unknown = req.cookies?.[ACCESS_COOKIE];
  if (typeof fromCookie === 'string' && fromCookie.length > 0) return fromCookie;

  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token.length > 0) return token;
  }

  return undefined;
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const token = extractAccessToken(req);
  if (!token) {
    throw AppError.unauthorized('Authentification requise');
  }

  // 1. Signature, expiration, émetteur, audience (lève 401 si invalide)
  const payload = verifyAccessToken(token);

  // 2. L'état réel du compte en base fait foi, pas le contenu du jeton
  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, institutionId: true, role: true, status: true, suspendedUntil: true },
  });

  // Compte supprimé, ou jeton émis pour un autre établissement
  if (!user || user.institutionId !== payload.institutionId) {
    throw AppError.unauthorized('Jeton invalide', 'INVALID_TOKEN');
  }

  switch (user.status) {
    case 'PENDING':
      throw AppError.forbidden('Veuillez confirmer votre adresse e-mail', 'EMAIL_NOT_VERIFIED');

    case 'BANNED':
      throw AppError.forbidden('Ce compte a été banni', 'ACCOUNT_BANNED');

    case 'SUSPENDED': {
      const stillSuspended = user.suspendedUntil === null || user.suspendedUntil > new Date();
      if (stillSuspended) {
        throw AppError.forbidden('Ce compte est temporairement suspendu', 'ACCOUNT_SUSPENDED');
      }
      // Suspension arrivée à échéance : on réactive le compte automatiquement
      await prisma.user.update({
        where: { id: user.id },
        data: { status: 'ACTIVE', suspendedUntil: null },
      });
      break;
    }

    case 'ACTIVE':
      break;
  }

  // 3. Identité fiable pour la suite de la requête (rôle lu en base)
  req.user = { userId: user.id, institutionId: user.institutionId, role: user.role };
  next();
};