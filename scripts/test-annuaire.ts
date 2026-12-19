// @ts-nocheck
// =============================================================================
// scripts/test-annuaire.ts
// Test réel de l'annuaire (GET /api/users) avec de vraies requêtes HTTP.
// Crée des comptes temporaires, se connecte avec l'admin du seed, puis SUPPRIME
// tout ce qu'il a créé, même en cas d'erreur.
// Lancement : npx tsx scripts/test-annuaire.ts
// À ne lancer que sur la base de développement.
// =============================================================================
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

const server = app.listen(4001);
const base = 'http://localhost:4001/api';

const inst = await prisma.institution.findUnique({
  where: { code: process.env.SEED_INSTITUTION_CODE.toUpperCase() },
});
const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } });

const emails = ['t.s1@exemple.cg', 't.s2@exemple.cg', 't.s3@exemple.cg', 't.p@exemple.cg', 't.o@exemple.cg'];

async function cleanup() {
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.subject.deleteMany({ where: { nameKey: 'algorithmique test tmp' } });
  await prisma.filiere.deleteMany({ where: { institutionId: inst.id, code: { in: ['TEST-F1', 'TEST-F2'] } } });
  await prisma.institution.deleteMany({ where: { code: 'TESTINST' } });
}

try {
  await cleanup();

  // --- Données de test -----------------------------------------------------------
  const F1 = await prisma.filiere.create({ data: { institutionId: inst.id, code: 'TEST-F1', name: 'Filiere test un' } });
  const F2 = await prisma.filiere.create({ data: { institutionId: inst.id, code: 'TEST-F2', name: 'Filiere test deux' } });
  const other = await prisma.institution.create({ data: { code: 'TESTINST', name: 'Autre etablissement' } });
  const OF = await prisma.filiere.create({ data: { institutionId: other.id, code: 'X', name: 'X' } });

  const mk = (email, first, last, level, f, extra) =>
    prisma.user.create({
      data: {
        passwordHash: 'x',
        email,
        firstName: first,
        lastName: last,
        level,
        institutionId: f.institutionId,
        filiereId: f.id,
        status: 'ACTIVE',
        ...extra,
      },
      select: { id: true },
    });

  const S1 = await mk(emails[0], 'Awa', 'Koumba', 'L2', F1, { isMentor: true });
  const S2 = await mk(emails[1], 'Jean', 'Dupont', 'L2', F1);
  const S3 = await mk(emails[2], 'Awa', 'Nzamba', 'L1', F2);
  const P = await mk(emails[3], 'Paul', 'Attente', 'L2', F1, { status: 'PENDING' });
  const O = await mk(emails[4], 'Olivier', 'Ailleurs', 'L2', OF);

  const sub = await prisma.subject.create({
    data: { institutionId: inst.id, name: 'Algorithmique Test Tmp', nameKey: 'algorithmique test tmp' },
  });
  const subO = await prisma.subject.create({
    data: { institutionId: other.id, name: 'Algorithmique Test Tmp', nameKey: 'algorithmique test tmp' },
  });

  await prisma.userSubject.createMany({
    data: [
      { userId: S1.id, subjectId: sub.id, kind: 'STRONG' },
      { userId: S2.id, subjectId: sub.id, kind: 'SEEKING' },
      { userId: S3.id, subjectId: sub.id, kind: 'STRONG' },
      { userId: P.id, subjectId: sub.id, kind: 'STRONG' },
      { userId: O.id, subjectId: subO.id, kind: 'STRONG' },
    ],
  });
  await prisma.follow.create({ data: { followerId: admin.id, followingId: S1.id } });

  const tag = { [S1.id]: 'S1', [S2.id]: 'S2', [S3.id]: 'S3', [P.id]: 'P', [O.id]: 'O' };

  // --- Connexion de l'admin -----------------------------------------------------
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.SEED_ADMIN_EMAIL,
      password: process.env.SEED_ADMIN_PASSWORD,
    }),
  });
  const cookies = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  // --- Aides --------------------------------------------------------------------
  async function get(path, withCookie = true) {
    const r = await fetch(base + path, { headers: withCookie ? { Cookie: cookies } : {} });
    return { r, j: await r.json() };
  }

  async function names(path) {
    const { j } = await get(path);
    return j.data.users.filter((u) => tag[u.id]).map((u) => tag[u.id]).sort().join(',') || 'aucun';
  }

  async function status(what, path, withCookie = true) {
    const { r, j } = await get(path, withCookie);
    console.info(what, '->', r.status, j.error ? j.error.code : 'ok');
  }

  // --- Tests --------------------------------------------------------------------
  console.info('sans filtre ->', await names('/users?limit=50'));
  console.info('niveau L2 ->', await names('/users?limit=50&level=L2'));
  console.info('filiere F1 + L2 + mentor ->', await names('/users?limit=50&filiereId=' + F1.id + '&level=L2&isMentor=true'));
  console.info('skill (matiere maitrisee) ->', await names('/users?limit=50&skill=' + encodeURIComponent('algorithmique test tmp')));
  console.info('q awa ->', await names('/users?limit=50&q=awa'));
  console.info('q vide (ignore) ->', await names('/users?limit=50&q='));

  const card = await get('/users?limit=50');
  const s1 = card.j.data.users.find((u) => u.id === S1.id);
  console.info('champs:', Object.keys(s1).join(', '), '| cache-control:', card.r.headers.get('cache-control'));
  console.info('isFollowing S1:', s1.isFollowing, '| S3:', card.j.data.users.find((u) => u.id === S3.id).isFollowing);

  // Parcours page par page (une carte par page), comme le fera le frontend
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const { j } = await get('/users?limit=1&filiereId=' + F1.id + (cursor ? '&cursor=' + cursor : ''));
    seen.push(...j.data.users.map((u) => u.id));
    cursor = j.data.nextCursor;
    pages++;
  } while (cursor);
  console.info('filiere F1, pages de 1 ->', pages, 'pages |', new Set(seen).size, 'distincts | suite:', cursor);

  await status('q trop court', '/users?q=a');
  await status('joker %', '/users?q=%25');
  await status('niveau inconnu', '/users?level=L9');
  await status('isMentor invalide', '/users?isMentor=oui');
  await status('parametre inconnu', '/users?page=2');
  await status('limit 51', '/users?limit=51');
  await status('curseur falsifie', '/users?cursor=zzz');
  await status('sans cookie', '/users?limit=50', false);
  await status('/users/me toujours accessible', '/users/me');
} catch (error) {
  console.info('ERREUR :', error.message);
} finally {
  await cleanup();
  console.info('nettoyage effectue');
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}