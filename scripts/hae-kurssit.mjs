// Hakee ETF-kurssit (Xetra, EUR) ja tallentaa ne tiedostoon prices.json.
// Uuden rahaston saa mukaan lisäämällä rivin alle: 'TUNNUS': 'TUNNUS.DE'
const RAHASTOT = {
  IUSQ: 'IUSQ.DE',
  SPYI: 'SPYI.DE',
};

import { readFile, writeFile } from 'node:fs/promises';

const FILE = new URL('../prices.json', import.meta.url);
let data = { prices: {} };
try { data = JSON.parse(await readFile(FILE, 'utf8')); data.prices ||= {}; } catch {}

// Omat tallennetut kurssit päivittäin. Niitä käytetään päivämuutokseen,
// jos edellisen pörssipäivän kurssi puuttuu Yahoon tiedoista.
// Alkuarvot ovat aiemmin tallennetut kurssit joulukuulta 2026.
data.historia ||= {
  IUSQ: { '2026-12-18': 108.48, '2026-12-21': 108.82 },
  SPYI: { '2026-12-18': 11.644, '2026-12-21': 11.674 },
};
function muista(tunnus, kurssi) {
  if (!kurssi?.date || !(kurssi.price > 0)) return;
  const h = { ...data.historia[tunnus], [kurssi.date]: kurssi.price };
  data.historia[tunnus] = Object.fromEntries(Object.entries(h).sort().slice(-10));
}

async function hae(symbol, tunnus) {
  let viimeisinVirhe;
  for (const host of ['query1', 'query2']) {
    try {
      const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (saastot-kurssihaku)' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const result = (await r.json())?.chart?.result?.[0];
      const meta = result?.meta;
      const price = Number(meta?.regularMarketPrice);
      if (!meta || !isFinite(price) || price <= 0) throw new Error('kurssi puuttuu vastauksesta');
      if (meta.currency && meta.currency !== 'EUR') throw new Error(`väärä valuutta ${meta.currency}`);
      const date = new Date((meta.regularMarketTime || Date.now() / 1000) * 1000).toISOString().slice(0, 10);
      // Edellinen päätöskurssi: viimeisin päivä ennen tämän kurssin päivää.
      let prevPrice, prevDate;
      const ts = result?.timestamp || [], closes = result?.indicators?.quote?.[0]?.close || [];
      for (let i = 0; i < ts.length; i++) {
        const d = new Date(ts[i] * 1000).toISOString().slice(0, 10), c = Number(closes[i]);
        if (d < date && closes[i] != null && isFinite(c) && c > 0) { prevPrice = c; prevDate = d; }
      }
      // Jos omissa tallennuksissa on tuoreempi edellinen kurssi kuin Yahoolla, käytetään sitä.
      for (const [d, c] of Object.entries(data.historia[tunnus] || {})) {
        if (d < date && (!prevDate || d > prevDate)) { prevPrice = c; prevDate = d; }
      }
      const pyor = x => Math.round(x * 10000) / 10000;
      const tulos = { price: pyor(price), date, source: 'Xetra (Yahoo Finance)' };
      // Päivämuutos tallennetaan vain, jos se on uskottava (alle 15 %).
      if (prevPrice && Math.abs(price / prevPrice - 1) < 0.15) { tulos.prevPrice = pyor(prevPrice); tulos.prevDate = prevDate; }
      return tulos;
    } catch (e) { viimeisinVirhe = e; }
  }
  throw viimeisinVirhe;
}

let onnistui = 0;
for (const [tunnus, symbol] of Object.entries(RAHASTOT)) {
  try {
    const vanha = data.prices[tunnus];
    muista(tunnus, vanha);
    const uusi = await hae(symbol, tunnus);
    // Hylätään yli 25 %:n hyppy edelliseen (todennäköisesti virheellinen tieto tai osakesplit).
    if (vanha && Math.abs(uusi.price / vanha.price - 1) > 0.25) {
      console.log(`${tunnus}: hylätty epäilyttävä kurssi ${uusi.price} (edellinen ${vanha.price})`);
      continue;
    }
    data.prices[tunnus] = uusi;
    muista(tunnus, uusi);
    onnistui++;
    console.log(`${tunnus}: ${uusi.price} € (${uusi.date})`);
  } catch (e) {
    console.log(`${tunnus}: haku epäonnistui – ${e.message}`);
  }
}

if (onnistui) {
  data.updated = new Date().toISOString();
  await writeFile(FILE, JSON.stringify(data, null, 2) + '\n');
}
if (!onnistui && Object.keys(RAHASTOT).length) process.exitCode = 1;
