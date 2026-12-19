// =============================================================================
// src/modules/users/users.schemas.ts
// Schémas Zod du module users. z.strictObject : tout champ non prévu est REJETÉ,
// donc impossible de modifier l'e-mail, le rôle ou le statut via ces routes.
// =============================================================================
import { z } from 'zod';
import { levelSchema, nameSchema } from '../auth/auth.schemas.js';
import { paginationQuerySchema } from '../../utils/pagination.js';

// --- Modification du profil (PATCH /api/users/me) ------------------------------

/**
 * Mise à jour partielle : seuls les champs envoyés sont modifiés.
 * - bio : 500 caractères maximum ; une chaîne vide ou "null" efface la biographie
 * - filiereId : doit être une filière active (vérifié par le service)
 * - isMentor : refusé pour un L1 (vérifié par le service)
 */
export const updateMyProfileSchema = z
  .strictObject({
    firstName: nameSchema.optional(),
    lastName: nameSchema.optional(),
    bio: z
      .string()
      .trim()
      .max(500, 'La biographie ne doit pas dépasser 500 caractères')
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
    filiereId: z.string().trim().min(1).max(50).optional(),
    level: levelSchema.optional(),
    isMentor: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'Aucun champ à modifier' });

// --- Matières (PUT /api/users/me/subjects) -------------------------------------

/** Nom de matière : lettres, chiffres, espaces et quelques signes usuels. */
const subjectNameSchema = z
  .string()
  .trim()
  .min(2, 'Nom de matière trop court')
  .max(60, 'Nom de matière trop long')
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M}' .&+\-/()]*$/u,
    'Ce nom de matière contient des caractères non autorisés',
  );

/**
 * Remplace TOUTES les matières de l'étudiant : liste des matières maîtrisées
 * (strong) et des matières où il cherche de l'aide (seeking). Les deux listes
 * sont obligatoires, une liste vide efface la précédente.
 */
export const setMySubjectsSchema = z.strictObject({
  strong: z.array(subjectNameSchema).max(15, '15 matières maximum par liste'),
  seeking: z.array(subjectNameSchema).max(15, '15 matières maximum par liste'),
});

// --- Types déduits des schémas -------------------------------------------------

export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
export type SetMySubjectsInput = z.infer<typeof setMySubjectsSchema>;


// --- Paramètre d'URL ---------------------------------------------------------------

/**
 * Identifiant dans l'URL (GET /api/users/:id). Les identifiants de l'application
 * sont des cuid : lettres, chiffres, tiret et tiret bas uniquement.
 */
export const userIdParamsSchema = z.strictObject({
  id: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[A-Za-z0-9_-]+$/, 'Identifiant invalide'),
});

export type UserIdParams = z.infer<typeof userIdParamsSchema>;


// --- Annuaire : recherche multicritères (GET /api/users) -----------------------------

/** Texte de recherche : lettres, chiffres, espaces, apostrophes, points, tirets. Pas de caractères joker. */
const searchTextSchema = z
  .string()
  .trim()
  .min(2, 'Saisissez au moins 2 caractères')
  .max(60, 'Recherche trop longue')
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M}' .\-]*$/u, 'Caractères non autorisés dans la recherche');

/** Un paramètre d'URL vide (?q=) est traité comme absent. */
const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * Paramètres de l'annuaire. Tous optionnels et combinables (ET).
 * Les valeurs de l'URL sont des chaînes : isMentor est converti en booléen,
 * limit en nombre (les valeurs inattendues sont rejetées, pas interprétées).
 */
export const searchUsersQuerySchema = z.strictObject({
  limit: z.preprocess(emptyToUndefined, paginationQuerySchema.shape.limit),
  cursor: z.preprocess(emptyToUndefined, paginationQuerySchema.shape.cursor),
  q: z.preprocess(emptyToUndefined, searchTextSchema.optional()),
  skill: z.preprocess(emptyToUndefined, searchTextSchema.optional()),
  filiereId: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).max(50).regex(/^[A-Za-z0-9_-]+$/, 'Identifiant invalide').optional(),
  ),
  level: z.preprocess(emptyToUndefined, levelSchema.optional()),
  isMentor: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  ),
});

export type SearchUsersQuery = z.infer<typeof searchUsersQuerySchema>;