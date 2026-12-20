// @ts-nocheck
// =============================================================================
// scripts/test-posts-service.ts
// Test de createPost / getPost : format de la carte, visibilité, isolation.
// Crée des comptes temporaires puis SUPPRIME tout (base de développement seulement).
// Lancement : npx tsx scripts/test-posts-service.ts
// =============================================================================
import { prisma } from '../src/lib/prisma.js';
import { createPost, getPost } from '../src/modules/posts/posts.service.js';

const inst = await prisma.institution.findUnique({
  where: { code: process.env.SEED_INSTITUTION_CODE.toUpperCase() },
});
const admin = await prisma.user.findFirst({
  where: { role: 'ADMIN' },
  select: { id: true, institutionId: true },
});

const emails = ['t.pa@exemple.cg', 't.pb@exemple.cg', 't.pc@exemple.cg', 't.po@exemple.cg'];

async function cleanup() {
  // Les publications et les likes disparaissent avec leurs utilisateurs (suppression en cascade)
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

  const A = await mk(emails[0], inst, F1, 'ACTIVE'); // auteur
  const B = await mk(emails[1], inst, F1, 'ACTIVE'); // lecteur
  const C = await mk(emails[2], inst, F1, 'BANNED'); // auteur banni
  const O = await mk(emails[3], other, OF, 'ACTIVE'); // autre établissement

  const va = { userId: A.id, institutionId: inst.id, role: 'STUDENT' };
  const vb = { userId: B.id, institutionId: inst.id, role: 'STUDENT' };
  const vo = { userId: O.id, institutionId: other.id, role: 'STUDENT' };
  const vadmin = { userId: admin.id, institutionId: admin.institutionId, role: 'ADMIN' };

  // --- Création ------------------------------------------------------------------
  const created = await createPost(va, { category: 'RESOURCE', content: 'Fiche de revision' });
  console.log('champs:', Object.keys(created).sort().join(', '));
  console.log(
    'auteur:',
    Object.keys(created.author).sort().join(', '),
    '| email expose:',
    'email' in created.author,
  );
  console.log(
    'valeurs: isMine=' + created.isMine,
    'isLiked=' + created.isLiked,
    'likes=' + created.likesCount,
    'commentaires=' + created.commentsCount,
    'pieces jointes=' + created.attachments.length,
    'lien=' + created.linkUrl,
  );

  const withLink = await createPost(va, {
    category: 'GROUP_SEARCH',
    content: 'Qui veut reviser ?',
    linkUrl: 'https://exemple.cg/cours',
  });
  console.log('avec lien ->', withLink.linkUrl);
  console.log('administrateur ->', await code(createPost(vadmin, { category: 'RESOURCE', content: 'x' })));

  // --- Lecture -------------------------------------------------------------------
  const seenByB = await getPost(vb, created.id);
  console.log('lu par un autre etudiant -> isMine=' + seenByB.isMine, 'isLiked=' + seenByB.isLiked);

  await prisma.like.create({ data: { userId: B.id, postId: created.id } });
  const likedByB = await getPost(vb, created.id);
  const asAuthor = await getPost(va, created.id);
  console.log('apres un like de B -> isLiked (B)=' + likedByB.isLiked, '| isLiked (auteur)=' + asAuthor.isLiked);

  console.log('autre etablissement ->', await code(getPost(vo, created.id)));
  console.log('identifiant inexistant ->', await code(getPost(vb, 'inexistant')));

  const bannedPost = await prisma.post.create({
    data: { institutionId: inst.id, authorId: C.id, category: 'RESOURCE', content: 'x' },
    select: { id: true },
  });
  console.log('auteur banni ->', await code(getPost(vb, bannedPost.id)));

  await prisma.post.update({ where: { id: created.id }, data: { deletedAt: new Date() } });
  console.log('publication supprimee ->', await code(getPost(vb, created.id)));
} catch (error) {
  console.log('ERREUR :', error.message);
} finally {
  await cleanup();
  console.log('nettoyage effectue');
  await prisma.$disconnect();
  process.exit(0);
}