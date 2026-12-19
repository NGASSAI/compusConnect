// =============================================================================
// src/modules/users/users.controller.ts
// Couche HTTP du module users : identité tirée de req.user (posée par le
// middleware "authenticate"), appel du service, formatage de la réponse.
// =============================================================================
import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middlewares/authorize.js';
import { AppError } from '../../utils/AppError.js';
import { removeMyAvatar, setMyAvatar } from './avatar.service.js';
import type {
  SearchUsersQuery,
  SetMySubjectsInput,
  UpdateMyProfileInput,
  UserIdParams,
} from './users.schemas.js';
import {
  getMyProfile,
  getUserProfile,
  searchUsers,
  setMySubjects,
  updateMyProfile,
} from './users.service.js';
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


/**
 * GET /api/users : annuaire et recherche multicritères.
 * Filtres combinables : filiereId, level, isMentor, skill, q (voir users.schemas.ts).
 * Réponse : { users: [...], nextCursor } ; nextCursor est null à la dernière page.
 */
export const searchUsersHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  // req.query a été validé et converti par "validate" : limit est un nombre, isMentor un booléen
  const { users, nextCursor } = await searchUsers(viewer, req.query as unknown as SearchUsersQuery);

  // Contient l'état « je le suis » propre au visiteur : aucun cache partagé
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { users, nextCursor } });
};


/**
 * PUT /api/users/me/avatar : envoie ou remplace la photo de profil.
 * Le fichier (champ "avatar") a déjà été reçu et contrôlé par le middleware d'envoi :
 * type, taille et contenu réel de l'image.
 */
export const setMyAvatarHandler: RequestHandler = async (req, res) => {
  const { userId } = getAuthUser(req);

  // Garde-fou : le middleware d'envoi garantit déjà la présence du fichier
  if (!req.file) throw AppError.badRequest('Aucun fichier reçu', 'FILE_REQUIRED');

  const user = await setMyAvatar(userId, req.file.buffer);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};

/** DELETE /api/users/me/avatar : supprime la photo de profil (idempotent). */
export const removeMyAvatarHandler: RequestHandler = async (req, res) => {
  const { userId } = getAuthUser(req);
  const user = await removeMyAvatar(userId);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { user } });
};