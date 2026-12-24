'use strict';
/* 背景執行緒：建模（含環境光遮蔽烘焙），完成後把頂點資料轉移回主執行緒 */
self.window = self;
self.FL = {};
self.onmessage = (e) => {
  const d = e.data;
  if (d.urls) {
    try { if (d.urls.length) importScripts(...d.urls); self.postMessage({ ready: !!FL.forge, fail: FL.forge ? undefined : 'no forge' }); } catch (err) { self.postMessage({ fail: String(err) }); }
    return;
  }
  try {
    if (d.base) FL.forge.variant(d.name, d.base, d.arg);
    const m = FL.forge.build(d.name, d.lod, d.q);
    self.postMessage({ id: d.id, m }, m ? [m.vb, m.ib.buffer] : []);
  } catch (err) { self.postMessage({ id: d.id, err: String(err && err.stack || err) }); }
};
