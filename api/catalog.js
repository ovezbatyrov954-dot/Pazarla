import {
  ANDROID_ALT_PACKAGE,
  ANDROID_PACKAGE,
  ANDROID_UPLOAD_FINGERPRINT,
  FINGERPRINT_RE,
  HttpError,
  check,
  getPaytr,
  getSettings,
  int,
  publicSettings,
  route,
  safeBannerImage,
  safeLink,
  supabase,
} from './_lib.js';

const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
const ADSENSE_CLIENT_RE = /^ca-pub-\d{10,20}$/;
const ADS_TXT_AUTHORITY = 'f08c47fec0942fa0';

async function getBootstrap() {
  const [categories, countries, banners, settings, paytr] = await Promise.all([
    supabase.from('categories').select('*').order('sort_order'),
    supabase.from('countries').select('*').eq('is_active', true).order('name'),
    supabase.from('banners').select('*').eq('is_active', true).order('sort_order'),
    getSettings(),
    getPaytr(),
  ]);
  return {
    categories: check(categories),
    countries: check(countries),
    banners: check(banners).map((b) => ({
      ...b,
      image_url: safeBannerImage(b.image_url),
      link_url: safeLink(b.link_url),
    })),
    settings: publicSettings(settings, !!paytr),
  };
}

async function getCities(req) {
  const country = String(req.query.country || '').toUpperCase();
  if (!COUNTRY_CODE_RE.test(country)) throw new HttpError(400, 'Geçersiz ülke kodu.', 'INVALID_COUNTRY');
  return check(
    await supabase
      .from('cities')
      .select('id,name,country_code,sort_order')
      .eq('country_code', country)
      .order('sort_order')
      .order('name'),
  );
}

async function getDistricts(req) {
  const cityId = int(req.query.city_id);
  if (!cityId || cityId < 1) throw new HttpError(400, 'Geçersiz şehir kodu.', 'INVALID_CITY');
  return check(
    await supabase.from('districts').select('id,name,city_id').eq('city_id', cityId).order('name'),
  );
}

async function getAssetLinks() {
  const settings = await getSettings();
  const extra = (Array.isArray(settings.android_fingerprints) ? settings.android_fingerprints : []).filter((f) =>
    FINGERPRINT_RE.test(f),
  );
  const fingerprints = [...new Set([ANDROID_UPLOAD_FINGERPRINT, ...extra])];
  return [ANDROID_PACKAGE, ANDROID_ALT_PACKAGE].map((packageName) => ({
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: fingerprints },
  }));
}

async function getAdsTxt() {
  const settings = await getSettings();
  const client = settings.ads?.client || '';
  if (!ADSENSE_CLIENT_RE.test(client)) return '';
  return `google.com, pub-${client.slice('ca-pub-'.length)}, DIRECT, ${ADS_TXT_AUTHORITY}\n`;
}

export default route(async (req, res) => {
  if (req.method !== 'GET') throw new HttpError(405, 'Bu istek yöntemi desteklenmiyor.', 'METHOD_NOT_ALLOWED');
  const action = String(req.query.action || '');

  if (action === 'bootstrap') return res.status(200).json(await getBootstrap());
  if (action === 'cities') return res.status(200).json(await getCities(req));
  if (action === 'districts') return res.status(200).json(await getDistricts(req));
  if (action === 'assetlinks') return res.status(200).json(await getAssetLinks());
  if (action === 'adstxt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(await getAdsTxt());
  }

  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
