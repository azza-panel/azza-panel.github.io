/**
 * AZZA Əməliyyat Paneli — bulud bazası (Google Apps Script), v4: şöbələr + rəhbər + şəkillər + onlayn vəziyyət və söndürmə, v5: rəhbərin bağlı bazası
 *
 * Hər şöbənin ayrıca bazası (Google Drive-da ayrıca JSON faylı) və öz açarı var:
 *   db=asif    — Mühafizə xidməti (Asif)
 *   db=perviz  — Klininq şöbəsi (Pərviz)
 *   db=yaver   — Mühəndis xidməti (Yavər)
 *   db=sehriyar — Təhvil və satış (Şəhriyar)
 *   db=istedad  — Tikinti və təmir (İstedad)
 *   db=sebuhi   — Yarımstansiya (Səbuhi)
 *   db=rehber  — məzuniyyət və bayram günləri uçotu: YALNIZ rəhbər açarı ilə açılır
 * Rəhbər açarı (VIEW_KEY) bütün bazaları oxuya və hamısına YAZA bilər (tam icazə).
 * Rəhbər şöbəni söndürə və ya tək bir cihazı ayıra bilər (action=ctl) — bağlı olana server məlumat vermir.
 * db parametri olmayan köhnə panel faylı avtomatik "asif" bazasına yazır.
 *
 * Kodu dəyişəndən sonra: Deploy → Manage deployments → ✏ → Version: New version → Deploy
 * (link eyni qalır).
 */

const KEYS = {
  asif:   'ASIF_ACARI',
  perviz: 'PERVIZ_ACARI',
  yaver:  'YAVER_ACARI',
  sehriyar: 'SEHRIYAR_ACARI',
  istedad:  'ISTEDAD_ACARI',
  sebuhi:   'SEBUHI_ACARI'
};
const VIEW_KEY = 'REHBER_ACARI';

const PRIV = 'rehber';
function db_(p) { const d = String((p && p.db) || 'asif'); return KEYS[d] || d === PRIV ? d : null; }
// Şöbə açarı yalnız öz bazasını açır; bağlı baza yalnız rəhbər açarı ilə açılır
function auth_(db, k) { k = String(k || ''); return !!k && (k === VIEW_KEY || (!!KEYS[db] && k === KEYS[db])); }
function pk_(db, k) { return db + '_' + k; }

function file_(db) {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty(pk_(db, 'fileId'));
  if (id) { try { return DriveApp.getFileById(id); } catch (e) {} }
  const name = 'AZZA_panel_' + db + '.json';
  const it = DriveApp.getFilesByName(name);
  const f = it.hasNext() ? it.next() : DriveApp.createFile(name, '', 'application/json');
  p.setProperty(pk_(db, 'fileId'), f.getId());
  return f;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function meta_(db) {
  const p = PropertiesService.getScriptProperties();
  return { db: db, rev: p.getProperty(pk_(db, 'rev')) || null, at: Number(p.getProperty(pk_(db, 'at')) || 0), by: p.getProperty(pk_(db, 'by')) || '' };
}

function read_(db) {
  const txt = file_(db).getBlob().getDataAsString('UTF-8');
  return txt ? JSON.parse(txt) : null;
}

function doGet(e) {
  if (e.parameter.action === 'status') return status_(e.parameter.key || '');
  const db = db_(e.parameter);
  if (!db) return out_({ error: 'Baza tapılmadı' });
  const key = e.parameter.key || '';
  if (!auth_(db, key)) return out_({ error: 'Açar səhvdir' });
  if (key !== VIEW_KEY) { const x = gate_(db, e.parameter); if (x) return out_(x); }
  if (e.parameter.action === 'photo') return photoGet_(db, e.parameter.id);
  const m = meta_(db);
  if (e.parameter.meta) return out_(Object.assign({}, m, { write: key === KEYS[db] || key === VIEW_KEY }));
  return out_({ db: db, rev: m.rev, at: m.at, by: m.by, data: m.rev ? read_(db) : null });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return out_({ error: 'Səhv sorğu' }); }
  const db = db_(b);
  if (!db) return out_({ error: 'Baza tapılmadı' });
  if (!auth_(db, b.key)) return out_({ error: 'Açar səhvdir' });
  if (b.action === 'ctl') return ctl_(db, b);
  if (b.key !== VIEW_KEY) { const x = gate_(db, b); if (x) return out_(x); }
  if (b.action === 'photo') return photoSave_(db, b);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = PropertiesService.getScriptProperties();
    const cur = p.getProperty(pk_(db, 'rev')) || null;
    // Başqa kompüter bu arada yazıbsa — onun versiyasını qaytar, panel birləşdirib təkrar göndərəcək
    if (cur && b.baseRev !== cur) return out_({ conflict: true, rev: cur, data: read_(db) });
    const d = b.data;
    if (!d || (db === PRIV ? !Array.isArray(d.emps) : (!d.shifts || !d.water))) return out_({ error: 'Məlumat natamamdır' });
    file_(db).setContent(JSON.stringify(d));
    const o = {}; o[pk_(db, 'rev')] = String(d._rev); o[pk_(db, 'at')] = String(d._at || Date.now()); o[pk_(db, 'by')] = String(d._by || '');
    p.setProperties(o);
    backup_(db, d);
    return out_({ ok: true, rev: d._rev });
  } finally {
    lock.releaseLock();
  }
}

/* --- onlayn vəziyyət, söndürmə və cihaz ayırma --- */
function json_(t, d) { try { return JSON.parse(t) || d; } catch (e) { return d; } }
function did_(v) { return String(v || '').replace(/[^\w-]/g, '').slice(0, 24) || 'kohne'; }
function seen_(db) {
  const k = pk_(db, 'on');
  return json_(CacheService.getScriptCache().get(k), null) || json_(PropertiesService.getScriptProperties().getProperty(k), {});
}
// Hər sorğuda "bu cihaz buradadır" qeydi: tez-tez keşə, 10 dəqiqədən bir yaddaşa yazılır
function touch_(db, q) {
  const now = Date.now(), k = pk_(db, 'on'), m = seen_(db), id = did_(q.did), isNew = !m[id];
  m[id] = { n: String(q.dn || '').slice(0, 40), t: now, v: String(q.v) === '0' ? 0 : 1, m: String(q.m) === '1' ? 1 : 0 };
  const ids = Object.keys(m).filter(x => x !== '_s').sort((a, b) => m[b].t - m[a].t);
  ids.forEach((x, i) => { if (i > 11 || now - m[x].t > 30 * 864e5) delete m[x]; });
  const save = isNew || !m._s || now - m._s > 600000;
  if (save) m._s = now;
  const t = JSON.stringify(m);
  CacheService.getScriptCache().put(k, t, 21600);
  if (save) PropertiesService.getScriptProperties().setProperty(k, t);
}
// Şöbə açarı ilə gələn sorğu: qeyd et, bağlıdırsa məlumat vermə
function gate_(db, q) {
  try { touch_(db, q); } catch (e) {}
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty(pk_(db, 'off'))) return { error: 'Panel rəhbər tərəfindən söndürülüb', off: 'dep' };
  if (json_(p.getProperty(pk_(db, 'cut')), {})[did_(q.did)]) return { error: 'Bu cihaz rəhbər tərəfindən ayrılıb', off: 'dev' };
  return null;
}
function status_(key) {
  if (key !== VIEW_KEY) return out_({ error: 'Açar səhvdir' });
  const P = PropertiesService.getScriptProperties().getProperties(), deps = {};
  Object.keys(KEYS).forEach(db => {
    const s = seen_(db), cut = json_(P[pk_(db, 'cut')], {});
    deps[db] = { rev: P[pk_(db, 'rev')] || null, at: Number(P[pk_(db, 'at')] || 0), by: P[pk_(db, 'by')] || '', write: true,
      off: Number(P[pk_(db, 'off')] || 0),
      dev: Object.keys(s).filter(x => x !== '_s').map(x => Object.assign({ id: x, cut: cut[x] || 0 }, s[x])).sort((a, b) => b.t - a.t) };
  });
  return out_({ ok: true, now: Date.now(), deps: deps });
}
function ctl_(db, b) {
  if (b.key !== VIEW_KEY || !KEYS[db]) return out_({ error: 'Bu əməliyyat yalnız rəhbər üçündür' });
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const p = PropertiesService.getScriptProperties(), id = did_(b.dev), cut = json_(p.getProperty(pk_(db, 'cut')), {});
    if (b.op === 'off') p.setProperty(pk_(db, 'off'), String(Date.now()));
    else if (b.op === 'on') p.deleteProperty(pk_(db, 'off'));
    else if (b.op === 'cut' && id !== 'kohne') { cut[id] = Date.now(); p.setProperty(pk_(db, 'cut'), JSON.stringify(cut)); }
    else if (b.op === 'uncut') { delete cut[id]; p.setProperty(pk_(db, 'cut'), JSON.stringify(cut)); }
    else return out_({ error: 'Naməlum əməliyyat' });
  } finally { lock.releaseLock(); }
  return status_(b.key);
}

function backup_(db, d) {
  const p = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), 'Asia/Baku', 'yyyy-MM-dd');
  if (p.getProperty(pk_(db, 'bk')) === today) return;
  const f = file_(db);
  const parents = f.getParents();
  const folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  folder.createFile('AZZA_panel_' + db + '_ehtiyat_' + today + '.json', JSON.stringify(d), 'application/json');
  p.setProperty(pk_(db, 'bk'), today);
}

/* --- şəkillər: Google Drive → "AZZA_panel_foto/<baza>" qovluğu --- */
function photoFolder_(db) {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty(pk_(db, 'photoFolder'));
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const rootIt = DriveApp.getFoldersByName('AZZA_panel_foto');
  const root = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder('AZZA_panel_foto');
  const subIt = root.getFoldersByName(db);
  const f = subIt.hasNext() ? subIt.next() : root.createFolder(db);
  p.setProperty(pk_(db, 'photoFolder'), f.getId());
  return f;
}
function photoSave_(db, b) {
  if (!b.data || String(b.data).length > 15000000) return out_({ error: 'Şəkil çox böyükdür' });
  const mime = /^image\/(jpeg|png|webp)$/.test(b.mime || '') ? b.mime : 'image/jpeg';
  const name = String(b.name || 'foto.jpg').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  const blob = Utilities.newBlob(Utilities.base64Decode(b.data), mime, name);
  const f = photoFolder_(db).createFile(blob);
  return out_({ ok: true, id: f.getId() });
}
function photoGet_(db, id) {
  let f; try { f = DriveApp.getFileById(String(id || '')); } catch (e) { return out_({ error: 'Şəkil tapılmadı' }); }
  const folderId = photoFolder_(db).getId(), parents = f.getParents();
  let ok = false; while (parents.hasNext()) if (parents.next().getId() === folderId) ok = true;
  if (!ok) return out_({ error: 'Şəkil tapılmadı' });
  const blob = f.getBlob();
  return out_({ mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) });
}
