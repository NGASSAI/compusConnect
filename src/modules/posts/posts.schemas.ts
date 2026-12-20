// =============================================================================
// src/modules/posts/posts.schemas.ts
// Schémas Zod du module posts. z.strictObject : tout champ non prévu est REJETÉ
// (impossible d'injecter authorId, institutionId, likesCount...).
// Le contenu est du TEXTE BRUT : jamais interprété comme du HTML.
// =============================================================================
import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

// --- Briques réutilisables ---------------------------------------------------------

/** Catégories (identiques à l'enum PostCategory de Prisma). */
export const POST_CATEGORIES = [
  'COURSE_QUESTION', // Question de cours
  'GROUP_SEARCH', // Recherche de groupe
  'RESOURCE', // Ressource
  'STUDENT_LIFE', // Vie étudiante
] as const;

export const postCategorySchema = z.enum(POST_CATEGORIES);

/** Identifiant (cuid) : lettres, chiffres, tiret et tiret bas uniquement. */
const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[A-Za-z0-9_-]+$/, 'Identifiant invalide');

/** Contenu : texte brut de 1 à 3000 caractères, retours à la ligne autorisés. */
const contentSchema = z
  .string()
  .trim()
  .min(1, 'Le contenu est obligatoire')
  .max(3000, 'Le contenu ne doit pas dépasser 3000 caractères')
  .regex(
    // Refuse les caractères de contrôle (sauf tabulation et retours à la ligne)
    /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/,
    'Le contenu contient des caractères non autorisés',
  );

/** Lien : http ou https uniquement, sans identifiants, normalisé. */
const linkUrlSchema = z
  .string()
  .trim()
  .max(2048, 'Le lien est trop long')
  .transform((value, ctx) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Lien invalide' });
      return z.NEVER;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', message: 'Le lien doit commencer par http:// ou https://' });
      return z.NEVER;
    }
    if (url.username !== '' || url.password !== '') {
      ctx.addIssue({ code: 'custom', message: 'Le lien ne doit pas contenir d\'identifiants' });
      return z.NEVER;
    }
    return url.toString();
  });

/** Un lien vide ("") est traité comme "pas de lien" (null). */
const linkField = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  linkUrlSchema.nullable(),
);

/** Un paramètre d'URL vide (?category=) est traité comme absent. */
const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

// --- Création et modification --------------------------------------------------------

/** POST /api/posts */
export const createPostSchema = z.strictObject({
  category: postCategorySchema,
  content: contentSchema,
  linkUrl: linkField.optional(),
});

/** PATCH /api/posts/:id : mise à jour partielle, au moins un champ ; linkUrl null ou "" retire le lien. */
export const updatePostSchema = z
  .strictObject({
    category: postCategorySchema.optional(),
    content: contentSchema.optional(),
    linkUrl: linkField.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'Aucun champ à modifier' });

// --- Fil d'actualité ---------------------------------------------------------------------

/**
 * GET /api/posts?category=&scope=&authorId=&limit=&cursor=
 * - scope "all" (défaut) : tout l'établissement ; "following" : les étudiants que je suis
 * - authorId : publications d'un étudiant (page de profil)
 */
export const listPostsQuerySchema = z.strictObject({
  limit: z.preprocess(emptyToUndefined, paginationQuerySchema.shape.limit),
  cursor: z.preprocess(emptyToUndefined, paginationQuerySchema.shape.cursor),
  category: z.preprocess(emptyToUndefined, postCategorySchema.optional()),
  scope: z.preprocess(emptyToUndefined, z.enum(['all', 'following']).default('all')),
  authorId: z.preprocess(emptyToUndefined, idSchema.optional()),
});

// --- Paramètre d'URL ------------------------------------------------------------------------

/** Identifiant de publication dans l'URL (/api/posts/:id). */
export const postIdParamsSchema = z.strictObject({ id: idSchema });

// --- Types déduits des schémas -----------------------------------------------------------------

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type ListPostsQuery = z.infer<typeof listPostsQuerySchema>;
export type PostIdParams = z.infer<typeof postIdParamsSchema>;