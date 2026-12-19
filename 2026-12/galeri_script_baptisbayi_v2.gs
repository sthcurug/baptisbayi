/**
 * Galeri Foto Google Drive — Apps Script backend v13 template (dengan kunci akses, foto + video)
 * (c) Nick Aden
 *
 * Fungsi: menjadi perantara antara halaman galeri dan Google Drive, sehingga
 * halaman HTML tidak perlu API key. Script hanya melayani folder di ALLOWED_FOLDERS
 * (beserta semua sub-foldernya); permintaan untuk folder lain ditolak.
 * v9: setiap permintaan wajib membawa ACCESS_KEY yang benar. Kunci ini hanya ada di dalam
 * data terenkripsi di halaman galeri, sehingga hanya orang yang tahu password yang bisa memakainya.
 * v10: aksi "hero" — foto acak dari folder & album di dalamnya, untuk slideshow latar judul.
 * v11: daftar album ikut berisi video (MP4 dsb.) beserta durasi & resolusinya.
 * v12: album yang hanya berisi video memakai thumbnail video pertama sebagai sampul.
 *
 * Setup lengkap: PANDUAN_SETUP_v13.md
 *  1. Isi ALLOWED_FOLDERS dengan ID folder utama galeri.
 *  2. Services (+) → tambahkan "Drive API", versi v3.
 *  3. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 *  4. Salin URL yang berakhiran /exec ke SCRIPT_URL di file HTML.
 */

// ID folder utama yang boleh ditampilkan (boleh lebih dari satu). Sub-folder otomatis ikut diizinkan.
const ALLOWED_FOLDERS = [
  "1Q-y26-F3HHmnwpnxr-BUezy8TFHwt6Em",
];

// Kunci akses rahasia. HARUS sama dengan yang tersimpan (terenkripsi) di halaman galeri.
// Jangan dibagikan & jangan di-upload ke GitHub. Harus sama dengan yang dipakai saat membuat LOCKED.
const ACCESS_KEY = "UHoJEQNMXngLUWe_xfypofPr4g6IQeSoQk7n36cV_2g";

// Lama daftar foto disimpan di cache (detik). Foto baru muncul paling lambat setelah waktu ini.
const CACHE_SECONDS = 600;

const FILE_FIELDS =
  "nextPageToken,files(id,name,mimeType,size,createdTime,thumbnailLink,videoMediaMetadata(width,height,durationMillis)," +
  "imageMediaMetadata(time,width,height,rotation,cameraMake,cameraModel,aperture,exposureTime,isoSpeed,focalLength))";

function doGet(e) {
  const p = (e && e.parameter) || {};
  let out;
  try {
    if (!kunciCocok(p.key)) throw new Error("ACCESS_DENIED");
    const id = bersihkanId(p.folder);
    if (!id) throw new Error("Missing or invalid folder ID.");
    if (!diizinkan(id)) throw new Error("This folder is not allowed by the gallery script.");
    const action = p.action || "list";
    if (action === "list") out = pakaiCache("L:" + id, () => daftarFolder(id));
    else if (action === "cover") out = pakaiCache("C:" + id, () => sampulFolder(id));
    else if (action === "hero") out = fotoHero(id);
    else throw new Error("Unknown action.");
  } catch (err) {
    out = { error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- Data ----------
function daftarFolder(id) {
  const name = DriveApp.getFolderById(id).getName();
  const files = listSemua(
    `'${id}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')`, FILE_FIELDS);
  const folders = listSemua(
    `'${id}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
    "nextPageToken,files(id,name)");
  return { name: name, files: files, folders: folders };
}

// Sampai 40 foto acak (utamakan horizontal) dari folder ini dan album-album di dalamnya.
// Memakai daftar yang sama dengan aksi "list", jadi sekaligus memanaskan cache album.
function fotoHero(id) {
  const induk = pakaiCache("L:" + id, () => daftarFolder(id));
  const foto = arr => arr.filter(f => /^image\//.test(f.mimeType || "image/"));
  let pool = foto(induk.files);
  if (pool.length < 40) {
    induk.folders.slice(0, 20).forEach(s => {
      try { pool = pool.concat(foto(pakaiCache("L:" + s.id, () => daftarFolder(s.id)).files)); } catch (e) {}
    });
  }
  const lebar = pool.filter(f => {
    const m = f.imageMediaMetadata || {};
    let w = m.width, h = m.height;
    if (m.rotation % 2 === 1) { const t = w; w = h; h = t; }
    return w && h && w / h >= 1.2;
  });
  const src = lebar.length >= 12 ? lebar : pool;
  for (let i = src.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = src[i]; src[i] = src[j]; src[j] = t;
  }
  return { files: src.slice(0, 40) };
}

function sampulFolder(id) {
  // utamakan foto; bila album hanya berisi video, pakai video pertama yang sudah punya thumbnail
  const cari = jenis => Drive.Files.list({
    q: `'${id}' in parents and trashed = false and mimeType contains '${jenis}/'`,
    fields: "files(id,mimeType,thumbnailLink)", pageSize: jenis === "image" ? 1 : 10, orderBy: "name_natural",
    supportsAllDrives: true, includeItemsFromAllDrives: true
  }).files || [];
  const foto = cari("image");
  if (foto.length) return { file: foto[0] };
  const video = cari("video");
  return { file: video.find(f => f.thumbnailLink) || video[0] || null };
}

function listSemua(q, fields) {
  const out = [];
  let token;
  do {
    const opt = { q: q, fields: fields, pageSize: 1000, orderBy: "name_natural",
                  supportsAllDrives: true, includeItemsFromAllDrives: true };
    if (token) opt.pageToken = token;
    const r = Drive.Files.list(opt);
    (r.files || []).forEach(f => out.push(f));
    token = r.nextPageToken;
  } while (token);
  return out;
}

// ---------- Keamanan ----------
// perbandingan waktu-konstan supaya kunci tidak bisa ditebak dari lama respons
function kunciCocok(k) {
  k = String(k || "");
  if (!ACCESS_KEY || k.length !== ACCESS_KEY.length) return false;
  let beda = 0;
  for (let i = 0; i < k.length; i++) beda |= k.charCodeAt(i) ^ ACCESS_KEY.charCodeAt(i);
  return beda === 0;
}

// hanya folder yang diizinkan & sub-foldernya
function bersihkanId(s) {
  s = String(s || "").trim();
  return /^[A-Za-z0-9_-]{10,100}$/.test(s) ? s : "";
}

function diizinkan(id) {
  if (ALLOWED_FOLDERS.indexOf(id) >= 0) return true;
  const cache = CacheService.getScriptCache();
  const k = "A:" + id, c = cache.get(k);
  if (c !== null) return c === "1";
  let ok = false, level = [id];
  const dilihat = {};
  for (let depth = 0; depth < 12 && level.length && !ok; depth++) {
    const next = [];
    level.forEach(fid => {
      if (ok || dilihat[fid]) return;
      dilihat[fid] = true;
      let it;
      try { it = DriveApp.getFolderById(fid).getParents(); } catch (e) { return; }
      while (it.hasNext()) {
        const pid = it.next().getId();
        if (ALLOWED_FOLDERS.indexOf(pid) >= 0) { ok = true; break; }
        next.push(pid);
      }
    });
    level = next;
  }
  cache.put(k, ok ? "1" : "0", 21600);
  return ok;
}

// ---------- Cache (dipecah karena batas 100 KB per item) ----------
function pakaiCache(key, fn) {
  const cache = CacheService.getScriptCache();
  const head = cache.get(key);
  if (head) {
    const n = +head, keys = [];
    for (let i = 0; i < n; i++) keys.push(key + ":" + i);
    const parts = cache.getAll(keys);
    if (keys.every(k => parts[k] != null)) {
      try { return JSON.parse(keys.map(k => parts[k]).join("")); } catch (e) {}
    }
  }
  const val = fn();
  const s = JSON.stringify(val), SIZE = 30000, obj = {};
  const n = Math.max(1, Math.ceil(s.length / SIZE));
  for (let i = 0; i < n; i++) obj[key + ":" + i] = s.substr(i * SIZE, SIZE);
  obj[key] = String(n);
  try { cache.putAll(obj, CACHE_SECONDS); } catch (e) {}
  return val;
}

// Jalankan sekali dari editor (pilih "tesFolder" → Run) untuk memberi izin & mengecek hasil.
function tesFolder() {
  const id = ALLOWED_FOLDERS[0];
  const r = daftarFolder(id);
  Logger.log("Folder: %s — %s photos, %s sub-folders", r.name, r.files.length, r.folders.length);
}
