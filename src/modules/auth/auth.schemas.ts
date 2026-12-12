// =============================================================================
// src/modules/auth/auth.schemas.ts
// Schémas Zod du module d'authentification.
// z.strictObject : tout champ non prévu est REJETÉ (et non ignoré), ce qui
// empêche d'injecter par exemple { role: "ADMIN" } dans une inscription.
// =============================================================================
import { z } from 'zod';
import { passwordSchema } from '../../utils/password.js';

// --- Briques réutilisables ---------------------------------------------------

/** E-mail normalisé : espaces retirés, minuscules, 254 caractères maximum. */
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Prénom / nom : lettres (accents inclus), espaces, tirets, apostrophes, points. */
export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Ce champ est obligatoire')
  .max(50, 'Ce champ ne doit pas dépasser 50 caractères')
  .regex(/^\p{L}[\p{L}\p{M}' .-]*$/u, 'Ce champ contient des caractères non autorisés');

/** Code OTP : exactement 6 chiffres. */
const otpCodeSchema = z.string().trim().regex(/^\d{6}$/, 'Le code doit contenir 6 chiffres');

/** Niveaux académiques (identiques à l'enum Level de Prisma). */
export const levelSchema = z.enum(['L1', 'L2', 'L3', 'M1', 'M2']);

// --- Schémas des routes ------------------------------------------------------

/** POST /api/auth/register */
export const registerSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
  firstName: nameSchema,
  lastName: nameSchema,
  // L'établissement est déduit de la filière : le client ne le choisit jamais
  filiereId: z.string().trim().min(1).max(50),
  level: levelSchema,
});

/** POST /api/auth/verify-email : confirme l'adresse avec le code reçu par e-mail */
export const verifyEmailSchema = z.strictObject({
  email: emailSchema,
  code: otpCodeSchema,
});

/** POST /api/auth/resend-otp et POST /api/auth/forgot-password */
export const emailOnlySchema = z.strictObject({
  email: emailSchema,
});

/**
 * POST /api/auth/login
 * Pas de règle de robustesse ici : on ne refuse pas un ancien mot de passe
 * et on ne révèle pas la politique de mots de passe. Seule une borne de taille
 * protège le serveur contre les corps démesurés.
 */
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'Le mot de passe est obligatoire').max(128),
});

/** POST /api/auth/reset-password : nouveau mot de passe avec le code reçu */
export const resetPasswordSchema = z.strictObject({
  email: emailSchema,
  code: otpCodeSchema,
  newPassword: passwordSchema,
});

// --- Types déduits des schémas (utilisés par le service et le contrôleur) -----

export type RegisterInput = z.infer<typeof registerSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type EmailOnlyInput = z.infer<typeof emailOnlySchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;