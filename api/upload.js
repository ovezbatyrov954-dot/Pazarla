import crypto from 'crypto';
import { BUCKETS, HttpError, body, publicPrefix, rateLimit, requireAuth, route, supabase } from './_lib.js';
import { sendJson } from './_domain.js';

const MAX_BYTES = 3 * 1024 * 1024;

function decodeJpeg(value) {
  if (typeof value !== 'string' || !value) throw new HttpError(400, 'Fotoğraf verisi eksik.', 'INVALID_INPUT');
  const buffer = Buffer.from(value, 'base64');
  if (buffer.length === 0) throw new HttpError(400, 'Fotoğraf verisi eksik.', 'INVALID_INPUT');
  if (buffer.length > MAX_BYTES) throw new HttpError(413, 'Dosya çok büyük.', 'TOO_LARGE');
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
    throw new HttpError(400, 'Yalnızca JPEG fotoğraflar kabul edilir.', 'INVALID_IMAGE');
  }
  return buffer;
}

async function putObject(bucket, path, buffer) {
  const { error } = await supabase.storage.from(bucket).upload(path, buffer, {
    contentType: 'image/jpeg',
    cacheControl: '31536000',
    upsert: false,
  });
  if (error) throw error;
  return publicPrefix(bucket) + path;
}

export default route(async (req, res) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Bu istek yöntemi desteklenmiyor.', 'METHOD_NOT_ALLOWED');
  const a = await requireAuth(req);
  await rateLimit(`upload:${a.user.id}`, 300, 3600, 'Çok fazla fotoğraf yüklediniz. Lütfen daha sonra tekrar deneyin.');

  const b = body(req);
  const uid = a.user.id;
  const name = crypto.randomBytes(16).toString('hex');

  if (b.kind === 'listing') {
    const main = decodeJpeg(b.main);
    const thumb = decodeJpeg(b.thumb);
    const url = await putObject(BUCKETS.listing, `${uid}/${name}.jpg`, main);
    await putObject(BUCKETS.listing, `${uid}/${name}_t.jpg`, thumb);
    return sendJson(res, { url });
  }

  if (b.kind === 'avatar') {
    const url = await putObject(BUCKETS.avatar, `${uid}/${name}.jpg`, decodeJpeg(b.main));
    const { error } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', uid);
    if (error) throw error;
    return sendJson(res, { url });
  }

  throw new HttpError(400, 'Geçersiz yükleme türü.', 'INVALID_KIND');
});
