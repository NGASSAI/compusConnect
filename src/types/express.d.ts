// =============================================================================
// src/types/express.d.ts
// Extension du type Request d'Express : ajoute req.user, renseigné par le
// middleware "authenticate" pour les routes protégées.
// Le fichier doit rester un module (d'où l'import et l'export vides) pour que
// TypeScript l'interprète comme une augmentation et non comme un remplacement.
// =============================================================================
import type { AccessTokenPayload } from '../utils/tokens.js';

declare module 'express-serve-static-core' {
  interface Request {
    /**
     * Utilisateur authentifié. Défini uniquement après le middleware "authenticate".
     * institutionId provient du jeton signé, jamais du body ni de la query :
     * c'est la base de l'isolation multi-tenant.
     */
    user?: AccessTokenPayload;
  }
}

export {};