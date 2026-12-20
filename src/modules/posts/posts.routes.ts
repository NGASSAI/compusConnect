// =============================================================================
// src/modules/posts/posts.routes.ts
// Routes des publications, montées sous /api/posts.
// "authenticate" est appliqué à TOUT le module : une route ajoutée plus tard ne
// peut pas être publique par oubli.
// Ordre dans les routes d'écriture :
//   authenticate (module) -> limiteur par utilisateur -> validate -> contrôleur
// =============================================================================
import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { postCreateLimiter, postWriteLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import {
  createPostHandler,
  deletePostHandler,
  getPostHandler,
  listPostsHandler,
  updatePostHandler,
} from './posts.controller.js';
import {
  createPostSchema,
  listPostsQuerySchema,
  postIdParamsSchema,
  updatePostSchema,
} from './posts.schemas.js';

export const postsRouter = Router();

// Toutes les routes de ce module exigent une session valide
postsRouter.use(authenticate);

// POST /api/posts : crée une publication
postsRouter.post('/', postCreateLimiter, validate({ body: createPostSchema }), createPostHandler);

// GET /api/posts?category=&scope=&authorId=&limit=&cursor= : fil d'actualité
postsRouter.get('/', validate({ query: listPostsQuerySchema }), listPostsHandler);

// GET /api/posts/:id : une publication
postsRouter.get('/:id', validate({ params: postIdParamsSchema }), getPostHandler);

// PATCH /api/posts/:id : modifie sa propre publication (mise à jour partielle)
postsRouter.patch(
  '/:id',
  postWriteLimiter,
  validate({ params: postIdParamsSchema, body: updatePostSchema }),
  updatePostHandler,
);

// DELETE /api/posts/:id : supprime sa propre publication (idempotent pour l'auteur)
postsRouter.delete(
  '/:id',
  postWriteLimiter,
  validate({ params: postIdParamsSchema }),
  deletePostHandler,
);