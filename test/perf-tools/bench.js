/* Mesures d'interface (NON exécutées par npm test). Usage :
   NODE_PATH=/usr/local/lib/node_modules_global node test/perf-tools/bench.js [N...] [--cpu=4,6] [--runs=5]
   Sortie : JSON sur stdout. */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium } = require('playwright');
const L = require('../../lib.js'), G = require('./gen.js');
const ROOT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const args = process.argv.slice(2);
const sizes = args.filter(a => /^\d+$/.test(a)).map(Number); if (!sizes.length) sizes.push(1000, 10000, 50000);
const cpus = ((args.find(a => a.startsWith('--cpu=')) || '--cpu=4,6').slice(6)).split(',').map(Number);
const RUNS = +((args.find(a => a.startsWith('--runs=')) || '--runs=5').slice(7));
const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const r1 = x => Math.round(x * 10) / 10;

(async () => {
  const server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const out = [];
  for (const n of sizes) {
    const { cfg, tx } = G.dataset(n);
    const file = path.join(os.tmpdir(), `gns-bench-${n}.json`);
    fs.writeFileSync(file, JSON.stringify(L.makeBackup(cfg, tx)));
    for (const rate of cpus) {
      const res = { n, cpu: rate, fileKB: Math.round(fs.statSync(file).size / 1024) };
      const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa' });
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      await page.goto(base); await page.waitForFunction(() => document.getElementById('local').textContent.length > 0);
      // restauration (essais successifs)
      const rest = [];
      for (let i = 0; i < Math.min(RUNS, 3); i++) {
        await page.evaluate(() => { document.getElementById('bstatus').textContent = ''; });
        const t = Date.now();
        await page.setInputFiles('#rstf', file);
        await page.waitForFunction(() => document.getElementById('bstatus').textContent.length > 0);
        await page.evaluate(() => window.gnsIdle());
        rest.push(Date.now() - t);
      }
      res.restore = med(rest);
      // chargement à froid (données déjà dans IndexedDB)
      const load = [], first = [];
      for (let i = 0; i < RUNS; i++) {
        const t = Date.now();
        await page.goto(base + '?r=' + i);
        await page.waitForFunction(n => st.tx.length === n && document.querySelector('#tiles .tile'), n);
        load.push(Date.now() - t);
        first.push(await page.evaluate(() => performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd));
      }
      res.load = med(load);
      const m = await page.evaluate(async RUNS => {
        const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
        const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const timeIt = async f => { const a = []; for (let i = 0; i < RUNS; i++) { await frame(); const t = performance.now(); await f(); await frame(); a.push(performance.now() - t); } return med(a); };
        const timeSync = f => { const a = []; for (let i = 0; i < RUNS; i++) { const t = performance.now(); f(); a.push(performance.now() - t); } return med(a); };
        const o = {};
        // mois le plus chargé
        const cnt = {}; st.tx.forEach(t => { const m = t.date.slice(0, 7); cnt[m] = (cnt[m] || 0) + 1; });
        const busy = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]; st.month = busy; render(); o.txInMonth = cnt[busy];
        o.render = timeSync(() => render());
        o.renderFrame = await timeIt(() => render());
        o.dashboard = timeSync(() => { renderDashEarly(); renderDash(); });
        o.list = timeSync(() => { const f = document.getElementById('list'); render(); });
        o.monthSwitch = await timeIt(() => { document.getElementById('prev').click(); });
        st.month = busy; render();
        o.listItems = document.querySelectorAll('#list li').length;
        o.domNodes = document.getElementsByTagName('*').length;
        // ajout d'une opération par le formulaire
        o.add = await timeIt(async () => { document.getElementById('amount').value = '12.5'; document.getElementById('f').requestSubmit(); await window.gnsIdle(); });
        // export CSV détaillé (période 12 mois) et copie CSV du mois
        document.querySelector('#perSeg button[data-p="12"]').click();
        o.exportCsv = timeSync(() => document.getElementById('expDetail').click());
        o.csvCopy = await timeIt(() => document.getElementById('csv').click());
        // sauvegarde et chiffrement
        o.backupPlain = await timeIt(() => backupText());
        document.getElementById('pass').value = 'mot de passe de test';
        let enc; const a = []; for (let i = 0; i < 2; i++) { const t = performance.now(); enc = await backupText(); a.push(performance.now() - t); }
        o.encrypt = med(a); o.encKB = Math.round(enc.length / 1024);
        const b = []; for (let i = 0; i < 2; i++) { const t = performance.now(); await readBackup(enc); b.push(performance.now() - t); }
        o.decrypt = med(b);
        document.getElementById('pass').value = '';
        return o;
      }, RUNS);
      Object.assign(res, m);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await page.evaluate(() => { if (window.gc) gc(); });
      const mem = await page.evaluate(() => ({ heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 }));
      res.heapMB = mem.heapMB; res.errors = errors.slice(0, 3);
      out.push(res); console.error(JSON.stringify(res));
      await ctx.close();
    }
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
