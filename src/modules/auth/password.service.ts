// =============================================================================
// src/modules/auth/password.service.ts
// Mot de passe oublié et réinitialisation par code OTP envoyé par e-mail.
// - forgotPassword répond de façon IDENTIQUE que l'adresse existe ou non
// - resetPassword change le mot de passe, révoque TOUTES les sessions et
//   invalide les codes restants dans une seule transaction
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { sendPasswordResetEmail } from '../../lib/mailer.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { consumeOtp, issueOtp } from './otp.service.js';
import type { EmailOnlyInput, ResetPasswordInput } from './auth.schemas.js';

/**
 * Lance l'envoi sans l'attendre : le temps de réponse ne dépend pas de l'envoi.
 * Le mailer journalise lui-même ses échecs ; l'étudiant peut redemander un code.
 */
function sendInBackground(task: Promise<void>): void {
  task.catch((error: unknown) => {
    logger.debug({ err: error }, 'Envoi d\'e-mail en arrière-plan échoué');
  });
}

// --- Demande de réinitialisation ----------------------------------------------

/**
 * Envoie un code de réinitialisation aux comptes ACTIFS uniquement.
 * Ne retourne rien : le contrôleur répond toujours le même message.
 */
export async function forgotPassword(input: EmailOnlyInput): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, firstName: true, status: true },
  });

  // Inconnu, non confirmé, suspendu ou banni : silence total
  if (!user || user.status !== 'ACTIVE') return;

  // null = un code a été émis il y a moins de 60 s : on ignore sans rien révéler
  const code = await issueOtp(user.id, 'PASSWORD_RESET');
  if (code) {
    sendInBackground(sendPasswordResetEmail({ to: input.email, firstName: user.firstName, code }));
  }
}

// --- Réinitialisation ---------------------------------------------------------

/**
 * Change le mot de passe si le code est correct. Toute situation d'échec
 * (e-mail inconnu, compte inactif, code faux, expiré ou épuisé) donne la même erreur.
 */
export async function resetPassword(input: ResetPasswordInput): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, status: true },
  });

  if (!user || user.status !== 'ACTIVE') {
    throw AppError.badRequest('Code invalide ou expiré', 'INVALID_OTP');
  }

  // Vérifie et consomme le code (5 essais maximum, usage unique)
  await consumeOtp(user.id, 'PASSWORD_RESET', input.code);

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  // Tout ou rien : nouveau mot de passe + sessions révoquées + codes invalidés
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.otpCode.updateMany({
      where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null },
      data: { usedAt: now },
    }),
  ]);
}