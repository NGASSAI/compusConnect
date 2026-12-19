// @ts-nocheck
// =============================================================================
// scripts/test-avatar.ts
// Test réel de PUT / DELETE /api/users/me/avatar : requêtes HTTP multipart,
// envoi chez Cloudinary, contrôle de l'URL en ligne, puis nettoyage.
// S'arrête sans rien faire si l'admin a déjà une photo (pour ne jamais l'effacer).
// Lancement : npx tsx scripts/test-avatar.ts
// =============================================================================
import { app } from '../src/app.js';
import { deleteAvatar } from '../src/lib/cloudinary.js';
import { prisma } from '../src/lib/prisma.js';

const server = app.listen(4001);
const base = 'http://localhost:4001/api';

const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true, avatarUrl: true } });

if (admin.avatarUrl !== null) {
  console.info('TEST ANNULE : l\'admin a deja une photo');
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

try {
  // --- Connexion ----------------------------------------------------------------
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
  const form = (field, buffer, type, name) => {
    const fd = new FormData();
    fd.append(field, new Blob([buffer], { type }), name);
    return fd;
  };

  async function call(label, method, body, options = {}) {
    const headers = options.withCookie === false ? {} : { Cookie: cookies };
    if (typeof body === 'string') headers['Content-Type'] = 'application/json';
    const r = await fetch(base + '/users/me/avatar', { method, headers, body });
    const j = await r.json();
    console.info(label.padEnd(38), '->', r.status, j.error ? j.error.code : 'ok');
    return { r, j };
  }

  // --- Tests --------------------------------------------------------------------
  await call('envoi sans cookie', 'PUT', form('avatar', PNG, 'image/png', 'a.png'), { withCookie: false });

  const first = await call('envoi PNG valide', 'PUT', form('avatar', PNG, 'image/png', 'a.png'));
  const url1 = first.j.data.user.avatarUrl;
  console.info('  url Cloudinary en https:', url1.startsWith('https://res.cloudinary.com/'), '| cache-control:', first.r.headers.get('cache-control'));

  // L'image est-elle réellement en ligne, et recadrée en carré 512 x 512 ?
  const img = await fetch(url1);
  const bytes = Buffer.from(await img.arrayBuffer());
  const isPng = bytes.length > 24 && bytes.subarray(1, 4).toString('ascii') === 'PNG';
  const size = isPng ? bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20) : 'format ' + img.headers.get('content-type');
  console.info('  image en ligne ->', img.status, img.headers.get('content-type'), '| dimensions:', size);

  const me = await (await fetch(base + '/users/me', { headers: { Cookie: cookies } })).json();
  console.info('  /users/me renvoie la meme url:', me.data.user.avatarUrl === url1);

  const second = await call('remplacement par un nouvel envoi', 'PUT', form('avatar', PNG, 'image/png', 'b.png'));
  console.info('  url differente (version) :', second.j.data.user.avatarUrl !== url1, '| meme emplacement:', second.j.data.user.avatarUrl.includes('/campusconnect/avatars/' + admin.id));

  await call('texte renomme .png', 'PUT', form('avatar', Buffer.from('pas une image'), 'image/png', 'a.png'));
  await call('PDF', 'PUT', form('avatar', Buffer.from('%PDF-1.4'), 'application/pdf', 'a.pdf'));
  await call('mauvais nom de champ', 'PUT', form('photo', PNG, 'image/png', 'a.png'));
  await call('requete JSON sans fichier', 'PUT', JSON.stringify({ a: 1 }));

  const removed = await call('suppression', 'DELETE');
  console.info('  avatarUrl apres suppression:', removed.j.data.user.avatarUrl);
  await call('suppression a nouveau', 'DELETE');
  await call('suppression sans cookie', 'DELETE', undefined, { withCookie: false });
} catch (error) {
  console.info('ERREUR :', error.message);
} finally {
  await prisma.user.update({ where: { id: admin.id }, data: { avatarUrl: null } });
  await deleteAvatar(admin.id).catch(() => {});
  console.info('nettoyage effectue');
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}