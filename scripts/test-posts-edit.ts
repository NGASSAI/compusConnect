// @ts-nocheck
// =============================================================================
// scripts/test-posts-edit.ts
// Test de updatePost / deletePost : droits, étiquette « modifié », suppression logique.
// Crée des comptes temporaires puis SUPPRIME tout (base de développement seulement).
// Lancement : npx tsx scripts/test-posts-edit.ts
// =============================================================================
import { prisma } from '../src/lib/prisma.js';
import {
  createPost,
  deletePost,
  getPost,
  listPosts,
  updatePost,
} from '../src/modules/posts/posts.service.js';

const inst = await prisma.institution.findUnique({
  where: { code: process.env.SEED_INSTITUTION_CODE.toUpperCase() },
});
const admin = await prisma.user.findFirst({
  where: { role: 'ADMIN' },
  select: { id: true, institutionId: true },
});

const emails = ['t.ea@exemple.cg', 't.eb@exemple.cg', 't.eo@exemple.cg'];

async function cleanup() {
  // Les publications et les likes disparaissent avec leurs utilisateurs (cascade)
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

  const mk = (email, institution, filiere) =>
    prisma.user.create({
      data: {
        passwordHash: 'x',
        email,
        firstName: 'Tmp',
        lastName: 'Etudiant',
        level: 'L2',
        institutionId: institution.id,
        filiereId: filiere.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

  const A = await mk(emails[0], inst, F1); // auteur
  const B = await mk(emails[1], inst, F1); // autre étudiant
  const O = await mk(emails[2], other, OF); // autre établissement

  const va = { userId: A.id, institutionId: inst.id, role: 'STUDENT' };
  const vb = { userId: B.id, institutionId: inst.id, role: 'STUDENT' };
  const vo = { userId: O.id, institutionId: other.id, role: 'STUDENT' };
  const vadmin = { userId: admin.id, institutionId: admin.institutionId, role: 'ADMIN' };

  // --- Modification --------------------------------------------------------------
  const created = await createPost(va, { category: 'RESOURCE', content: 'Texte initial' });
  const id = created.id;
  console.log('creation -> editedAt:', created.editedAt);

  const same = await updatePost(va, id, { content: 'Texte initial', category: 'RESOURCE' });
  console.log('memes valeurs -> editedAt:', same.editedAt);

  const edited = await updatePost(va, id, { content: 'Texte corrige' });
  console.log(
    'modification -> contenu:', edited.content,
    '| editedAt renseigne:', edited.editedAt instanceof Date,
    '| categorie:', edited.category,
  );

  const withLink = await updatePost(va, id, { linkUrl: 'https://exemple.cg/x', category: 'GROUP_SEARCH' });
  console.log('ajout lien + categorie ->', withLink.linkUrl, withLink.category);

  const noLink = await updatePost(va, id, { linkUrl: null });
  console.log('retrait du lien ->', noLink.linkUrl);

  // Un like modifie le compteur mais ne doit pas déclencher l'étiquette « modifié »
  const editedAtBefore = noLink.editedAt.getTime();
  await prisma.like.create({ data: { userId: B.id, postId: id } });
  await prisma.post.update({ where: { id }, data: { likesCount: { increment: 1 } } });
  const afterLike = await getPost(vb, id);
  console.log(
    'apres un like -> editedAt inchange:', afterLike.editedAt.getTime() === editedAtBefore,
    '| likes:', afterLike.likesCount,
  );

  // --- Droits ----------------------------------------------------------------------
  console.log('modifier la publication d un autre ->', await code(updatePost(vb, id, { content: 'Piratage' })));
  console.log('modifier en tant qu administrateur ->', await code(updatePost(vadmin, id, { content: 'x' })));
  console.log('modifier depuis un autre etablissement ->', await code(updatePost(vo, id, { content: 'x' })));
  console.log('modifier une publication inexistante ->', await code(updatePost(va, 'inexistant', { content: 'x' })));
  console.log('contenu de la publication apres ces refus ->', (await getPost(va, id)).content);

  console.log('supprimer la publication d un autre ->', await code(deletePost(vb, id)));
  console.log('supprimer depuis un autre etablissement ->', await code(deletePost(vo, id)));

  // --- Suppression -------------------------------------------------------------------
  console.log('suppression par l auteur ->', await code(deletePost(va, id)));
  const row = await prisma.post.findUnique({ where: { id }, select: { deletedAt: true } });
  console.log(
    'publication apres suppression ->', await code(getPost(vb, id)),
    '| ligne conservee en base (suppression logique):', row !== null && row.deletedAt !== null,
  );
  const feed = await listPosts(vb, { limit: 50, scope: 'all', authorId: A.id });
  console.log('fil de A apres suppression -> publication absente:', !feed.posts.some((p) => p.id === id));
  console.log('supprimer a nouveau (auteur) ->', await code(deletePost(va, id)));
  console.log('supprimer par un autre apres suppression ->', await code(deletePost(vb, id)));
  console.log('modifier une publication supprimee ->', await code(updatePost(va, id, { content: 'x' })));
} catch (error) {
  console.log('ERREUR :', error.message);
} finally {
  await cleanup();
  console.log('nettoyage effectue');
  await prisma.$disconnect();
  process.exit(0);
}