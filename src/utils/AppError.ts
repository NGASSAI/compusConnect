// =============================================================================
// src/utils/AppError.ts
// Erreur "prévue" de l'application (ressource introuvable, accès refusé, etc.).
// Le middleware errorHandler la convertit en réponse JSON propre.
// Toute autre erreur (bug, panne de base) est traitée comme une erreur 500
// dont le détail n'est jamais envoyé au client.
// =============================================================================

export class AppError extends Error {
  /** Code HTTP renvoyé au client (400, 401, 403, 404, 409, 429...) */
  public readonly statusCode: number;

  /** Code machine stable, utilisable par le frontend (ex. "EMAIL_ALREADY_USED") */
  public readonly code: string;

  /** Détails optionnels (ex. erreurs de validation champ par champ) */
  public readonly details?: unknown;

  constructor(statusCode: number, message: string, code = 'ERROR', details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }

  // --- Raccourcis pour les cas courants -------------------------------------

  static badRequest(message = 'Requête invalide', code = 'BAD_REQUEST', details?: unknown) {
    return new AppError(400, message, code, details);
  }

  static unauthorized(message = 'Authentification requise', code = 'UNAUTHORIZED') {
    return new AppError(401, message, code);
  }

  static forbidden(message = 'Accès refusé', code = 'FORBIDDEN') {
    return new AppError(403, message, code);
  }

  static notFound(message = 'Ressource introuvable', code = 'NOT_FOUND') {
    return new AppError(404, message, code);
  }

  static conflict(message = 'Conflit avec l\'état actuel de la ressource', code = 'CONFLICT') {
    return new AppError(409, message, code);
  }

  static tooManyRequests(message = 'Trop de requêtes, réessayez plus tard', code = 'TOO_MANY_REQUESTS') {
    return new AppError(429, message, code);
  }
}