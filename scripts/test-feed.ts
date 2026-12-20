// @ts-nocheck
// =============================================================================
// scripts/test-feed.ts
// Test de listPosts : visibilité, filtres, onglet abonnements, tri, pagination.
// Crée des comptes et publications temporaires puis SUPPRIME tout
// (base de développement seulement).
// Lancement : npx tsx scripts/test-feed.ts
// =============================================================================
import { prisma } from '../src/lib/prisma.js';
import { listPosts } from '../src/modules/posts/posts.service.js';

const inst = await prisma.institution.findUnique({
  where: { code: process.env.SEED_INSTITUTION_CODE.toUpperCase() },
});

const emails = ['t.fa@exemple.cg', 't.fb@exemple.cg', 't.fc@exemple.cg', 't.fo@exemple.cg'];

async function cleanup() {
  // Les publications, likes et abonnements disparaissent avec leurs utilisateurs (cascade)
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.filiere.deleteMany({ where: { institutionId: inst.id, code: 'TEST-F1' } });
  await prisma.institution.deleteMany({ where: { code: 'TESTINST' } });
}

const code = async (promise) => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error.code;
  }
};

try {
  await cleanup();

  // --- Données de test -----------------------------------------------------------
  const F1 = await prisma.filiere.create({
    data: { institutionId: inst.id, code: 'TEST-F1', name: 'Filiere test un' },
  });
  const other = await prisma.institution.create({ data: { code: 'TESTINST', name: 'Autre etablissement' } });
  const OF = await prisma.filiere.create({ data: { institutionId: other.id, code: 'X', name: 'X' } });

  const mk = (email, institution, filiere, status) =>
    prisma.user.create({
      data: {
        passwordHash: 'x',
        email,
        firstName: 'Tmp',
        lastName: 'Etudiant',
        level: 'L2',
        institutionId: institution.id,
        filiereId: filiere.id,
        status,
      },
      select: { id: true },
    });

  const A = await mk(emails[0], inst, F1, 'ACTIVE'); // auteur suivi par B
  const B = await mk(emails[1], inst, F1, 'ACTIVE'); // lecteur
  const C = await mk(emails[2], inst, F1, 'BANNED'); // auteur banni
  const O = await mk(emails[3], other, OF, 'ACTIVE'); // autre établissement

  const t = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));
  const mkPost = (author, institution, category, createdAt, extra) =>
    prisma.post.create({
      data: {
        institutionId: institution.id,
        authorId: author.id,
        category,
        content: 'Publication de test',
        createdAt,
        ...extra,
      },
      select: { id: true },
    });

  const A1 = await mkPost(A, inst, 'RESOURCE', t(1));
  const A2 = await mkPost(A, inst, 'GROUP_SEARCH', t(2));
  const B1 = await mkPost(B, inst, 'STUDENT_LIFE', t(3));
  const A4 = await mkPost(A, inst, 'RESOURCE', t(4)); // même date que A5
  const A5 = await mkPost(A, inst, 'COURSE_QUESTION', t(4));
  const AD = await mkPost(A, inst, 'RESOURCE', t(5), { deletedAt: new Date() }); // supprimée
  const C1 = await mkPost(C, inst, 'RESOURCE', t(6)); // auteur banni
  const O1 = await mkPost(O, other, 'RESOURCE', t(7)); // autre établissement

  await prisma.follow.create({ data: { followerId: B.id, followingId: A.id } });
  await prisma.like.create({ data: { userId: B.id, postId: A1.id } });

  const name = {
    [A1.id]: 'A1', [A2.id]: 'A2', [B1.id]: 'B1', [A4.id]: 'A4',
    [A5.id]: 'A5', [AD.id]: 'AD', [C1.id]: 'C1', [O1.id]: 'O1',
  };

  const vb = { userId: B.id, institutionId: inst.id };
  const vo = { userId: O.id, institutionId: other.id };

  // Ne garde que les publications de test et les nomme (la base peut contenir d'autres données)
  const names = (res) => res.posts.filter((p) => name[p.id]).map((p) => name[p.id]);
  const sorted = (res) => names(res).sort().join(',') || 'aucune';
  const run = (viewer, query) => listPosts(viewer, { limit: 50, scope: 'all', ...query });

  // --- Visibilité et filtres ----------------------------------------------------------
  console.log('fil complet ->', sorted(await run(vb, {})));
  console.log('categorie RESOURCE ->', sorted(await run(vb, { category: 'RESOURCE' })));
  console.log('abonnements (B suit A) ->', sorted(await run(vb, { scope: 'following' })));
  console.log('abonnements + GROUP_SEARCH ->', sorted(await run(vb, { scope: 'following', category: 'GROUP_SEARCH' })));
  console.log('profil de A ->', sorted(await run(vb, { authorId: A.id })));
  console.log('profil de B (moi) ->', sorted(await run(vb, { authorId: B.id })));
  console.log('profil de C (banni) ->', sorted(await run(vb, { authorId: C.id })));
  console.log('profil de O (autre etablissement) ->', sorted(await run(vb, { authorId: O.id })));
  console.log('vu depuis l autre etablissement ->', sorted(await run(vo, {})));

  // --- Ordre : du plus récent au plus ancien (A4 et A5 ont la même date) ----------------
  const ordered = names(await run(vb, {}));
  console.log(
    'ordre ->',
    new Set(ordered.slice(0, 2)).has('A4') && new Set(ordered.slice(0, 2)).has('A5'),
    '| puis', ordered.slice(2).join(','),
  );

  // --- Champs propres au visiteur -----------------------------------------------------
  const all = await run(vb, {});
  const a1 = all.posts.find((p) => p.id === A1.id);
  const b1 = all.posts.find((p) => p.id === B1.id);
  console.log('isLiked A1 (B a aime):', a1.isLiked, '| isMine A1:', a1.isMine, '| isMine B1:', b1.isMine);

  // --- Pagination, une publication par page (ordre stable malgré la date identique) ---------
  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const res = await run(vb, { limit: 1, cursor });
    seen.push(...names(res));
    cursor = res.nextCursor ?? undefined;
    pages++;
  } while (cursor && pages < 100);
  console.log(
    'pagination par 1 ->', seen.length, 'publications |', new Set(seen).size, 'distinctes |',
    'meme ordre que le fil complet:', seen.join() === ordered.join(),
  );

  console.log('curseur falsifie ->', await code(run(vb, { cursor: 'zzz' })));
} catch (error) {
  console.log('ERREUR :', error.message);
} finally {
  await cleanup();
  console.log('nettoyage effectue');
  await prisma.$disconnect();
  process.exit(0);
}