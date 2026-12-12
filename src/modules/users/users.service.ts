// =============================================================================
// src/modules/users/users.service.ts
// Profils étudiants : lecture, modification, annuaire.
// Règle : on utilise toujours "select" (liste blanche de champs). Le hash du mot
// de passe, le statut interne et les notes de modération ne sont jamais renvoyés.
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import type { UpdateMyProfileInput } from './users.schemas.js';

// --- Profil complet de l'utilisateur connecté ("moi") --------------------------

/**
 * Champs du profil renvoyés à son propriétaire. L'e-mail est inclus ici, mais
 * il sera retiré des profils consultés par les autres étudiants.
 */
const myProfileSelect = {
  id: true,
  institutionId: true,
  email: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  bio: true,
  level: true,
  isMentor: true,
  role: true,
  createdAt: true,
  filiere: { select: { id: true, name: true, code: true } },
  // Matières fortes (STRONG) et matières où l'étudiant cherche de l'aide (SEEKING)
  subjects: {
    select: { kind: true, subject: { select: { id: true, name: true } } },
    orderBy: { subject: { name: 'asc' } },
  },
  // Compteurs d'abonnés et d'abonnements
  _count: { select: { followers: true, following: true } },
} as const;

function findMyProfileRow(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: myProfileSelect });
}

type MyProfileRow = NonNullable<Awaited<ReturnType<typeof findMyProfileRow>>>;

/** Met la ligne de base de données au format de l'API (listes séparées, compteurs à plat). */
function toMyProfile(row: MyProfileRow) {
  const { subjects, _count, ...rest } = row;

  return {
    ...rest,
    strongSubjects: subjects.filter((s) => s.kind === 'STRONG').map((s) => s.subject),
    seekingSubjects: subjects.filter((s) => s.kind === 'SEEKING').map((s) => s.subject),
    followersCount: _count.followers,
    followingCount: _count.following,
  };
}

/** Profil de l'utilisateur authentifié (route GET /api/users/me). */
export async function getMyProfile(userId: string) {
  const row = await findMyProfileRow(userId);
  if (!row) throw AppError.notFound('Profil introuvable', 'USER_NOT_FOUND');
  return toMyProfile(row);
}

// --- Modification de son propre profil -------------------------------------------

/**
 * Met à jour les champs envoyés (mise à jour partielle) et renvoie le profil complet.
 * Règles vérifiées ici car elles dépendent de la base :
 *  - la filière doit être active et appartenir à l'établissement de l'étudiant
 *  - un étudiant de niveau L1 ne peut pas être mentor (L2, L3 et Master seulement)
 * L'e-mail, le rôle et le statut ne passent jamais par cette fonction.
 */
export async function updateMyProfile(userId: string, input: UpdateMyProfileInput) {
  const current = await prisma.user.findUnique({
    where: { id: userId },
    select: { institutionId: true, level: true, isMentor: true },
  });
  if (!current) throw AppError.notFound('Profil introuvable', 'USER_NOT_FOUND');

  // Filière : active, et dans le MÊME établissement (isolation multi-tenant)
  if (input.filiereId !== undefined) {
    const filiere = await prisma.filiere.findFirst({
      where: { id: input.filiereId, institutionId: current.institutionId, isActive: true },
      select: { id: true },
    });
    if (!filiere) throw AppError.badRequest('Filière invalide', 'INVALID_FILIERE');
  }

  // Mentorat : on contrôle l'état FINAL (valeur envoyée, sinon valeur actuelle)
  const finalLevel = input.level ?? current.level;
  const finalIsMentor = input.isMentor ?? current.isMentor;
  if (finalIsMentor && finalLevel === 'L1') {
    throw AppError.badRequest(
      'Le mentorat est réservé aux étudiants de niveau L2, L3 et Master',
      'MENTOR_LEVEL_NOT_ALLOWED',
    );
  }

  // Les champs "undefined" sont ignorés par Prisma : seule la liste blanche ci-dessous est écrite
  await prisma.user.update({
    where: { id: userId },
    data: {
      firstName: input.firstName,
      lastName: input.lastName,
      bio: input.bio,
      filiereId: input.filiereId,
      level: input.level,
      isMentor: input.isMentor,
    },
  });

  return getMyProfile(userId);
}