// @ts-nocheck
// =============================================================================
// scripts/test-posts-edit-http.ts
// Test réel de PATCH et DELETE /api/posts/:id avec de vraies requêtes HTTP et de
// vrais cookies. Crée deux étudiants temporaires (qui peuvent se connecter), utilise
// l'admin du seed, puis SUPPRIME tout (base de développement seulement).
// Lancement : npx tsx scripts/test-posts-edit-http.ts
// =============================================================================
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword } from '../src/utils/password.js';

const server = app.listen(4001);
const base = 'http://localhost:4001/api';
const PASSWORD = 'TestPosts-2026';

const inst = await prisma.institution.findUnique({
  where: { code: process.env.SEED_INSTITUTION_CODE.toUpperCase() },
});
const emails = ['t.xa@exemple.cg', 't.xb@exemple.cg'];

async function cleanup() {
  // Les publications disparaissent avec leurs utilisateurs (cascade)
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.filiere.deleteMany({ where: { institutionId: inst.id, code: 'TEST-F1' } });
}

// --- Aides ------------------------------------------------------------------------------

async function login(email, password) {
  const r = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (r.status !== 200) throw new Error('connexion impossible pour ' + email);
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

async function call(method, path, cookie, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { r, j: await r.json() };
}

function show(label, { r, j }) {
  console.info(label.padEnd(44), '->', r.status, j.error ? j.error.code : 'ok');
}

try {
  await cleanup();

  // --- Données de test ---------------------------------------------------------------
  const F1 = await prisma.filiere.create({
    data: { institutionId: inst.id, code: 'TEST-F1', name: 'Filiere test un' },
  });
  const passwordHash = await hashPassword(PASSWORD);
  const mk = (email) =>
    prisma.user.create({
      data: {
        passwordHash,
        email,
        firstName: 'Tmp',
        lastName: 'Etudiant',
        level: 'L2',
        institutionId: inst.id,
        filiereId: F1.id,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
      select: { id: true },
    });
  await mk(emails[0]); // A : auteur
  await mk(emails[1]); // B : autre étudiant

  const ca = await login(emails[0], PASSWORD);
  const cb = await login(emails[1], PASSWORD);
  const cadmin = await login(process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  // Compte TOUTES les écritures (PATCH / DELETE) de A : le limiteur les compte toutes,
  // y compris celles que la validation refuse ensuite
  let aWrites = 0;
  const writeA = (method, path, body) => {
    aWrites++;
    return call(method, path, ca, body);
  };

  // --- Publication à modifier ----------------------------------------------------------
  const created = await call('POST', '/posts', ca, { category: 'RESOURCE', content: 'Texte initial' });
  const id = created.j.data.post.id;

  // --- Modification ----------------------------------------------------------------------
  show('modification sans cookie', await call('PATCH', '/posts/' + id, null, { content: 'x' }));

  const edit = await writeA('PATCH', '/posts/' + id, { content: 'Texte corrige' });
  show('modification par l auteur', edit);
  const editedAt1 = edit.j.data.post.editedAt;
  console.info(
    '  contenu:', edit.j.data.post.content,
    '| editedAt renseigne:', editedAt1 !== null,
    '| cache-control:', edit.r.headers.get('cache-control'),
  );

  const same = await writeA('PATCH', '/posts/' + id, { content: 'Texte corrige' });
  show('memes valeurs (editedAt inchange)', same);
  console.info('  editedAt inchange:', same.j.data.post.editedAt === editedAt1);

  const withLink = await writeA('PATCH', '/posts/' + id, { linkUrl: 'https://exemple.cg/x' });
  show('ajout d un lien', withLink);
  console.info('  lien:', withLink.j.data.post.linkUrl);

  const noLink = await writeA('PATCH', '/posts/' + id, { linkUrl: '' });
  show('retrait du lien (chaine vide)', noLink);
  console.info('  lien:', noLink.j.data.post.linkUrl);

  show('corps vide', await writeA('PATCH', '/posts/' + id, {}));
  show('champ authorId injecte', await writeA('PATCH', '/posts/' + id, { authorId: 'x' }));
  show('champ likesCount injecte', await writeA('PATCH', '/posts/' + id, { likesCount: 999 }));
  show('champ deletedAt injecte', await writeA('PATCH', '/posts/' + id, { deletedAt: null }));
  show('lien javascript:', await writeA('PATCH', '/posts/' + id, { linkUrl: 'javascript:alert(1)' }));

  show('modification par un autre etudiant', await call('PATCH', '/posts/' + id, cb, { content: 'Piratage' }));
  show('modification par un administrateur', await call('PATCH', '/posts/' + id, cadmin, { content: 'x' }));
  show('publication inexistante', await writeA('PATCH', '/posts/inexistant', { content: 'x' }));
  show('identifiant mal forme', await writeA('PATCH', '/posts/a%20b', { content: 'x' }));

  const after = await call('GET', '/posts/' + id, ca);
  console.info('contenu apres ces refus:', after.j.data.post.content);

  // --- Suppression ----------------------------------------------------------------------
  show('suppression sans cookie', await call('DELETE', '/posts/' + id, null));
  show('suppression par un autre etudiant', await call('DELETE', '/posts/' + id, cb));
  show('suppression par l auteur', await writeA('DELETE', '/posts/' + id));
  show('lecture apres suppression', await call('GET', '/posts/' + id, ca));
  show('suppression a nouveau (auteur)', await writeA('DELETE', '/posts/' + id));
  show('suppression par un autre apres suppression', await call('DELETE', '/posts/' + id, cb));
  show('modification apres suppression', await writeA('PATCH', '/posts/' + id, { content: 'x' }));

  // --- Limite d'écriture : 60 requêtes par 15 minutes et par étudiant ----------------------------
  let first429 = null;
  for (let i = 0; i < 70; i++) {
    const res = await writeA('PATCH', '/posts/inexistant', { content: 'x' });
    if (res.r.status === 429) {
      first429 = aWrites;
      break;
    }
  }
  console.info('premiere limite atteinte a la requete numero', first429, '(attendu 61)');
  show('etudiant B (meme IP) apres la limite de A', await call('DELETE', '/posts/inexistant', cb));
} catch (error) {
  console.info('ERREUR :', error.message);
} finally {
  await cleanup();
  console.info('nettoyage effectue');
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}