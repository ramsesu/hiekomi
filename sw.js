// 夜の冷え込みアラート — Service Worker
// 設定の保存と、対応端末でのバックグラウンド確認（Periodic Background Sync）を担当します。
const STORE = 'night-alert-store';
const HOURS = [22, 23, 0, 1, 2, 3, 4, 5];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function put(key, val) {
  const c = await caches.open(STORE);
  await c.put('/__' + key, new Response(JSON.stringify(val)));
}
async function get(key, def) {
  try {
    const c = await caches.open(STORE);
    const r = await c.match('/__' + key);
    return r ? await r.json() : def;
  } catch (e) { return def; }
}

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'cfg') e.waitUntil(put('cfg', e.data.cfg));
});

async function getNight(lat, lon) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m&current=temperature_2m&timezone=auto&past_days=1&forecast_days=3`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('fetch failed');
  const d = await r.json();
  const [date, hm] = d.current.time.split('T');
  const base = new Date(date + 'T00:00:00Z');
  if (+hm.slice(0, 2) < 5) base.setUTCDate(base.getUTCDate() - 1);
  const d0 = base.toISOString().slice(0, 10);
  base.setUTCDate(base.getUTCDate() + 1);
  const d1 = base.toISOString().slice(0, 10);
  const idx = new Map(d.hourly.time.map((t, i) => [t, i]));
  const vals = HOURS.map(h => {
    const t = (h >= 22 ? d0 : d1) + 'T' + String(h).padStart(2, '0') + ':00';
    return idx.has(t) ? d.hourly.temperature_2m[idx.get(t)] : null;
  }).filter(v => v != null);
  return { min: Math.min(...vals), night: d0 };
}

async function backgroundCheck() {
  const cfg = await get('cfg', null);
  if (!cfg || cfg.lat == null) return;
  const res = await getNight(cfg.lat, cfg.lon);
  if (res.min > cfg.th) return;
  const key = res.night + '|' + cfg.lat + ',' + cfg.lon;
  if ((await get('notified', '')) === key) return;
  await self.registration.showNotification('今夜は冷え込みます', {
    body: `${cfg.name || '設定地点'}：22時〜5時の最低気温 ${res.min.toFixed(1)}℃（${cfg.th}℃以下）`,
    icon: 'icon.svg',
    tag: 'night-cold'
  });
  await put('notified', key);
}

self.addEventListener('periodicsync', e => {
  if (e.tag === 'night-check') e.waitUntil(backgroundCheck().catch(() => {}));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) return all[0].focus();
    return self.clients.openWindow('./');
  })());
});
