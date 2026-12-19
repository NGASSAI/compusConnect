// =============================================================================
// src/modules/follows/follows.service.ts
// Système d'abonnement (suivre / ne plus suivre un étudiant).
// - On ne peut pas se suivre soi-même
// - On ne suit que des étudiants ACTIFS du MÊME établissement
// - Les deux actions sont idempotentes (double-clic, deux onglets : aucune erreur)
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { buildPage, decodeCursor } from '../../utils/pagination.js';
import type { PaginationQuery } from '../../utils/pagination.js';
/** Identité de l'étudiant connecté (issue du jeton vérifié, jamais du client). */
interface Viewer {
  userId: string;
  institutionId: string;
}

const cannotFollowSelf = () =>
  AppError.badRequest('Vous ne pouvez pas vous suivre vous-même', 'CANNOT_FOLLOW_SELF');

const userNotFound = () => AppError.notFound('Étudiant introuvable', 'USER_NOT_FOUND');

function countFollowers(userId: string): Promise<number> {
  return prisma.follow.count({ where: { followingId: userId } });
}

// --- Suivre ------------------------------------------------------------------

/**
 * Abonne l'étudiant connecté à un autre étudiant.
 * `isNew` vaut false si l'abonnement existait déjà : l'appelant ne doit alors
 * pas déclencher de notification « nouvel abonné » (elle sera ajoutée ici).
 */
export async function followUser(viewer: Viewer, targetId: string) {
  if (targetId === viewer.userId) throw cannotFollowSelf();

  // Autre établissement, compte inactif ou administrateur : même réponse qu'un identifiant inexistant
  const target = await prisma.user.findFirst({
    where: { id: targetId, institutionId: viewer.institutionId, status: 'ACTIVE', role: 'STUDENT' },
    select: { id: true },
  });
  if (!target) throw userNotFound();

  // skipDuplicates : si l'abonnement existe déjà (ou en cas de requêtes simultanées),
  // rien n'est créé et aucune erreur n'est levée
  const created = await prisma.follow.createMany({
    data: [{ followerId: viewer.userId, followingId: target.id }],
    skipDuplicates: true,
  });

  return {
    isFollowing: true,
    followersCount: await countFollowers(target.id),
    isNew: created.count === 1,
  };
}

// --- Ne plus suivre ------------------------------------------------------------

/**
 * Supprime l'abonnement. Idempotent : sans abonnement, rien ne se passe.
 * Possible même si le compte suivi est devenu inactif depuis. Le même établissement
 * reste exigé pour ne rien révéler (ni existence, ni nombre d'abonnés) d'un autre.
 */
export async function unfollowUser(viewer: Viewer, targetId: string) {
  if (targetId === viewer.userId) throw cannotFollowSelf();

  const target = await prisma.user.findFirst({
    where: { id: targetId, institutionId: viewer.institutionId },
    select: { id: true },
  });
  if (!target) throw userNotFound();

  await prisma.follow.deleteMany({
    where: { followerId: viewer.userId, followingId: target.id },
  });

  return { isFollowing: false, followersCount: await countFollowers(target.id) };
}


// --- Listes d'abonnés et d'abonnements -----------------------------------------------

/** Profil réduit affiché dans les listes (jamais d'e-mail ni de rôle). */
const memberSelect = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  level: true,
  isMentor: true,
  filiere: { select: { id: true, name: true, code: true } },
} as const;

/** Étudiant consulté : même établissement, compte actif de rôle étudiant, sinon "introuvable". */
async function assertVisibleTarget(viewer: Viewer, targetId: string): Promise<void> {
  const target = await prisma.user.findFirst({
    where: { id: targetId, institutionId: viewer.institutionId, status: 'ACTIVE', role: 'STUDENT' },
    select: { id: true },
  });
  if (!target) throw userNotFound();
}

/** Ajoute à chaque membre : "je le suis déjà" et "c'est moi" (une seule requête pour la page). */
export async function withViewerState<T extends { id: string }>(viewer: Viewer, members: T[]) {
  const ids = members.map((member) => member.id);
  const followed =
    ids.length > 0
      ? await prisma.follow.findMany({
          where: { followerId: viewer.userId, followingId: { in: ids } },
          select: { followingId: true },
        })
      : [];
  const followedIds = new Set(followed.map((row) => row.followingId));

  return members.map((member) => ({
    ...member,
    isMe: member.id === viewer.userId,
    isFollowing: followedIds.has(member.id),
  }));
}

/** Étudiants qui suivent `targetId`, du plus récent au plus ancien. */
export async function listFollowers(viewer: Viewer, targetId: string, query: PaginationQuery) {
  await assertVisibleTarget(viewer, targetId);
  const after = query.cursor ? decodeCursor(query.cursor) : undefined;

  // Pagination par curseur : (date, identifiant) strictement inférieurs au dernier élément reçu
  const rows = await prisma.follow.findMany({
    where: {
      followingId: targetId,
      follower: { institutionId: viewer.institutionId, status: 'ACTIVE', role: 'STUDENT' },
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, followerId: { lt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { followerId: 'desc' }],
    take: query.limit + 1, // une ligne de plus pour savoir s'il existe une page suivante
    select: { createdAt: true, follower: { select: memberSelect } },
  });

  const page = buildPage(rows, query.limit, (row) => ({
    createdAt: row.createdAt,
    id: row.follower.id,
  }));

  return {
    users: await withViewerState(viewer, page.items.map((row) => row.follower)),
    nextCursor: page.nextCursor,
  };
}

/** Étudiants que `targetId` suit, du plus récent au plus ancien. */
export async function listFollowing(viewer: Viewer, targetId: string, query: PaginationQuery) {
  await assertVisibleTarget(viewer, targetId);
  const after = query.cursor ? decodeCursor(query.cursor) : undefined;

  const rows = await prisma.follow.findMany({
    where: {
      followerId: targetId,
      following: { institutionId: viewer.institutionId, status: 'ACTIVE', role: 'STUDENT' },
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, followingId: { lt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { followingId: 'desc' }],
    take: query.limit + 1,
    select: { createdAt: true, following: { select: memberSelect } },
  });

  const page = buildPage(rows, query.limit, (row) => ({
    createdAt: row.createdAt,
    id: row.following.id,
  }));

  return {
    users: await withViewerState(viewer, page.items.map((row) => row.following)),
    nextCursor: page.nextCursor,
  };
}