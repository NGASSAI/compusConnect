// =============================================================================
// src/modules/users/users.controller.ts
// Couche HTTP du module users : identité tirée de req.user (posée par le
// middleware "authenticate"), appel du service, formatage de la réponse.
// =============================================================================
import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middlewares/authorize.js';
import { getMyProfile } from './users.service.js';

/**
 * GET /api/users/me : profil de l'utilisateur connecté.
 * Appelée par le frontend au chargement pour savoir si l'étudiant est connecté
 * (401 = non connecté) et récupérer son profil.
 */
export const getMeHandler: RequestHandler = async (req, res) => {
  // L'identité vient du jeton vérifié, jamais d'un paramètre de la requête
  const { userId } = getAuthUser(req);
  const user = await getMyProfile(userId);

  // Données personnelles (e-mail) : aucun cache ne doit les conserver
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};