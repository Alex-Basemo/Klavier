"use strict";

// ---------- Klaviertasten im Video sehen ----------
// Diese Datei läuft doppelt: als Helfer im Hintergrund, der jedes Bild des Videos bekommt
// (auch wenn die App gerade nicht vorne ist), und in der App selbst, die am Ende daraus Töne macht.
//
// Zuerst wird die Tastatur gesucht: Schwarze Tasten stehen immer in Zweier- und Dreiergruppen.
// Dieses Muster kommt sonst kaum vor. Danach reicht je Bild eine Farbprobe pro Taste.

const SCHWARZ = [1, 3, 6, 8, 10];                    // Cis Dis Fis Gis Ais
const SCHWARZ_MITTE = [0.95, 2.05, 3.92, 5, 6.08];   // ihre Mitte, gezählt in weißen Tasten ab C
const WEISS = [0, 2, 4, 5, 7, 9, 11];
const SEH_TASTEN = 88;

const BALKEN_HOECHSTENS = 10 * 60 * 30; // Bilder, danach reicht der Speicher vielleicht nicht

const helligkeit = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
const schwarzLage = (k) => 7 * Math.floor(k / 5) + SCHWARZ_MITTE[((k % 5) + 5) % 5];
const schwarzTon = (k) => 12 * Math.floor(k / 5) + SCHWARZ[((k % 5) + 5) % 5];

// Dunkle Streifen einer Bildzeile: [{ mitte, breite }]
function dunkleStreifen(zeile, breite, grenze) {
  const streifen = [];
  let ab = -1;
  for (let x = 0; x <= breite; x++) {
    const dunkel = x < breite && zeile[x] < grenze;
    if (dunkel && ab < 0) ab = x;
    if (!dunkel && ab >= 0) {
      if (x - ab >= 2) streifen.push({ mitte: (ab + x - 1) / 2, breite: x - ab });
      ab = -1;
    }
  }
  return streifen;
}

// Passt das Muster der schwarzen Tasten? Ergebnis: { x0, w, erste, letzte, treffer } oder null.
// Die Mitte der schwarzen Taste k liegt bei x0 + w * schwarzLage(k)
function musterSuchen(streifen) {
  let bestes = null;
  const n = 6;
  for (let i = 0; i + n <= streifen.length; i++) {
    const teil = streifen.slice(i, i + n);
    const breiten = teil.map((s) => s.breite).sort((a, b) => a - b);
    if (breiten[n - 1] > breiten[0] * 1.8 + 2) continue;
    for (let start = 0; start < 5; start++) {
      const w = (teil[n - 1].mitte - teil[0].mitte) / (schwarzLage(start + n - 1) - schwarzLage(start));
      if (w < 4 || breiten[2] < 0.3 * w || breiten[2] > 0.9 * w) continue;
      const x0 = teil[0].mitte - w * schwarzLage(start);
      if (!teil.every((s, j) => Math.abs(s.mitte - x0 - w * schwarzLage(start + j)) < 0.24 * w)) continue;
      const m = musterAusdehnen(streifen, { x0, w, erste: start, letzte: start + n - 1 });
      if (!bestes || m.treffer > bestes.treffer) bestes = m;
    }
  }
  return bestes && bestes.treffer >= 10 && bestes.treffer >= 0.75 * (bestes.letzte - bestes.erste + 1) ? bestes : null;
}

// Verlängert das Muster nach beiden Seiten. Einzelne Lücken sind erlaubt: Gedrückte Tasten leuchten
function musterAusdehnen(streifen, muster) {
  let { x0, w, erste, letzte } = muster;
  const suchen = (k) => streifen.find((s) => Math.abs(s.mitte - x0 - w * schwarzLage(k)) < 0.28 * w && s.breite > 0.25 * w && s.breite < 1.05 * w);
  const paare = new Map();
  for (let k = erste; k <= letzte; k++) if (suchen(k)) paare.set(k, suchen(k).mitte);
  const anpassen = () => {
    let [n, sx, sy, sxx, sxy] = [0, 0, 0, 0, 0];
    for (const [k, y] of paare) {
      const x = schwarzLage(k);
      n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    w = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    x0 = (sy - w * sx) / n;
  };
  for (const richtung of [1, -1]) {
    let k = richtung > 0 ? letzte : erste;
    let luecke = 0;
    while (luecke < 4 && paare.size < 40) {
      k += richtung;
      const s = suchen(k);
      if (!s) { luecke++; continue; }
      luecke = 0;
      paare.set(k, s.mitte);
      if (richtung > 0) letzte = k; else erste = k;
      anpassen();
    }
  }
  return { x0, w, erste, letzte, treffer: paare.size };
}

// Sucht die Tastatur in einem Bild { data, width, height }. Ergebnis null oder
// { tasten: [{ ton, x, y, schwarz }], links, rechts, oben, unten, w, genau }.
// genau: true, wenn alle 88 Tasten zu sehen sind. Sonst ist nur die Oktave geraten.
function tastaturSuchen({ data, width, height }) {
  const zeile = new Float32Array(width);
  const lesen = (y) => { for (let x = 0; x < width; x++) zeile[x] = helligkeit(data, (y * width + x) * 4); };
  const schritt = Math.max(2, Math.round(height / 150));
  const reihen = [];
  for (let y = height - 1 - schritt; y > height * 0.1; y -= schritt) {
    lesen(y);
    for (const grenze of [80, 120]) {
      const m = musterSuchen(dunkleStreifen(zeile, width, grenze));
      if (m) { reihen.push({ ...m, y, grenze }); break; }
    }
  }
  // Dieselbe Tastatur muss in vielen Zeilen übereinander zu sehen sein
  let beste = null;
  for (const r of reihen) {
    const gleiche = reihen.filter((s) => Math.abs(s.w - r.w) < 0.02 * r.w && lageGleich(s, r));
    const wert = gleiche.length * r.treffer;
    if (!beste || wert > beste.wert) beste = { wert, r, gleiche };
  }
  if (!beste || beste.gleiche.length * schritt < beste.r.w) return null;
  const { r, gleiche } = beste;
  const oben = Math.min(...gleiche.map((s) => s.y));
  const unten = Math.max(...gleiche.map((s) => s.y));
  const laenge = Math.max(unten - oben, 1.5 * r.w);

  // Weiße Tasten werden unterhalb der schwarzen geprüft, wo sie die ganze Breite haben
  const probe = (x, y) => {
    const [px, py] = [Math.round(x), Math.round(y)];
    return px < 1 || py < 1 || px >= width - 1 || py >= height - 1 ? null : helligkeit(data, (py * width + px) * 4);
  };
  // Gefilmte Tastaturen sind oft etwas dunkel: Verglichen wird mit den hellsten Tasten im Bild
  let yWeiss = null;
  let hellwert = 0;
  for (const teil of [0.28, 0.2, 0.12]) {
    const y = Math.min(height - 3, unten + teil * laenge + schritt);
    const werte = [];
    for (let k = r.erste; k <= r.letzte; k++) { // etwas neben der Mitte, dort ist die Ritze zwischen zwei Tasten
      for (const d of [-0.2, 0.2]) {
        const v = probe(r.x0 + r.w * (schwarzLage(k) + d), y);
        if (v !== null) werte.push(v);
      }
    }
    werte.sort((a, b) => a - b);
    hellwert = werte[Math.floor(werte.length * 0.7)] || 0;
    if (hellwert > 75 && werte.filter((v) => v > 0.7 * hellwert).length >= 0.6 * werte.length) { yWeiss = y; break; }
  }
  if (yWeiss === null) return null;
  const ySchwarz = unten - 0.22 * laenge;

  // Die äußersten weißen Tasten neben der ersten und letzten schwarzen
  const ton0 = schwarzTon(r.erste);
  const ton1 = schwarzTon(r.letzte);
  const randton = (von, richtung, hoechstens) => {
    let ton = von;
    for (let i = 0; i < hoechstens; i++) {
      const naechster = ton + richtung;
      if (!WEISS.includes(((naechster % 12) + 12) % 12)) break;
      const v = probe(r.x0 + r.w * weissLage(naechster), yWeiss);
      if (v === null || v < 0.65 * hellwert) break;
      ton = naechster;
    }
    return ton;
  };
  const von = randton(ton0, -1, 1);
  const bis = randton(ton1, 1, 2);
  // Ein ganzes Klavier hat 36 schwarze Tasten und beginnt mit einem Ais. Sonst zählt die Mitte
  const genau = r.letzte - r.erste === 35 && ((r.erste % 5) + 5) % 5 === 4;
  const verschub = genau ? 22 - ton0 : 12 * Math.round((66 - (von + bis) / 2) / 12);
  const tasten = [];
  for (let ton = von; ton <= bis; ton++) {
    const schwarz = SCHWARZ.includes(((ton % 12) + 12) % 12);
    if (ton + verschub < 21 || ton + verschub > 108) continue;
    tasten.push({ ton: ton + verschub, x: r.x0 + r.w * (schwarz ? schwarzLage(schwarzNummer(ton)) : weissLage(ton)), y: schwarz ? ySchwarz : yWeiss, schwarz });
  }
  return { tasten, genau, hellwert, w: r.w, links: r.x0 + r.w * (weissLage(von) - 0.5), rechts: r.x0 + r.w * (weissLage(bis) + 0.5), oben, unten: yWeiss + 0.2 * laenge };
}

const weissLage = (ton) => 7 * Math.floor(ton / 12) + WEISS.indexOf(((ton % 12) + 12) % 12) + 0.5;
const schwarzNummer = (ton) => 5 * Math.floor(ton / 12) + SCHWARZ.indexOf(((ton % 12) + 12) % 12);
// Zwei Muster liegen gleich, auch wenn sie um ganze Oktaven anders gezählt sind
function lageGleich(a, b) {
  const versatz = (a.x0 - b.x0) / (7 * a.w);
  return Math.abs(versatz - Math.round(versatz)) * 7 < 0.3 && a.erste - 5 * Math.round(-versatz) === b.erste;
}

// Farbe jeder Taste, gemittelt über ein kleines Feld. ziel: 88 mal R, G, B
function farbenLesen({ data, width, height }, tasten, dx, dy, ziel, ab) {
  for (const t of tasten) {
    const [mx, my] = [Math.round(t.x - dx), Math.round(t.y - dy)];
    let [r, g, b, n] = [0, 0, 0, 0];
    for (let y = my - 1; y <= my + 1; y++) {
      for (let x = mx - 1; x <= mx + 1; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const i = (y * width + x) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
    }
    if (!n) continue;
    const z = ab + (t.ton - 21) * 3;
    ziel[z] = r / n; ziel[z + 1] = g / n; ziel[z + 2] = b / n;
  }
}

// Ist die Tastatur noch zu sehen? Die meisten Tasten sind immer ungedrückt
function tastaturDa(farben, ab, { tasten, hellwert }) {
  let [dunkel, schwarze, hell, weisse] = [0, 0, 0, 0];
  for (const t of tasten) {
    const v = helligkeit(farben, ab + (t.ton - 21) * 3);
    if (t.schwarz) { schwarze++; if (v < 0.6 * hellwert) dunkel++; } else { weisse++; if (v > 0.65 * hellwert) hell++; }
  }
  return dunkel >= 0.7 * schwarze && hell >= 0.6 * weisse; // Hände verdecken einige
}

// ---------- Mitschreiben ----------
// Sammelt je Bild eine Zeile mit den Farben aller Tasten
class Tastenschreiber {
  constructor() {
    this.zahl = 0;
    this.zeiten = new Float64Array(4096);
    this.da = new Uint8Array(4096);
    this.farben = new Uint8Array(4096 * SEH_TASTEN * 3);
    this.tastatur = null;
    this.gesucht = -1;
    this.verloren = 0;
    this.genau = false;
    this.gesehen = 0;
    this.flaechen = [];
    this.balkenbilder = 0;
  }

  // holen(x, y, b, h) liefert einen Ausschnitt des Bildes, holen() das ganze
  bild(zeit, holen) {
    if (this.zahl === this.zeiten.length) this.wachsen();
    const nr = this.zahl;
    const ab = nr * SEH_TASTEN * 3;
    let da = false;
    if (this.tastatur) {
      const { tasten } = this.tastatur;
      for (const schwarz of [true, false]) {
        const teil = tasten.filter((t) => t.schwarz === schwarz);
        const [x, y] = [Math.max(0, Math.floor(this.tastatur.links) - 2), Math.max(0, Math.round(teil[0].y) - 2)];
        farbenLesen(holen(x, y, Math.ceil(this.tastatur.rechts) + 4 - x, 5), teil, x, y, this.farben, ab);
      }
      da = tastaturDa(this.farben, ab, this.tastatur);
      if (da) this.verloren = 0;
      else if (!this.verloren) this.verloren = zeit;
    }
    // Neu suchen, solange nichts zu sehen ist: Das Video kann einen Vorspann haben oder verschoben worden sein
    if (!da && zeit - this.gesucht > 0.25 && (!this.tastatur || zeit - this.verloren > 0.4)) {
      this.gesucht = zeit;
      const gefunden = tastaturSuchen(holen());
      if (gefunden && !(this.tastatur && this.genau && !gefunden.genau && gefunden.tasten.length < this.tastatur.tasten.length)) {
        this.tastatur = gefunden;
        this.genau = gefunden.genau;
        this.verloren = 0;
        this.flaecheAnlegen();
      }
    }
    this.zeiten[nr] = zeit;
    this.da[nr] = da ? 1 : 0;
    this.gesehen += da ? 1 : 0;
    this.zahl++;
    return da;
  }

  // Die Fläche über der Tastatur, in der Balken fallen könnten, siehe balken.js. Wurde das Video
  // verschoben oder vergrößert, beginnt eine neue
  flaecheAnlegen() {
    const { links, rechts, oben, w, tasten } = this.tastatur;
    const nah = (a, b) => Math.abs(a - b) < 0.25 * w;
    const alte = this.flaechen.findIndex((f) => nah(f.links, links) && nah(f.links + f.breite, rechts) && Math.abs(f.oben - oben) < 0.5 * w);
    if (alte >= 0) { // nur kurz verdeckt: dort geht es weiter
      this.flaechen.push(...this.flaechen.splice(alte, 1));
      return;
    }
    const hoehe = oben - 0.7 * w; // direkt an den Tasten leuchtet oft etwas
    if (hoehe < 4 * w) return;
    const felder = Math.round(((rechts - links) / w) * BALKEN_FELDER);
    this.flaechen.push({
      links, w, oben, breite: rechts - links, hoehe, reihen: BALKEN_REIHEN, felder, bilder: [], zeiten: [],
      weg: 0.5 + (0.7 * w) / (hoehe / BALKEN_REIHEN),
      tasten: tasten.map((t) => ({ ton: t.ton, schwarz: t.schwarz, x: ((t.x - links) / w) * BALKEN_FELDER })),
    });
  }

  // verkleinert(f) liefert die Fläche f als Bild mit f.felder mal f.reihen Punkten
  balkenMerken(zeit, verkleinert) {
    const f = this.flaechen[this.flaechen.length - 1];
    if (!f || this.balkenbilder >= BALKEN_HOECHSTENS || zeit - f.zeiten[f.zeiten.length - 1] < 0.022) return;
    const { data } = verkleinert(f);
    const bild = new Uint8Array(f.felder * f.reihen * 3);
    for (let i = 0, o = 0; i < data.length; i += 4) { bild[o++] = data[i]; bild[o++] = data[i + 1]; bild[o++] = data[i + 2]; }
    f.bilder.push(bild);
    f.zeiten.push(zeit);
    this.balkenbilder++;
  }

  wachsen() {
    for (const feld of ["zeiten", "da", "farben"]) {
      const neu = new this[feld].constructor(this[feld].length * 2);
      neu.set(this[feld]);
      this[feld] = neu;
    }
  }

  ergebnis() {
    const n = this.zahl;
    return {
      balken: this.flaechen.map((f) => balkenLesen(f, f.tasten, BALKEN_FELDER)).filter(Boolean),
      zahl: n, gesehen: this.gesehen, genau: this.genau, tasten: this.tastatur?.tasten || [],
      zeiten: this.zeiten.slice(0, n), da: this.da.slice(0, n), farben: this.farben.slice(0, n * SEH_TASTEN * 3),
    };
  }
}

// ---------- Aus Farben werden gedrückte Tasten ----------
const farbabstand = (a, i, b, j) => {
  const [r, g, bl] = [a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]];
  const hell = (r + g + bl) / 3; // reine Schatten zählen weniger als eine andere Farbe
  return Math.sqrt((r - hell) ** 2 + (g - hell) ** 2 + (bl - hell) ** 2 + 0.35 * hell * hell);
};

// Ergebnis: [{ midi, von, bis, farbe: [r, g, b] }]
function geseheneToene({ zahl, zeiten, da, farben, tasten }) {
  const zeilen = [];
  for (let i = 0; i < zahl; i++) if (da[i]) zeilen.push(i);
  if (zeilen.length < 10) return [];
  // Ruhefarbe jeder Taste: die häufigste. Klingt eine Taste fast immer, hilft der Vergleich mit den anderen
  const haeufigste = (werte) => {
    const zaehler = new Map();
    for (const [r, g, b] of werte) {
      const s = `${r >> 4},${g >> 4},${b >> 4}`;
      const e = zaehler.get(s) || [0, 0, 0, 0];
      e[0]++; e[1] += r; e[2] += g; e[3] += b;
      zaehler.set(s, e);
    }
    const e = [...zaehler.values()].reduce((a, b) => (b[0] > a[0] ? b : a));
    return [e[1] / e[0], e[2] / e[0], e[3] / e[0]];
  };
  const probe = zeilen.filter((_, i) => i % Math.ceil(zeilen.length / 400) === 0);
  const ruhe = new Map();
  for (const t of tasten) {
    const o = (t.ton - 21) * 3;
    ruhe.set(t.ton, haeufigste(probe.map((z) => { const i = z * SEH_TASTEN * 3 + o; return [farben[i], farben[i + 1], farben[i + 2]]; })));
  }
  const mitte = (liste) => [0, 1, 2].map((c) => liste.map((f) => f[c]).sort((a, b) => a - b)[liste.length >> 1]);
  for (const schwarz of [true, false]) {
    const gruppe = tasten.filter((t) => t.schwarz === schwarz);
    const ueblich = mitte(gruppe.map((t) => ruhe.get(t.ton)));
    for (const t of gruppe) if (farbabstand(ruhe.get(t.ton), 0, ueblich, 0) > 35) ruhe.set(t.ton, ueblich);
  }

  // Wie stark leuchten gedrückte Tasten in diesem Video? Danach richtet sich die Grenze
  const abstaende = [];
  for (const z of probe) for (const t of tasten) abstaende.push(farbabstand(farben, z * SEH_TASTEN * 3 + (t.ton - 21) * 3, ruhe.get(t.ton), 0));
  const deutlich = abstaende.filter((a) => a > 22).sort((a, b) => a - b);
  if (deutlich.length < 5) return [];
  const grenze = Math.max(20, 0.45 * deutlich[deutlich.length >> 1]);

  const toene = [];
  for (const t of tasten) {
    const o = (t.ton - 21) * 3;
    let ab = null;
    let offen = false; // schon gedrückt, als die Tastatur ins Bild kam
    let davor = null;
    const ende = (z) => {
      if (ab === null) return;
      const [von, bis] = [zeiten[ab], zeiten[z]];
      if (bis - von >= 0.045) {
        const m = zeilen.filter((x) => x >= ab && x < z).slice(0, 12); // die Farbe kurz nach dem Drücken
        toene.push({ midi: t.ton, von, bis, offen, farbe: [0, 1, 2].map((c) => m.reduce((s, x) => s + farben[x * SEH_TASTEN * 3 + o + c], 0) / m.length), schwarz: t.schwarz });
      }
      ab = null;
    };
    let hoechster = 0;
    for (const z of zeilen) {
      if (davor !== null && zeiten[z] - zeiten[davor] > 0.5) ende(davor); // dazwischen war die Tastatur weg
      const a = farbabstand(farben, z * SEH_TASTEN * 3 + o, ruhe.get(t.ton), 0);
      if (ab === null) {
        if (a > grenze) { ab = z; hoechster = a; offen = davor === null ? z > 0 : zeiten[z] - zeiten[davor] > 0.2; }
      } else {
        hoechster = Math.max(hoechster, a);
        if (a < Math.max(0.7 * grenze, 0.4 * hoechster)) ende(z);
      }
      davor = z;
    }
    ende(zeilen[zeilen.length - 1]);
  }
  return toene.sort((a, b) => a.von - b.von || a.midi - b.midi);
}

// ---------- Der Helfer im Hintergrund ----------
if (typeof document === "undefined") {
  importScripts("balken.js");
  let klein = null; // zum Verkleinern der Fläche über der Tastatur
  const schreiber = new Tastenschreiber();
  let leinwand = null;
  let laeuft = true;
  let ersteZeit = null;

  const lesen = async (strom) => {
    const leser = strom.getReader();
    let gemeldet = 0;
    while (laeuft) {
      const { value: bild, done } = await leser.read();
      if (done) break;
      // Zeit des Bildes im Video, verankert an der Uhr des Rechners
      const uhr = (performance.timeOrigin + performance.now()) / 1000;
      ersteZeit ??= uhr - bild.timestamp / 1e6;
      const zeit = ersteZeit + bild.timestamp / 1e6;
      const [bb, bh] = [bild.displayWidth, bild.displayHeight];
      const mass = Math.min(1, 1280 / bb);
      const [breite, hoehe] = [Math.round(bb * mass), Math.round(bh * mass)];
      if (!leinwand || leinwand.canvas.width !== breite || leinwand.canvas.height !== hoehe) {
        leinwand = new OffscreenCanvas(breite, hoehe).getContext("2d", { willReadFrequently: true });
        schreiber.tastatur = null; // andere Größe: neu suchen
      }
      leinwand.drawImage(bild, 0, 0, breite, hoehe);
      bild.close();
      const da = schreiber.bild(zeit, (x = 0, y = 0, b = breite, h = hoehe) => leinwand.getImageData(x, y, b, h));
      schreiber.balkenMerken(zeit, (f) => {
        if (klein?.canvas.width !== f.felder) {
          klein = new OffscreenCanvas(f.felder, f.reihen).getContext("2d", { willReadFrequently: true });
          klein.imageSmoothingQuality = "high";
        }
        klein.drawImage(leinwand.canvas, f.links, 0, f.breite, f.hoehe, 0, 0, f.felder, f.reihen);
        return klein.getImageData(0, 0, f.felder, f.reihen);
      });
      if (uhr - gemeldet > 0.3) {
        gemeldet = uhr;
        const t = schreiber.tastatur;
        postMessage({ art: "stand", da, bilder: schreiber.zahl, feld: da && t ? [t.links / breite, t.oben / hoehe, t.rechts / breite, t.unten / hoehe] : null });
      }
    }
  };

  onmessage = ({ data }) => {
    if (data.art === "los") {
      lesen(data.bilder).catch((e) => postMessage({ art: "fehler", text: String(e) }));
    } else if (data.art === "fertig") {
      laeuft = false;
      const e = schreiber.ergebnis();
      postMessage({ art: "ergebnis", ergebnis: e }, [e.zeiten.buffer, e.da.buffer, e.farben.buffer]);
    }
  };
}
