// @ts-nocheck
// =============================================================================
// scripts/test-posts-http.ts
// Test réel des routes /api/posts avec de vraies requêtes HTTP et de vrais cookies.
// Crée deux étudiants temporaires (qui peuvent se connecter), puis SUPPRIME tout
// (base de développement seulement).
// Lancement : npx tsx scripts/test-posts-http.ts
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
const emails = ['t.ha@exemple.cg', 't.hb@exemple.cg'];

async function cleanup() {
  // Les publications et les abonnements disparaissent avec leurs utilisateurs (cascade)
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  const A = await mk(emails[0]); // auteur
  const B = await mk(emails[1]); // lecteur

  const ca = await login(emails[0], PASSWORD);
  const cb = await login(emails[1], PASSWORD);
  const cadmin = await login(process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  // Compte les requêtes de A vers POST /posts (le limiteur compte aussi les invalides)
  let aCount = 0;
  const postA = (body) => {
    aCount++;
    return call('POST', '/posts', ca, body);
  };

  const tagOf = {};
  const order = ({ j }) =>
    j.data.posts.filter((p) => tagOf[p.id]).map((p) => tagOf[p.id]).join(',') || 'aucune';
  const valid = { category: 'RESOURCE', content: 'Fiche de revision' };

  // --- Création ------------------------------------------------------------------------
  show('creation sans cookie', await call('POST', '/posts', null, valid));
  show('creation par un administrateur', await call('POST', '/posts', cadmin, valid));

  const c1 = await postA(valid);
  show('creation valide', c1);
  const p1 = c1.j.data.post;
  tagOf[p1.id] = 'p1';
  console.info(
    '  isMine:', p1.isMine,
    '| email auteur expose:', 'email' in p1.author,
    '| cache-control:', c1.r.headers.get('cache-control'),
  );

  show('champ authorId injecte', await postA({ ...valid, authorId: B.id }));
  show('champ institutionId injecte', await postA({ ...valid, institutionId: 'x' }));
  show('contenu vide', await postA({ category: 'RESOURCE', content: '   ' }));
  show('lien javascript:', await postA({ ...valid, linkUrl: 'javascript:alert(1)' }));
  show('categorie inconnue', await postA({ category: 'AUTRE', content: 'x' }));

  await sleep(15);
  const c2 = await postA({ category: 'GROUP_SEARCH', content: 'Qui veut reviser ?', linkUrl: 'https://exemple.cg/cours' });
  show('creation avec lien', c2);
  tagOf[c2.j.data.post.id] = 'p2';
  console.info('  lien enregistre:', c2.j.data.post.linkUrl);

  await sleep(15);
  const c3 = await postA({ category: 'COURSE_QUESTION', content: 'Question sur le chapitre 3' });
  show('creation 3', c3);
  tagOf[c3.j.data.post.id] = 'p3';

  // --- Lecture d'une publication ------------------------------------------------------
  const byB = await call('GET', '/posts/' + p1.id, cb);
  show('lecture par un autre etudiant', byB);
  console.info('  isMine:', byB.j.data.post.isMine, '| isLiked:', byB.j.data.post.isLiked);
  const byA = await call('GET', '/posts/' + p1.id, ca);
  show('lecture par l auteur', byA);
  console.info('  isMine:', byA.j.data.post.isMine);
  show('publication inexistante', await call('GET', '/posts/inexistant', cb));
  show('identifiant mal forme', await call('GET', '/posts/a%20b', cb));
  show('lecture sans cookie', await call('GET', '/posts/' + p1.id));

  // --- Fil d'actualité -------------------------------------------------------------------
  console.info('fil complet (vu par B)'.padEnd(44), '->', order(await call('GET', '/posts?limit=50', cb)));
  console.info('abonnements, avant de suivre A'.padEnd(44), '->', order(await call('GET', '/posts?limit=50&scope=following', cb)));
  show('B suit A', await call('POST', '/users/' + A.id + '/follow', cb));
  console.info('abonnements, apres'.padEnd(44), '->', order(await call('GET', '/posts?limit=50&scope=following', cb)));
  console.info('categorie RESOURCE de A'.padEnd(44), '->', order(await call('GET', '/posts?limit=50&category=RESOURCE&authorId=' + A.id, cb)));
  console.info('profil de A (authorId)'.padEnd(44), '->', order(await call('GET', '/posts?limit=50&authorId=' + A.id, cb)));
  console.info('profil de B (aucune publication)'.padEnd(44), '->', order(await call('GET', '/posts?limit=50&authorId=' + B.id, cb)));

  // Pagination, une publication par page, comme le fera le frontend
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const res = await call('GET', '/posts?limit=1&authorId=' + A.id + (cursor ? '&cursor=' + cursor : ''), cb);
    seen.push(...res.j.data.posts.map((p) => tagOf[p.id]));
    cursor = res.j.data.nextCursor;
    pages++;
  } while (cursor && pages < 20);
  console.info(
    'pagination par 1 ->', pages, 'pages |', new Set(seen).size, 'distinctes | meme ordre:',
    seen.join() === 'p3,p2,p1',
  );

  show('limit 51', await call('GET', '/posts?limit=51', cb));
  show('parametre inconnu', await call('GET', '/posts?page=2', cb));
  show('scope inconnu', await call('GET', '/posts?scope=tout', cb));
  show('curseur falsifie', await call('GET', '/posts?cursor=zzz', cb));
  show('fil sans cookie', await call('GET', '/posts'));

  // --- Limite de création : 10 requêtes par heure et par étudiant ----------------------------
  let first429 = null;
  for (let i = 0; i < 8; i++) {
    const res = await postA({ category: 'RESOURCE', content: 'Spam ' + i });
    if (res.r.status === 429) {
      first429 = aCount;
      break;
    }
  }
  console.info('premiere limite atteinte a la requete numero', first429, '(attendu 11)');
  show('etudiant B (meme IP) apres la limite de A', await call('POST', '/posts', cb, valid));

  // --- Auteur banni ------------------------------------------------------------------------
  await prisma.user.update({ where: { id: A.id }, data: { status: 'BANNED' } });
  show('publication d un auteur banni', await call('GET', '/posts/' + p1.id, cb));
  console.info('fil sans les publications du banni'.padEnd(44), '->', order(await call('GET', '/posts?limit=50', cb)));
  show('auteur banni tente de publier', await call('POST', '/posts', ca, valid));
} catch (error) {
  console.info('ERREUR :', error.message);
} finally {
  await cleanup();
  console.info('nettoyage effectue');
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}