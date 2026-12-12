// =============================================================================
// src/modules/users/users.schemas.ts
// Schémas Zod du module users. z.strictObject : tout champ non prévu est REJETÉ,
// donc impossible de modifier l'e-mail, le rôle ou le statut via ces routes.
// =============================================================================
import { z } from 'zod';
import { levelSchema, nameSchema } from '../auth/auth.schemas.js';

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