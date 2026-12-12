// =============================================================================
// src/middlewares/authorize.ts
// Contrôle d'accès par rôle. À placer APRÈS "authenticate" dans la chaîne :
//   router.delete('/posts/:id', authenticate, requireAdmin, controller.remove)
// Refuse par défaut : sans utilisateur authentifié ou sans rôle autorisé,
// la requête est rejetée.
// =============================================================================
import type { Request, RequestHandler } from 'express';
import { AppError } from '../utils/AppError.js';
import type { AccessTokenPayload, UserRole } from '../utils/tokens.js';

/** Autorise uniquement les rôles listés (ex. authorize('ADMIN')). */
export const authorize =
  (...allowedRoles: UserRole[]): RequestHandler =>
  (req, _res, next) => {
    // Garde-fou : authorize utilisé sans authenticate devant lui
    if (!req.user) {
      throw AppError.unauthorized('Authentification requise');
    }

    if (!allowedRoles.includes(req.user.role)) {
      throw AppError.forbidden('Droits insuffisants pour cette action', 'INSUFFICIENT_ROLE');
    }

    next();
  };

/** Raccourci pour les routes réservées aux administrateurs. */
export const requireAdmin: RequestHandler = authorize('ADMIN');

/**
 * Retourne l'utilisateur authentifié de la requête, ou lève une erreur 401.
 * À utiliser dans les contrôleurs de routes protégées, à la place de req.user!.
 */
export function getAuthUser(req: Request): AccessTokenPayload {
  if (!req.user) {
    throw AppError.unauthorized('Authentification requise');
  }
  return req.user;
}