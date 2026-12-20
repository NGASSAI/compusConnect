// =============================================================================
// src/modules/posts/posts.controller.ts
// Couche HTTP des publications : identité tirée du jeton vérifié (req.user),
// appel du service, formatage de la réponse. Aucune logique métier ici.
// Les réponses contiennent des champs propres au visiteur (isLiked, isMine) :
// aucun cache partagé ne doit les conserver.
// =============================================================================
import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middlewares/authorize.js';
import type {
  CreatePostInput,
  ListPostsQuery,
  PostIdParams,
  UpdatePostInput,
} from './posts.schemas.js';
import { createPost, deletePost, getPost, listPosts, updatePost } from './posts.service.js';

/** POST /api/posts : crée une publication (réponse 201 avec la carte complète). */
export const createPostHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const post = await createPost(viewer, req.body as CreatePostInput);

  res.set('Cache-Control', 'no-store');
  res.status(201).json({ success: true, data: { post } });
};

/**
 * GET /api/posts?category=&scope=&authorId=&limit=&cursor= : fil d'actualité.
 * Réponse : { posts: [...], nextCursor } ; nextCursor est null à la dernière page.
 */
export const listPostsHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  // req.query a été validé et converti par "validate" : limit est un nombre, scope a sa valeur par défaut
  const { posts, nextCursor } = await listPosts(viewer, req.query as unknown as ListPostsQuery);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { posts, nextCursor } });
};

/** GET /api/posts/:id : une publication. */
export const getPostHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as PostIdParams;
  const post = await getPost(viewer, id);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { post } });
};


/**
 * PATCH /api/posts/:id : modifie sa propre publication (mise à jour partielle).
 * Renvoie la carte à jour, avec editedAt si le texte a changé.
 */
export const updatePostHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as PostIdParams;
  const post = await updatePost(viewer, id, req.body as UpdatePostInput);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { post } });
};

/** DELETE /api/posts/:id : supprime sa propre publication (idempotent pour l'auteur). */
export const deletePostHandler: RequestHandler = async (req, res) => {
  const viewer = getAuthUser(req);
  const { id } = req.params as PostIdParams;
  await deletePost(viewer, id);

  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { message: 'Publication supprimée' } });
};  