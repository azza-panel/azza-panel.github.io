/**
 * AZZA Əməliyyat Paneli — bulud bazası (Google Apps Script)
 *
 * QURAŞDIRMA:
 * 1. script.google.com → "Yeni layihə" (New project). Layihənin adı: AZZA Panel Bulud
 * 2. Bu faylın bütün mətnini Code.gs-ə yapışdırın (oradakı köhnə mətni silin) → Saxla (Ctrl+S)
 * 3. Sağ yuxarıda "Deploy" → "New deployment" → növ: "Web app"
 *      Execute as:      Me (sizin hesab)
 *      Who has access:  Anyone
 *    → "Deploy" → Google icazə istəyəcək → hesabı seçin → "Advanced" → "Go to AZZA Panel Bulud" → "Allow"
 * 4. Çıxan "Web app URL" linkini kopyalayın (https://script.google.com/macros/s/..../exec)
 * 5. Paneldə: Ayarlar → Bulud → URL və aşağıdakı AÇAR-ı yazın.
 *
 * Məlumat sizin Google Drive-da "AZZA_panel_ortaq.json" faylında saxlanılır.
 * Hər gün avtomatik ehtiyat nüsxə də yaradılır: AZZA_panel_ehtiyat_YYYY-MM-DD.json
 * AÇAR-ı yalnız paneli dolduran şəxslərə verin. Dəyişmək istəsəniz, burada və bütün kompüterlərdə dəyişin.
 */

const KEY = 'BURAYA_AÇARI_YAZIN';
const FILE_NAME = 'AZZA_panel_ortaq.json';

function file_() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('fileId');
  if (id) { try { return DriveApp.getFileById(id); } catch (e) {} }
  const it = DriveApp.getFilesByName(FILE_NAME);
  const f = it.hasNext() ? it.next() : DriveApp.createFile(FILE_NAME, '', 'application/json');
  p.setProperty('fileId', f.getId());
  return f;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function meta_() {
  const p = PropertiesService.getScriptProperties();
  return { rev: p.getProperty('rev') || null, at: Number(p.getProperty('at') || 0), by: p.getProperty('by') || '' };
}

function read_() {
  const txt = file_().getBlob().getDataAsString('UTF-8');
  return txt ? JSON.parse(txt) : null;
}

function doGet(e) {
  if ((e.parameter.key || '') !== KEY) return out_({ error: 'Açar səhvdir' });
  const m = meta_();
  if (e.parameter.meta) return out_(m);
  return out_({ rev: m.rev, at: m.at, by: m.by, data: read_() });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return out_({ error: 'Səhv sorğu' }); }
  if (b.key !== KEY) return out_({ error: 'Açar səhvdir' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = PropertiesService.getScriptProperties();
    const cur = p.getProperty('rev') || null;
    // Başqa kompüter bu arada yazıbsa — onun versiyasını qaytar, panel birləşdirib təkrar göndərəcək
    if (cur && b.baseRev !== cur) return out_({ conflict: true, rev: cur, data: read_() });
    const d = b.data;
    if (!d || !d.shifts || !d.water) return out_({ error: 'Məlumat natamamdır' });
    file_().setContent(JSON.stringify(d));
    p.setProperties({ rev: String(d._rev), at: String(d._at || Date.now()), by: String(d._by || '') });
    backup_(d);
    return out_({ ok: true, rev: d._rev });
  } finally {
    lock.releaseLock();
  }
}

function backup_(d) {
  const p = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), 'Asia/Baku', 'yyyy-MM-dd');
  if (p.getProperty('bk') === today) return;
  const f = file_();
  const parents = f.getParents();
  const folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  folder.createFile('AZZA_panel_ehtiyat_' + today + '.json', JSON.stringify(d), 'application/json');
  p.setProperty('bk', today);
}
