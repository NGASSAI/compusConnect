// =============================================================================
// src/modules/users/users.routes.ts
// Routes des profils étudiants, montées sous /api/users.
// "authenticate" est appliqué à TOUT le module : une route ajoutée plus tard ne
// peut pas être publique par oubli.
// Ordre dans chaque route d'écriture :
//   authenticate (module) -> limiteur par utilisateur -> validate -> contrôleur
// Attention à l'ordre : les routes fixes (/me, /search...) doivent être déclarées
// AVANT les routes à paramètre (/:id), sinon "me" serait pris pour un identifiant.
// =============================================================================
import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import {
  followHandler,
  listFollowersHandler,
  listFollowingHandler,
  unfollowHandler,
} from '../follows/follows.controller.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { followLimiter, profileWriteLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import {
  getMeHandler,
  getUserHandler,
  setMySubjectsHandler,
  updateMeHandler,
} from './users.controller.js';
import { setMySubjectsSchema, updateMyProfileSchema, userIdParamsSchema } from './users.schemas.js';
export const usersRouter = Router();

// Toutes les routes de ce module exigent une session valide
usersRouter.use(authenticate);

// GET /api/users/me : profil de l'utilisateur connecté
usersRouter.get('/me', getMeHandler);

// PATCH /api/users/me : modification partielle du profil
usersRouter.patch(
  '/me',
  profileWriteLimiter,
  validate({ body: updateMyProfileSchema }),
  updateMeHandler,
);

// PUT /api/users/me/subjects : remplace les matières maîtrisées et recherchées
usersRouter.put(
  '/me/subjects',
  profileWriteLimiter,
  validate({ body: setMySubjectsSchema }),
  setMySubjectsHandler,
);


// GET /api/users/:id : profil public d'un autre étudiant
// (déclarée APRÈS /me : sinon "me" serait pris pour un identifiant)
usersRouter.get('/:id', validate({ params: userIdParamsSchema }), getUserHandler);


// POST /api/users/:id/follow : suivre un étudiant (idempotent)
usersRouter.post(
  '/:id/follow',
  followLimiter,
  validate({ params: userIdParamsSchema }),
  followHandler,
);

// DELETE /api/users/:id/follow : ne plus suivre un étudiant (idempotent)
usersRouter.delete(
  '/:id/follow',
  followLimiter,
  validate({ params: userIdParamsSchema }),
  unfollowHandler,
);


// GET /api/users/:id/followers?limit=20&cursor=... : étudiants qui suivent :id
usersRouter.get(
  '/:id/followers',
  validate({ params: userIdParamsSchema, query: paginationQuerySchema }),
  listFollowersHandler,
);

// GET /api/users/:id/following?limit=20&cursor=... : étudiants que :id suit
usersRouter.get(
  '/:id/following',
  validate({ params: userIdParamsSchema, query: paginationQuerySchema }),
  listFollowingHandler,
);