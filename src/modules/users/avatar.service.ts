// =============================================================================
// src/modules/users/avatar.service.ts
// Photo de profil : envoi (remplace la précédente) et suppression.
// L'image est stockée chez Cloudinary sous un identifiant fixe (celui de
// l'étudiant) : une nouvelle photo remplace l'ancienne, rien ne s'accumule.
// Le contenu du fichier a déjà été contrôlé par le middleware d'envoi.
// =============================================================================
import { deleteAvatar, uploadAvatar } from '../../lib/cloudinary.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { getMyProfile } from './users.service.js';

/**
 * Enregistre la photo de profil de l'étudiant (recadrée en carré par Cloudinary)
 * et renvoie son profil complet à jour.
 */
export async function setMyAvatar(userId: string, image: Buffer) {
  const stored = await uploadAvatar(userId, image);

  await prisma.user.update({ where: { id: userId }, data: { avatarUrl: stored.url } });

  return getMyProfile(userId);
}

/**
 * Supprime la photo de profil. Idempotent : sans photo, rien ne se passe.
 * L'image est supprimée chez Cloudinary AVANT de retirer le lien en base : si le
 * stockage est indisponible, l'erreur est franche (502) et l'étudiant peut réessayer,
 * au lieu de laisser en ligne une photo qu'il croit effacée.
 */
export async function removeMyAvatar(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { avatarUrl: true },
  });
  if (!user) throw AppError.notFound('Profil introuvable', 'USER_NOT_FOUND');

  if (user.avatarUrl !== null) {
    await deleteAvatar(userId);
    await prisma.user.update({ where: { id: userId }, data: { avatarUrl: null } });
  }

  return getMyProfile(userId);
}