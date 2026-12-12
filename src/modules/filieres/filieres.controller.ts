// =============================================================================
// src/modules/filieres/filieres.controller.ts
// Couche HTTP du module filières : appelle le service et formate la réponse.
// =============================================================================
import type { RequestHandler } from 'express';
import { listActiveFilieres } from './filieres.service.js';

/** GET /api/filieres : liste publique des filières actives (formulaire d'inscription). */
export const listFilieresHandler: RequestHandler = async (_req, res) => {
  const filieres = await listActiveFilieres();

  // Liste publique qui change rarement : cache court (60 s) pour alléger l'API
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ success: true, data: { filieres } });
};