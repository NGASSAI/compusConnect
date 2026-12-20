// =============================================================================
// src/modules/posts/posts.service.ts
// Publications : carte de publication (format commun), création, lecture.
// Règles de visibilité (visiblePostWhere), valables pour TOUTES les lectures :
//  - même établissement que le visiteur (isolation multi-tenant)
//  - publication non supprimée (suppression logique)
//  - auteur actif : un étudiant suspendu ou banni disparaît du fil
// L'établissement et l'auteur viennent TOUJOURS du jeton, jamais du client.
// =============================================================================
import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import type { AccessTokenPayload } from '../../utils/tokens.js';
import { buildPage, decodeCursor } from '../../utils/pagination.js';
import type { CreatePostInput, ListPostsQuery, UpdatePostInput } from './posts.schemas.js';
// --- Carte de publication ----------------------------------------------------------

/**
 * Champs lus en base pour une carte. Volontairement SANS e-mail ni rôle de l'auteur,
 * et sans l'identifiant Cloudinary des pièces jointes (usage interne).
 * viewerId sert à savoir si le visiteur a aimé la publication (une seule requête).
 */
export const postSelect = (viewerId: string) =>
  ({
    id: true,
    category: true,
    content: true,
    linkUrl: true,
    likesCount: true,
    commentsCount: true,
    editedAt: true, // null tant que le texte n'a jamais été modifié (étiquette « modifié »)
    createdAt: true,
    author: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        level: true,
        isMentor: true,
        filiere: { select: { id: true, name: true, code: true } },
      },
    },
    attachments: {
      orderBy: { createdAt: 'asc' },
      select: { id: true, url: true, mimeType: true, sizeBytes: true, fileName: true },
    },
    // Au plus une ligne : le like du visiteur, s'il existe
    likes: { where: { userId: viewerId }, select: { userId: true }, take: 1 },
  }) as const satisfies Prisma.PostSelect;

type PostRow = Prisma.PostGetPayload<{ select: ReturnType<typeof postSelect> }>;

/** Met une ligne de base de données au format de l'API (champs calculés pour le visiteur). */
export function toPostCard(row: PostRow, viewerId: string) {
  const { likes, ...rest } = row;
  return {
    ...rest,
    isLiked: likes.length > 0,
    isMine: row.author.id === viewerId,
  };
}

/** Conditions de visibilité communes à toutes les lectures de publications. */
export function visiblePostWhere(institutionId: string): Prisma.PostWhereInput {
  return {
    institutionId,
    deletedAt: null,
    author: { status: 'ACTIVE', role: 'STUDENT' },
  };
}

// --- Création ------------------------------------------------------------------------

/**
 * Crée une publication. L'auteur et l'établissement viennent du jeton vérifié.
 * Les pièces jointes seront ajoutées par une route dédiée.
 */
export async function createPost(viewer: AccessTokenPayload, input: CreatePostInput) {
  if (viewer.role !== 'STUDENT') {
    throw AppError.forbidden(
      'Les administrateurs ne publient pas dans le fil étudiant',
      'ADMIN_CANNOT_POST',
    );
  }

  const row = await prisma.post.create({
    data: {
      institutionId: viewer.institutionId,
      authorId: viewer.userId,
      category: input.category,
      content: input.content,
      linkUrl: input.linkUrl ?? null,
    },
    select: postSelect(viewer.userId),
  });

  return toPostCard(row, viewer.userId);
}

// --- Lecture d'une publication ---------------------------------------------------------

/**
 * Lit une publication. Identifiant inexistant, publication supprimée, autre
 * établissement ou auteur inactif : la réponse est la même (POST_NOT_FOUND).
 */
export async function getPost(
  viewer: { userId: string; institutionId: string },
  postId: string,
) {
  const row = await prisma.post.findFirst({
    where: { id: postId, ...visiblePostWhere(viewer.institutionId) },
    select: postSelect(viewer.userId),
  });
  if (!row) throw AppError.notFound('Publication introuvable', 'POST_NOT_FOUND');

  return toPostCard(row, viewer.userId);
}

// --- Fil d'actualité ---------------------------------------------------------------------

/**
 * Liste paginée de publications, du plus récent au plus ancien.
 * Filtres combinables (ET) : category, authorId, scope=following (étudiants que je suis).
 * Mêmes règles de visibilité que getPost : établissement du visiteur, publications
 * non supprimées, auteurs actifs. Un authorId inaccessible donne une liste vide.
 */
export async function listPosts(
  viewer: { userId: string; institutionId: string },
  query: ListPostsQuery,
) {
  const and: Prisma.PostWhereInput[] = [];

  if (query.category) and.push({ category: query.category });
  if (query.authorId) and.push({ authorId: query.authorId });

  // Onglet « mes abonnements » : auteurs que le visiteur suit (ses propres publications exclues)
  if (query.scope === 'following') {
    and.push({ author: { followers: { some: { followerId: viewer.userId } } } });
  }

  // Pagination par curseur : (date, identifiant) strictement inférieurs au dernier élément reçu
  const after = query.cursor ? decodeCursor(query.cursor) : undefined;
  if (after) {
    and.push({
      OR: [
        { createdAt: { lt: after.createdAt } },
        { createdAt: after.createdAt, id: { lt: after.id } },
      ],
    });
  }

  const rows = await prisma.post.findMany({
    where: { ...visiblePostWhere(viewer.institutionId), AND: and },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1, // une ligne de plus pour savoir s'il existe une page suivante
    select: postSelect(viewer.userId),
  });

  const page = buildPage(rows, query.limit, (row) => ({ createdAt: row.createdAt, id: row.id }));

  return {
    posts: page.items.map((row) => toPostCard(row, viewer.userId)),
    nextCursor: page.nextCursor,
  };
}


// --- Modification et suppression (par l'auteur) -------------------------------------------

const postNotFound = () => AppError.notFound('Publication introuvable', 'POST_NOT_FOUND');

const notPostOwner = () =>
  AppError.forbidden('Vous ne pouvez agir que sur vos propres publications', 'POST_NOT_OWNER');

/**
 * Modifie une publication de l'étudiant connecté (mise à jour partielle).
 * - seul l'auteur peut modifier ; invisible pour le visiteur -> POST_NOT_FOUND
 * - editedAt n'est renseigné que si une valeur change réellement
 * - linkUrl null retire le lien ; un champ absent ne change rien
 */
export async function updatePost(viewer: AccessTokenPayload, postId: string, input: UpdatePostInput) {
  const current = await prisma.post.findFirst({
    where: { id: postId, ...visiblePostWhere(viewer.institutionId) },
    select: { authorId: true, category: true, content: true, linkUrl: true },
  });
  if (!current) throw postNotFound();
  if (current.authorId !== viewer.userId) throw notPostOwner();

  // On n'écrit que ce qui change vraiment
  const data: Prisma.PostUpdateManyMutationInput = {};
  if (input.category !== undefined && input.category !== current.category) {
    data.category = input.category;
  }
  if (input.content !== undefined && input.content !== current.content) {
    data.content = input.content;
  }
  if (input.linkUrl !== undefined && input.linkUrl !== current.linkUrl) {
    data.linkUrl = input.linkUrl;
  }

  if (Object.keys(data).length > 0) {
    data.editedAt = new Date();

    // Le filtre est revérifié au moment d'écrire : suppression ou changement
    // survenus entre la lecture et l'écriture ne sont pas écrasés
    const updated = await prisma.post.updateMany({
      where: { id: postId, authorId: viewer.userId, deletedAt: null },
      data,
    });
    if (updated.count === 0) throw postNotFound();
  }

  return getPost(viewer, postId);
}

/**
 * Supprime (logiquement) une publication de l'étudiant connecté.
 * Idempotent pour l'auteur : supprimer deux fois ne produit pas d'erreur.
 * La ligne reste en base (deletedAt) : la modération reste traçable.
 */
export async function deletePost(viewer: AccessTokenPayload, postId: string): Promise<void> {
  const post = await prisma.post.findFirst({
    where: { id: postId, institutionId: viewer.institutionId },
    select: { authorId: true, deletedAt: true },
  });
  if (!post) throw postNotFound();

  if (post.authorId !== viewer.userId) {
    // La publication d'un autre : "interdit" seulement si elle est visible pour le
    // visiteur, sinon la réponse est la même que pour une publication inexistante
    const visible = await prisma.post.findFirst({
      where: { id: postId, ...visiblePostWhere(viewer.institutionId) },
      select: { id: true },
    });
    if (!visible) throw postNotFound();
    throw notPostOwner();
  }

  if (post.deletedAt !== null) return; // déjà supprimée

  await prisma.post.updateMany({
    where: { id: postId, authorId: viewer.userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
}