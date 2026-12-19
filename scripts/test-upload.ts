// @ts-nocheck
// =============================================================================
// scripts/test-upload.ts
// Test du middleware de réception d'images avec de vraies requêtes multipart.
// N'écrit rien en base ni chez Cloudinary.
// Lancement : npx tsx scripts/test-upload.ts
// =============================================================================
import express from 'express';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { detectImageKind, uploadAvatarImage } from '../src/middlewares/upload.js';

const app = express();
app.post('/t', uploadAvatarImage, (req, res) => {
  res.json({
    success: true,
    data: { kind: detectImageKind(req.file.buffer), size: req.file.size },
  });
});
app.use(errorHandler);

const server = app.listen(4003);
const url = 'http://localhost:4003/t';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(10)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]);

function form(parts) {
  const fd = new FormData();
  for (const p of parts) {
    if (p.text !== undefined) fd.append(p.field, p.text);
    else fd.append(p.field, new Blob([p.buffer], { type: p.type }), p.name || 'fichier');
  }
  return fd;
}

async function send(label, body, headers) {
  const r = await fetch(url, { method: 'POST', body, headers });
  const j = await r.json();
  const detail = j.error ? j.error.code : j.data.kind;
  console.info(label.padEnd(42), '->', r.status, detail);
}

const avatar = (buffer, type, name) => form([{ field: 'avatar', buffer, type, name }]);

await send('PNG valide', avatar(PNG, 'image/png', 'a.png'));
await send('PNG declare en JPEG (contenu reel prime)', avatar(PNG, 'image/jpeg', 'a.jpg'));
await send('JPEG valide', avatar(JPEG, 'image/jpeg', 'a.jpg'));
await send('WebP valide', avatar(WEBP, 'image/webp', 'a.webp'));
await send('texte renomme .png', avatar(Buffer.from('ceci n est pas une image'), 'image/png', 'a.png'));
await send('executable (MZ) renomme .png', avatar(EXE, 'image/png', 'a.png'));
await send('PDF', avatar(Buffer.from('%PDF-1.4'), 'application/pdf', 'a.pdf'));
await send('SVG', avatar(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'a.svg'));
await send('fichier de 3 Mo', avatar(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]), 'image/png', 'gros.png'));
await send('mauvais nom de champ', form([{ field: 'photo', buffer: PNG, type: 'image/png', name: 'a.png' }]));
await send('champ texte en plus', form([
  { field: 'avatar', buffer: PNG, type: 'image/png', name: 'a.png' },
  { field: 'role', text: 'ADMIN' },
]));
await send('deux fichiers', form([
  { field: 'avatar', buffer: PNG, type: 'image/png', name: 'a.png' },
  { field: 'avatar', buffer: PNG, type: 'image/png', name: 'b.png' },
]));
await send('requete JSON sans fichier', JSON.stringify({ a: 1 }), { 'Content-Type': 'application/json' });

server.close();
process.exit(0);