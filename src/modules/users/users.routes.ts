// =============================================================================
// src/modules/users/users.routes.ts
// Routes des profils étudiants, de l'annuaire et des abonnements, montées sous /api/users.
// "authenticate" est appliqué à TOUT le module : une route ajoutée plus tard ne
// peut pas être publique par oubli.
// Ordre dans chaque route d'écriture ou de recherche :
//   authenticate (module) -> limiteur par utilisateur -> [réception du fichier | validate] -> contrôleur
// Les routes fixes (/me, /me/subjects, /me/avatar) sont déclarées AVANT les routes à
// paramètre (/:id), sinon "me" serait pris pour un identifiant.
// =============================================================================
import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import {
  avatarLimiter,
  followLimiter,
  profileWriteLimiter,
  searchLimiter,
} from '../../middlewares/rateLimiters.js';
import { uploadAvatarImage } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import {
  followHandler,
  listFollowersHandler,
  listFollowingHandler,
  unfollowHandler,
} from '../follows/follows.controller.js';
import {
  getMeHandler,
  getUserHandler,
  removeMyAvatarHandler,
  searchUsersHandler,
  setMyAvatarHandler,
  setMySubjectsHandler,
  updateMeHandler,
} from './users.controller.js';
import {
  searchUsersQuerySchema,
  setMySubjectsSchema,
  updateMyProfileSchema,
  userIdParamsSchema,
} from './users.schemas.js';

export const usersRouter = Router();

// Toutes les routes de ce module exigent une session valide
usersRouter.use(authenticate);

// --- Annuaire ------------------------------------------------------------------------

// GET /api/users : recherche multicritères (filiereId, level, isMentor, skill, q)
usersRouter.get(
  '/',
  searchLimiter,
  validate({ query: searchUsersQuerySchema }),
  searchUsersHandler,
);

// --- Mon profil ----------------------------------------------------------------------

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

// PUT /api/users/me/avatar : envoie ou remplace la photo de profil (multipart, champ "avatar")
// Le limiteur passe AVANT la réception du fichier : une requête refusée ne le lit pas.
usersRouter.put('/me/avatar', avatarLimiter, uploadAvatarImage, setMyAvatarHandler);

// DELETE /api/users/me/avatar : supprime la photo de profil (idempotent)
usersRouter.delete('/me/avatar', profileWriteLimiter, removeMyAvatarHandler);

// --- Profil d'un autre étudiant et abonnements ---------------------------------------

// GET /api/users/:id : profil public d'un autre étudiant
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