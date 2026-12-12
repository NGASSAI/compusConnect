// =============================================================================
// src/modules/users/users.controller.ts
// Couche HTTP du module users : identité tirée de req.user (posée par le
// middleware "authenticate"), appel du service, formatage de la réponse.
// =============================================================================
import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middlewares/authorize.js';
import type { SetMySubjectsInput, UpdateMyProfileInput, UserIdParams } from './users.schemas.js';
import { getMyProfile, getUserProfile, setMySubjects, updateMyProfile } from './users.service.js';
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

/**
 * PATCH /api/users/me : modification partielle de son profil.
 * Le corps a déjà été validé par "validate" (champs inconnus rejetés).
 */
export const updateMeHandler: RequestHandler = async (req, res) => {
  const { userId } = getAuthUser(req);
  const user = await updateMyProfile(userId, req.body as UpdateMyProfileInput);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};

/**
 * PUT /api/users/me/subjects : remplace les matières maîtrisées et recherchées.
 * Les deux listes sont obligatoires (une liste vide efface la précédente).
 */
export const setMySubjectsHandler: RequestHandler = async (req, res) => {
  const { userId } = getAuthUser(req);
  const user = await setMySubjects(userId, req.body as SetMySubjectsInput);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};


/**
 * GET /api/users/:id : profil d'un autre étudiant (vue publique, sans e-mail).
 * L'identifiant a déjà été validé par "validate" (format cuid).
 * Réponse propre au visiteur (champ isFollowing) : aucun cache partagé.
 */
export const getUserHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as UserIdParams;
  const user = await getUserProfile(viewer, id);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};