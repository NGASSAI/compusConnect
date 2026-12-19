// =============================================================================
// src/modules/users/users.service.ts
// Profils étudiants : lecture, modification, annuaire.
// Règle : on utilise toujours "select" (liste blanche de champs). Le hash du mot
// de passe, le statut interne et les notes de modération ne sont jamais renvoyés.
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { buildPage, decodeCursor } from '../../utils/pagination.js';
import { withViewerState } from '../follows/follows.service.js';
import type { SearchUsersQuery, SetMySubjectsInput, UpdateMyProfileInput } from './users.schemas.js';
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

// --- Matières de l'étudiant ------------------------------------------------------

/**
 * Clé de comparaison d'une matière : minuscules, sans accents, espaces normalisés.
 * "Algèbre", "algebre " et "ALGEBRE" donnent la même clé "algebre".
 */
export function toSubjectKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // retire les accents (marques combinantes)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Regroupe une liste de noms par clé : un doublon est ignoré, le premier nom gagne. */
function groupByKey(names: string[]): Map<string, string> {
  const grouped = new Map<string, string>();
  for (const raw of names) {
    const display = raw.replace(/\s+/g, ' ').trim();
    const key = toSubjectKey(display);
    if (!grouped.has(key)) grouped.set(key, display);
  }
  return grouped;
}

/**
 * Remplace TOUTES les matières de l'étudiant (maîtrisées et recherchées).
 * Les matières déjà connues dans l'établissement sont réutilisées, les autres sont créées.
 */
export async function setMySubjects(userId: string, input: SetMySubjectsInput) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { institutionId: true },
  });
  if (!user) throw AppError.notFound('Profil introuvable', 'USER_NOT_FOUND');

  const strong = groupByKey(input.strong);
  const seeking = groupByKey(input.seeking);

  // Une matière ne peut pas être à la fois maîtrisée et recherchée
  for (const key of strong.keys()) {
    if (seeking.has(key)) {
      throw AppError.badRequest(
        'Une matière ne peut pas être à la fois maîtrisée et recherchée',
        'SUBJECT_IN_BOTH_LISTS',
      );
    }
  }

  const all = new Map([...strong, ...seeking]);

  // 1. Crée les matières manquantes. skipDuplicates ignore les conflits d'unicité :
  //    deux étudiants qui ajoutent la même matière en même temps ne créent qu'une ligne.
  if (all.size > 0) {
    await prisma.subject.createMany({
      data: [...all].map(([nameKey, name]) => ({
        institutionId: user.institutionId,
        name,
        nameKey,
      })),
      skipDuplicates: true,
    });
  }

  // 2. Relit les identifiants (matières existantes et tout juste créées)
  const rows =
    all.size > 0
      ? await prisma.subject.findMany({
          where: { institutionId: user.institutionId, nameKey: { in: [...all.keys()] } },
          select: { id: true, nameKey: true },
        })
      : [];
  const idByKey = new Map(rows.map((row) => [row.nameKey, row.id]));

  const toLinks = (keys: Iterable<string>, kind: 'STRONG' | 'SEEKING') =>
    [...keys].map((key) => {
      const subjectId = idByKey.get(key);
      if (!subjectId) throw new Error('Matière introuvable après sa création');
      return { userId, subjectId, kind };
    });

  const links = [...toLinks(strong.keys(), 'STRONG'), ...toLinks(seeking.keys(), 'SEEKING')];

  // 3. Remplacement atomique : anciens liens supprimés et nouveaux créés, ou rien
  await prisma.$transaction([
    prisma.userSubject.deleteMany({ where: { userId } }),
    prisma.userSubject.createMany({ data: links }),
  ]);

  return getMyProfile(userId);
}


// --- Profil public d'un autre étudiant -------------------------------------------

/**
 * Champs visibles par les autres étudiants. Volontairement SANS e-mail, rôle,
 * statut ni identifiant d'établissement.
 */
const publicProfileSelect = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  bio: true,
  level: true,
  isMentor: true,
  createdAt: true,
  filiere: { select: { id: true, name: true, code: true } },
  subjects: {
    select: { kind: true, subject: { select: { id: true, name: true } } },
    orderBy: { subject: { name: 'asc' } },
  },
  _count: { select: { followers: true, following: true } },
} as const;

/**
 * Profil d'un étudiant vu par un autre étudiant connecté.
 * - même établissement uniquement (isolation multi-tenant)
 * - comptes ACTIFS de rôle STUDENT uniquement : les comptes en attente, suspendus,
 *   bannis et les administrateurs répondent "introuvable", comme un identifiant inexistant
 * @param viewer identité de l'étudiant connecté (issue du jeton vérifié)
 */
export async function getUserProfile(
  viewer: { userId: string; institutionId: string },
  targetId: string,
) {
  const row = await prisma.user.findFirst({
    where: {
      id: targetId,
      institutionId: viewer.institutionId,
      status: 'ACTIVE',
      role: 'STUDENT',
    },
    select: publicProfileSelect,
  });
  if (!row) throw AppError.notFound('Étudiant introuvable', 'USER_NOT_FOUND');

  const isMe = row.id === viewer.userId;

  // Est-ce que je suis déjà cet étudiant ? (inutile pour mon propre profil)
  const follow = isMe
    ? null
    : await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: viewer.userId, followingId: row.id } },
        select: { followerId: true },
      });

  const { subjects, _count, ...rest } = row;

  return {
    ...rest,
    strongSubjects: subjects.filter((s) => s.kind === 'STRONG').map((s) => s.subject),
    seekingSubjects: subjects.filter((s) => s.kind === 'SEEKING').map((s) => s.subject),
    followersCount: _count.followers,
    followingCount: _count.following,
    isMe,
    isFollowing: follow !== null,
  };

}



// --- Annuaire : recherche multicritères ---------------------------------------------

/** Carte affichée dans l'annuaire : profil réduit, sans e-mail ni rôle. */
const searchCardSelect = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  level: true,
  isMentor: true,
  createdAt: true,
  filiere: { select: { id: true, name: true, code: true } },
  // Jusqu'à 5 matières maîtrisées, pour repérer d'un coup d'œil ce que l'étudiant peut apporter
  subjects: {
    where: { kind: 'STRONG' },
    orderBy: { subject: { name: 'asc' } },
    take: 5,
    select: { subject: { select: { id: true, name: true } } },
  },
} as const;

/**
 * Recherche d'étudiants. Tous les filtres sont optionnels et combinables (ET).
 * - visibilité : même établissement, comptes ACTIFS de rôle étudiant, hors soi-même
 * - skill : matières MAÎTRISÉES uniquement (trouver quelqu'un qui peut aider)
 * - q     : prénom, nom ou matière (maîtrisée ou recherchée), mot par mot
 * Les textes ont déjà été restreints par le schéma de validation (pas de caractères joker).
 */
export async function searchUsers(
  viewer: { userId: string; institutionId: string },
  query: SearchUsersQuery,
) {
  const and: Prisma.UserWhereInput[] = [];

  if (query.filiereId) and.push({ filiereId: query.filiereId });
  if (query.level) and.push({ level: query.level });
  if (query.isMentor !== undefined) and.push({ isMentor: query.isMentor });

  if (query.skill) {
    and.push({
      subjects: {
        some: { kind: 'STRONG', subject: { nameKey: { contains: toSubjectKey(query.skill) } } },
      },
    });
  }

  // Chaque mot du texte libre doit être trouvé dans le prénom, le nom ou une matière
  const words = query.q ? query.q.split(/\s+/).filter(Boolean).slice(0, 5) : [];
  for (const word of words) {
    and.push({
      OR: [
        { firstName: { contains: word, mode: 'insensitive' } },
        { lastName: { contains: word, mode: 'insensitive' } },
        { subjects: { some: { subject: { nameKey: { contains: toSubjectKey(word) } } } } },
      ],
    });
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

  const rows = await prisma.user.findMany({
    where: {
      institutionId: viewer.institutionId,
      status: 'ACTIVE',
      role: 'STUDENT',
      id: { not: viewer.userId }, // on ne se voit pas soi-même dans l'annuaire
      AND: and,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1, // une ligne de plus pour savoir s'il existe une page suivante
    select: searchCardSelect,
  });

  const page = buildPage(rows, query.limit, (row) => ({ createdAt: row.createdAt, id: row.id }));

  const cards = page.items.map(({ createdAt, subjects, ...rest }) => ({
    ...rest,
    strongSubjects: subjects.map((s) => s.subject),
  }));

  return { users: await withViewerState(viewer, cards), nextCursor: page.nextCursor };
}