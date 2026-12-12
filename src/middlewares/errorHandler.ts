// =============================================================================
// src/middlewares/errorHandler.ts
// Gestion centralisée des erreurs. Format de réponse unique pour toute l'API :
//   { "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }
// =============================================================================
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError, z } from 'zod';
import { AppError } from '../utils/AppError.js';
import { logger } from '../lib/logger.js';
import { isProd } from '../config/env.js';

// --- Aides de typage ---------------------------------------------------------

/**
 * Reconnaît une erreur Prisma "connue" (doublon, enregistrement absent...).
 * On teste le nom et le code plutôt que d'importer la classe, ce qui reste
 * fiable quel que soit l'emplacement du client Prisma généré.
 */
function isPrismaKnownError(e: unknown): e is Error & { code: string } {
  return (
    e instanceof Error &&
    e.name === 'PrismaClientKnownRequestError' &&
    typeof (e as { code?: unknown }).code === 'string'
  );
}

/**
 * Erreurs HTTP levées par les middlewares Express (ex. JSON invalide, corps trop gros).
 * Retourne le statut 4xx si présent.
 */
function getClientHttpStatus(e: unknown): number | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const { status, statusCode } = e as { status?: unknown; statusCode?: unknown };
  const value = typeof status === 'number' ? status : statusCode;
  return typeof value === 'number' && value >= 400 && value < 500 ? value : undefined;
}

// --- 404 : route inexistante --------------------------------------------------

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`Route introuvable : ${req.method} ${req.path}`, 'ROUTE_NOT_FOUND'));
};

// --- Gestionnaire global ------------------------------------------------------

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // Si la réponse est déjà partie, on laisse Express fermer la connexion
  if (res.headersSent) {
    next(err);
    return;
  }

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Erreur interne du serveur';
  let details: unknown;

  if (err instanceof AppError) {
    // Erreur prévue par notre code
    status = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    // Données entrantes invalides : on renvoie les erreurs champ par champ
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Les données envoyées sont invalides';
    details = z.flattenError(err).fieldErrors;
  } else if (isPrismaKnownError(err)) {
    switch (err.code) {
      case 'P2002': // violation de contrainte d'unicité
        status = 409;
        code = 'ALREADY_EXISTS';
        message = 'Cette valeur existe déjà';
        break;
      case 'P2025': // enregistrement à modifier/supprimer introuvable
        status = 404;
        code = 'NOT_FOUND';
        message = 'Ressource introuvable';
        break;
      case 'P2003': // violation de clé étrangère
        status = 409;
        code = 'RELATED_RESOURCE_CONFLICT';
        message = 'Opération impossible : des éléments liés existent';
        break;
      // Tout autre code Prisma reste une erreur 500 (non exposée au client)
    }
  } else {
    const httpStatus = getClientHttpStatus(err);
    if (httpStatus !== undefined) {
      status = httpStatus;
      if ((err as { type?: unknown }).type === 'entity.parse.failed') {
        code = 'INVALID_JSON';
        message = 'Le corps de la requête n\'est pas un JSON valide';
      } else if (httpStatus === 413) {
        code = 'PAYLOAD_TOO_LARGE';
        message = 'Le corps de la requête est trop volumineux';
      } else {
        code = 'BAD_REQUEST';
        message = 'Requête invalide';
      }
    }
  }

  // Journalisation : les erreurs serveur en "error", les erreurs client en "debug".
  // On journalise req.path (sans query string) pour ne pas écrire d'éventuels jetons.
  if (status >= 500) {
    logger.error({ err, method: req.method, path: req.path }, 'Erreur serveur non gérée');
    // En développement uniquement, on joint la pile d'appels pour faciliter le débogage
    if (!isProd && err instanceof Error) details = { stack: err.stack };
  } else {
    logger.debug({ code, status, method: req.method, path: req.path }, message);
  }

  res.status(status).json({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  });
};