// Il, kategori ve ilce tohum verisini Supabase REST API'si uzerinden yukler (idempotent: upsert).
// Kullanim: node scripts/seed-catalog.mjs   (VITE_SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY .env.development.local icinde olmali)
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.development.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1).replace(/^['"]|['"]$/g, '')];
    }),
);

const BASE = env.VITE_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!BASE || !KEY) throw new Error('VITE_SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY gerekli.');

const CITIES = [
  'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Amasya', 'Ankara', 'Antalya', 'Artvin', 'Aydın', 'Balıkesir',
  'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa', 'Çanakkale', 'Çankırı', 'Çorum', 'Denizli',
  'Diyarbakır', 'Edirne', 'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir', 'Gaziantep', 'Giresun', 'Gümüşhane', 'Hakkari',
  'Hatay', 'Isparta', 'Mersin', 'İstanbul', 'İzmir', 'Kars', 'Kastamonu', 'Kayseri', 'Kırklareli', 'Kırşehir',
  'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa', 'Kahramanmaraş', 'Mardin', 'Muğla', 'Muş', 'Nevşehir',
  'Niğde', 'Ordu', 'Rize', 'Sakarya', 'Samsun', 'Siirt', 'Sinop', 'Sivas', 'Tekirdağ', 'Tokat',
  'Trabzon', 'Tunceli', 'Şanlıurfa', 'Uşak', 'Van', 'Yozgat', 'Zonguldak', 'Aksaray', 'Bayburt', 'Karaman',
  'Kırıkkale', 'Batman', 'Şırnak', 'Bartın', 'Ardahan', 'Iğdır', 'Yalova', 'Karabük', 'Kilis', 'Osmaniye', 'Düzce',
];

// Ilce listesi su an yalnizca Istanbul ve Ankara icin. Diger iller icin satir ekleyip scripti yeniden calistirin.
const DISTRICTS = {
  34: ['Adalar', 'Arnavutköy', 'Ataşehir', 'Avcılar', 'Bağcılar', 'Bahçelievler', 'Bakırköy', 'Başakşehir', 'Bayrampaşa', 'Beşiktaş', 'Beykoz', 'Beylikdüzü', 'Beyoğlu', 'Büyükçekmece', 'Çatalca', 'Çekmeköy', 'Esenler', 'Esenyurt', 'Eyüpsultan', 'Fatih', 'Gaziosmanpaşa', 'Güngören', 'Kadıköy', 'Kağıthane', 'Kartal', 'Küçükçekmece', 'Maltepe', 'Pendik', 'Sancaktepe', 'Sarıyer', 'Silivri', 'Sultanbeyli', 'Sultangazi', 'Şile', 'Şişli', 'Tuzla', 'Ümraniye', 'Üsküdar', 'Zeytinburnu'],
  6: ['Altındağ', 'Çankaya', 'Etimesgut', 'Keçiören', 'Mamak', 'Sincan', 'Yenimahalle', 'Gölbaşı', 'Pursaklar', 'Polatlı', 'Beypazarı', 'Kızılcahamam', 'Nallıhan', 'Ayaş', 'Güdül', 'Haymana', 'Kalecik', 'Kazan', 'Çubuk', 'Elmadağ', 'Akyurt', 'Bala', 'Evren'],
};

const f = (key, label, type, extra = {}) => ({ key, label, type, ...extra });
const VEHICLE_FILTERS = [
  f('marka', 'Marka', 'text'),
  f('model', 'Model', 'text'),
  f('yil', 'Yıl', 'number', { min: 1950, max: 2026 }),
  f('km', 'Kilometre', 'number', { unit: 'km', min: 0, max: 2000000 }),
  f('yakit', 'Yakıt', 'select', { options: ['Benzin', 'Dizel', 'LPG', 'Elektrik', 'Hibrit'] }),
  f('vites', 'Vites', 'select', { options: ['Manuel', 'Otomatik'], only: [101, 102, 103] }),
];
const REAL_ESTATE_FILTERS = [
  f('m2', 'Metrekare', 'number', { unit: 'm²', min: 1, max: 100000 }),
  f('oda_sayisi', 'Oda sayısı', 'select', { options: ['1+0', '1+1', '2+1', '3+1', '4+1', '5+1 ve üzeri'], only: [301, 302, 305] }),
];

const TOP = [
  { id: 1, slug: 'arac', name: 'Araç', sort_order: 1, filters: VEHICLE_FILTERS, subs: [
    [101, 'Otomobil'], [102, 'Arazi & SUV'], [103, 'Ticari araç'], [104, 'Motosiklet'], [105, 'Bisiklet'], [106, 'Yedek parça'], [107, 'Diğer araç'],
  ] },
  { id: 2, slug: 'elektronik', name: 'Elektronik', sort_order: 2, filters: [f('marka', 'Marka', 'text'), f('garanti', 'Garanti', 'select', { options: ['Var', 'Yok'] })], subs: [
    [201, 'Telefon'], [202, 'Bilgisayar'], [203, 'Tablet'], [204, 'Televizyon'], [205, 'Kamera'], [206, 'Diğer elektronik'],
  ] },
  { id: 3, slug: 'emlak', name: 'Emlak', sort_order: 3, filters: REAL_ESTATE_FILTERS, subs: [
    [301, 'Satılık konut'], [302, 'Kiralık konut'], [303, 'Satılık arsa'], [304, 'Kiralık iş yeri'], [305, 'Satılık villa'],
    [306, 'Satılık iş yeri'], [307, 'Devre mülk'], [308, 'Oda & yurt'], [309, 'Konut projesi'],
  ] },
  { id: 4, slug: 'ev-bahce', name: 'Ev & Bahçe', sort_order: 4, filters: [f('marka', 'Marka', 'text')], subs: [
    [401, 'Mobilya'], [402, 'Beyaz eşya'], [403, 'Bahçe & yapı market'], [404, 'Dekorasyon'],
  ] },
  { id: 5, slug: 'moda', name: 'Moda', sort_order: 5, filters: [f('marka', 'Marka', 'text'), f('beden', 'Beden', 'select', { options: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Diğer'] })], subs: [
    [501, 'Giyim'], [502, 'Ayakkabı'], [503, 'Çanta & aksesuar'],
  ] },
  { id: 6, slug: 'hizmetler', name: 'Hizmetler', sort_order: 6, filters: [], subs: [
    [601, 'Usta & tamir'], [602, 'Ders & eğitim'], [603, 'Temizlik'], [604, 'Nakliye'],
  ] },
  { id: 7, slug: 'diger', name: 'Diğer', sort_order: 7, filters: [], subs: [[701, 'Diğer']] },
];

const slugify = (s) =>
  s.replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase()
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function upsert(table, rows) {
  const res = await fetch(`${BASE}/rest/v1/${table}?on_conflict=id`, {
    method: 'POST',
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
  console.log(`${table}: ${rows.length} satir yuklendi`);
}

await upsert(
  'cities',
  CITIES.map((name, i) => ({ id: i + 1, name, country_code: 'TR', sort_order: i + 1 })),
);

const categoryRows = [];
for (const top of TOP) {
  categoryRows.push({ id: top.id, parent_id: null, slug: top.slug, name: top.name, sort_order: top.sort_order, filters: top.filters });
  top.subs.forEach(([id, name], i) =>
    categoryRows.push({ id, parent_id: top.id, slug: `${top.slug}-${slugify(name)}`, name, sort_order: i + 1, filters: null }),
  );
}
await upsert('categories', categoryRows);

const districtRows = Object.entries(DISTRICTS).flatMap(([cityId, names]) =>
  names.map((name, i) => ({ id: Number(cityId) * 100 + i + 1, name, city_id: Number(cityId) })),
);
await upsert('districts', districtRows);
