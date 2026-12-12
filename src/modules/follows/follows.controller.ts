// =============================================================================
// src/modules/follows/follows.controller.ts
// Couche HTTP des abonnements. L'étudiant qui suit est TOUJOURS celui du jeton
// vérifié ; l'identifiant de l'URL ne désigne que la personne suivie.
// =============================================================================
import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middlewares/authorize.js';
import type { PaginationQuery } from '../../utils/pagination.js';
import type { UserIdParams } from '../users/users.schemas.js';
import { followUser, listFollowers, listFollowing, unfollowUser } from './follows.service.js';

/**
 * POST /api/users/:id/follow : suivre un étudiant.
 * Idempotent : répond 200 même si l'abonnement existait déjà.
 */
export const followHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as UserIdParams;

  // isNew restera interne : il servira à envoyer la notification « nouvel abonné » une seule fois
  const { isFollowing, followersCount } = await followUser(viewer, id);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { isFollowing, followersCount } });
};

/**
 * DELETE /api/users/:id/follow : ne plus suivre un étudiant.
 * Idempotent : répond 200 même sans abonnement existant.
 */
export const unfollowHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as UserIdParams;

  const { isFollowing, followersCount } = await unfollowUser(viewer, id);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { isFollowing, followersCount } });
};


/**
 * GET /api/users/:id/followers?limit=20&cursor=... : étudiants qui suivent :id.
 * Réponse : { users: [...], nextCursor } ; nextCursor est null à la dernière page.
 */
export const listFollowersHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as UserIdParams;
  // req.query a été validé et converti par "validate" : limit est déjà un nombre
  const { users, nextCursor } = await listFollowers(viewer, id, req.query as unknown as PaginationQuery);

  // Contient l'état « je le suis » propre au visiteur : aucun cache partagé
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { users, nextCursor } });
};

/** GET /api/users/:id/following?limit=20&cursor=... : étudiants que :id suit. */
export const listFollowingHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as UserIdParams;
  const { users, nextCursor } = await listFollowing(viewer, id, req.query as unknown as PaginationQuery);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { users, nextCursor } });
};