"use strict";

// ---------- Das eigene Piano kennenlernen ----------
// Jeder Ton besteht aus Teiltönen, und wie stark die sind, ist bei jedem Piano anders. Kennt die
// App das Muster jeder Taste, kann sie ausrechnen, was ein tiefer Ton allein ergeben würde. Ist
// es an der Stelle des höheren Tons deutlich lauter, wurde der wirklich mitgespielt.
const TEILTOENE = 8;
const PASST_BIS = 5; // größere Abweichung: anderes Piano

// Stärke der ersten Teiltöne eines Tons, 0 wo nichts zu messen ist
function teiltoeneMessen(klang, staerke, ton) {
  return Array.from({ length: TEILTOENE }, (_, i) => {
    const hertz = teilton(ton, i + 1);
    if (hertz > 4300) return 0;
    if (ton < RAND_HOCH) return staerkeBei(klang, staerke, hertz);
    // Hohe Tasten sind oft etwas höher gestimmt, darum etwas breiter suchen
    return Math.max(...staerke.slice(Math.round((hertz * klang.stimmfaktor() * 0.985) / klang.schritt), Math.round((hertz * klang.stimmfaktor() * zuHochBis(ton)) / klang.schritt)));
  });
}

function staerkeBei(klang, staerke, hertz) {
  const i = Math.round((hertz * klang.stimmfaktor()) / klang.schritt);
  return Math.max(staerke[i - 1], staerke[i], staerke[i + 1]);
}

const dezibel = (verhaeltnis) => 20 * Math.log10(Math.max(verhaeltnis, 1e-4));

const nahBei = (klang, a, b) => Math.abs(a - b) < 2.5 * klang.schritt;

// Klingt ton wirklich mit, oder erklären die anderen Töne schon alles? Liefert einen Wert in
// Dezibel: um 0 klingt er eher nicht, ab etwa 2 eher schon. null: nicht zu entscheiden
function mitklangMessen(klang, staerke, piano, ton, andere) {
  const muster = andere.map((t) => piano.toene[t]);
  if (!piano.toene[ton] || !andere.length || muster.some((m) => !m)) return null;
  let staerkste = 0;
  for (let i = 0; i < klang.anzahl; i++) staerkste = Math.max(staerkste, staerke[i]);

  // Wie viel trägt jeder andere Ton zu einer Stelle bei, wenn er mit Stärke 1 klingt?
  const beitrag = (hertz) => andere.map((t, i) => {
    let summe = 0;
    for (let k = 1; k <= TEILTOENE; k++) if (nahBei(klang, teilton(t, k), hertz)) summe += muster[i][k - 1] ** 2;
    return summe;
  });
  // Wie laut die anderen klingen, verraten die Stellen, an denen ton selbst nicht vorkommt
  const stellen = andere.flatMap((t) => Array.from({ length: TEILTOENE }, (_, i) => teilton(t, i + 1)))
    .filter((h) => h > 90 && h < 4300 && ![1, 2, 3, 4, 5, 6, 7, 8].some((k) => nahBei(klang, teilton(ton, k), h)))
    .map((hertz) => ({ hertz, gemessen: staerkeBei(klang, staerke, hertz) ** 2, teile: beitrag(hertz) }));

  // Nahe Stellen zählen am meisten, denn laut gespielt klingen vor allem hohe Teiltöne stärker
  const erwartetBei = (ziel, teileZiel) => {
    const naehe = stellen.map((s) => Math.exp(-Math.abs(Math.log2(s.hertz / ziel)) / 0.6));
    const laut = andere.map(() => Math.max(...stellen.map((s) => s.gemessen)));
    for (let runde = 0; runde < 40; runde++) {
      const summen = stellen.map((s) => s.teile.reduce((x, teil, i) => x + teil * laut[i], 1e-14));
      laut.forEach((_, i) => {
        let oben = 0;
        let unten = 1e-14;
        stellen.forEach((s, j) => {
          const gewicht = (naehe[j] * s.teile[i]) / summen[j];
          oben += gewicht * (s.gemessen / summen[j]);
          unten += gewicht;
        });
        laut[i] *= Math.sqrt(oben / unten);
      });
    }
    return Math.sqrt(teileZiel.reduce((x, teil, j) => x + teil * laut[j], 0));
  };

  const werte = [];
  [1, 2, 3, 4].forEach((k) => {
    const hertz = teilton(ton, k);
    if (hertz < 90 || hertz > 4300) return;
    const teile = beitrag(hertz);
    const allein = teile.every((t) => t === 0); // hier klingt sonst nichts
    if (!allein && !stellen.length) return;
    const erwartet = Math.hypot(allein ? 0 : erwartetBei(hertz, teile), 0.04 * staerkste);
    werte.push({ k, mehr: dezibel(staerkeBei(klang, staerke, hertz) / erwartet), gewicht: piano.toene[ton][k - 1] });
  });
  const wichtig = werte.filter((w) => w.k <= 3 && w.gewicht > 0.15);
  if (!wichtig.length) return null;
  const gewichte = werte.reduce((x, w) => x + w.gewicht, 0);
  const mittel = werte.reduce((x, w) => x + Math.max(-3, Math.min(12, w.mehr)) * w.gewicht, 0) / gewichte;
  return (mittel + Math.max(...wichtig.map((w) => w.mehr))) / 2;
}

// Wie gut passt ein eben gespielter Schritt zu diesem Piano? Abweichung, klein heißt gut
function abweichung(klang, staerke, piano, toene, klingend) {
  const abstaende = [];
  for (const ton of toene) {
    const muster = piano.toene[ton];
    if (!muster) continue;
    const andere = [...toene, ...klingend].filter((t) => t !== ton);
    const paare = [];
    for (let k = 1; k <= TEILTOENE; k++) {
      const hertz = teilton(ton, k);
      if (hertz < 90 || hertz > 4300 || muster[k - 1] < 0.03) continue;
      const geteilt = andere.some((t) => {
        for (let j = 1; j <= 12; j++) if (nahBei(klang, teilton(t, j), hertz)) return true;
        return false;
      });
      if (!geteilt) paare.push(dezibel(staerkeBei(klang, staerke, hertz)) - dezibel(muster[k - 1]));
    }
    if (paare.length < 3) continue;
    const mitte = paare.reduce((x, y) => x + y, 0) / paare.length;
    abstaende.push(paare.reduce((x, y) => x + Math.min(15, Math.abs(y - mitte)), 0) / paare.length);
  }
  if (!abstaende.length) return null;
  const klangfarbe = abstaende.reduce((x, y) => x + y, 0) / abstaende.length;
  return klangfarbe + Math.min(4, Math.abs(klang.stimmung - piano.stimmung) / 6);
}

// Findet beim Spielen heraus, welches registrierte Piano gerade klingt. Passt keins, bleibt
// aktiv leer, und die App hört wie ohne Registrierung.
class PianoWahl {
  constructor(pianos) {
    this.stand = pianos.map((piano) => ({ piano, mittel: 0, anzahl: 0 }));
    this.aktiv = null;
  }

  vergleichen(klang, staerke, toene, klingend) {
    for (const s of this.stand) {
      const wert = abweichung(klang, staerke, s.piano, toene, klingend);
      if (wert === null) continue;
      s.anzahl++;
      s.mittel += (wert - s.mittel) / Math.min(s.anzahl, 12);
    }
    const bereit = this.stand.filter((s) => s.anzahl >= 4);
    const bester = bereit.sort((a, b) => a.mittel - b.mittel)[0];
    this.aktiv = bester && bester.mittel < PASST_BIS ? bester.piano : null;
  }
}

// Ganz tiefe und ganz hohe Tasten erkennt die gewöhnliche Tonerkennung nicht sicher. Beim
// Registrieren ist aber bekannt, welche Taste kommt, da genügt ein Vergleich mit den Nachbarn.
const RAND_TIEF = 35;
const RAND_HOCH = 85;
// So viel höher als üblich darf eine hohe Taste gestimmt sein, die zwei letzten noch etwas mehr
const zuHochBis = (ton) => (ton >= 107 ? 1.056 : 1.028);

// Tief: Der Grundton ist im Mikrofon kaum da, die Obertöne liegen aber in festen Abständen.
// Wie viel lauter ist es an diesen Stellen als genau dazwischen? 1 wäre vollkommen
function kammWert(klang, staerke, ton) {
  const grund = 440 * 2 ** ((ton - 69) / 12);
  let bester = 0;
  // Dicke Saiten verschieben die Obertöne, und kaum ein Piano ist unten genau gestimmt
  for (const steif of [0, 0.0001, 0.0002, 0.0004]) for (const cent of [-36, -18, 0, 18, 36]) {
    const ort = (k) => k * grund * 2 ** (cent / 1200) * Math.sqrt(1 + steif * k * k);
    let summe = 0;
    let anzahl = 0;
    let deutlich = 0;
    for (let k = 1; k <= 24 && ort(k) < 900; k++) {
      if (ort(k) < 90) continue;
      const auf = staerkeBei(klang, staerke, ort(k));
      const neben = Math.max(...[-0.5, 0.5].map((d) => staerke[Math.round((ort(k + d) * klang.stimmfaktor()) / klang.schritt)]));
      summe += (auf - neben) / (auf + neben + 1e-9);
      if (auf > neben * 1.5) deutlich++;
      anzahl++;
    }
    if (deutlich >= anzahl * 0.6) bester = Math.max(bester, summe / anzahl);
  }
  return bester;
}

function tiefeTasteKlingt(klang, staerke, ton) {
  const wert = kammWert(klang, staerke, ton);
  return wert > 0.35 && [-12, -2, -1, 1, 2, 12].every((d) => ton + d < 21 || kammWert(klang, staerke, ton + d) < wert);
}

// Hoch: Der Grundton ist der lauteste Teil. Er muss genau hier liegen und eben erst begonnen haben
function hoheTasteKlingt(klang, staerke, vorher, ton) {
  const mitte = (teilton(ton, 1) * klang.stimmfaktor()) / klang.schritt;
  const spitze = (von, bis) => {
    let ort = Math.round(von);
    for (let i = ort; i <= bis; i++) if (staerke[i] > staerke[ort]) ort = i;
    return ort;
  };
  const ort = spitze(mitte * 0.9, mitte * 1.1);
  if (ort < mitte * 0.985 || ort > mitte * zuHochBis(ton)) return false;
  const umgebung = staerke.slice(Math.round(mitte * 0.8), Math.round(mitte * 1.2)).sort();
  const davor = Math.max(...vorher.slice(ort - 1, ort + 2));
  const oktaveTiefer = staerke[spitze(ort * 0.49, ort * 0.51)];
  return staerke[ort] > 8 * umgebung[umgebung.length >> 1] && staerke[ort] > 2.5 * davor && staerke[ort] > oktaveTiefer;
}

// Hört beim Registrieren zu. gesucht() liefert die Taste, die gerade dran ist, oder null.
// Ergebnis: { art: "gelernt", ton, muster, stimmung }, { art: "anders", ton } oder { art: "kurz" }
class PianoLernen {
  constructor(rate, gesucht) {
    this.gesucht = gesucht;
    this.klang = new Mehrklang(rate);
    this.erkennung = new Anschlagerkennung(rate, (ton) => ton === gesucht());
    this.messungen = null;
    this.zuletzt = null;
    this.verlauf = []; // Klang und Lautstärke der letzten Messungen
    this.treffer = 0;
  }

  // Für die Tasten ganz außen. Liefert den Ton, sobald er sicher klingt, sonst null
  randtaste(staerke, ton) {
    this.verlauf.push({ staerke, laut: this.laut });
    if (this.verlauf.length > 12) this.verlauf.shift();
    const vorher = this.verlauf[0];
    const klingt = ton <= RAND_TIEF
      ? this.laut > 0.002 && this.laut > 1.4 * Math.min(...this.verlauf.map((v) => v.laut)) && tiefeTasteKlingt(this.klang, staerke, ton)
      : hoheTasteKlingt(this.klang, staerke, vorher.staerke, ton);
    this.treffer = klingt ? this.treffer + 1 : 0;
    if (this.treffer < 4) return null;
    return this.gelernt(ton, this.verlauf.slice(-4).map((v) => v.staerke));
  }

  gelernt(ton, bilder) {
    const summen = new Array(TEILTOENE).fill(0);
    for (const b of bilder) teiltoeneMessen(this.klang, b, ton).forEach((wert, i) => { summen[i] += wert ** 2; });
    this.messungen = null;
    this.treffer = 0;
    this.verlauf = [];
    this.zuletzt = ton;
    const hoechste = Math.sqrt(Math.max(...summen));
    const muster = summen.map((s) => Math.round((Math.sqrt(s) / hoechste) * 1000) / 1000);
    return { art: "gelernt", ton, muster, stimmung: this.klang.stimmung };
  }

  verarbeiten(daten, zeit) {
    const ziel = this.gesucht();
    const ton = this.erkennung.verarbeiten(daten.subarray(daten.length - FENSTER), zeit);
    this.laut = this.erkennung.laut;
    if (ziel === null) { this.messungen = null; return null; }
    if (ziel <= RAND_TIEF || ziel >= RAND_HOCH) {
      const rand = this.randtaste(frequenzenMessen(daten), ziel);
      if (rand) return rand;
      return ton === null || ton === ziel || ton === this.zuletzt ? null : { art: "anders", ton };
    }
    if (!this.messungen) {
      // Beim Loslassen klingt manchmal die vorige Taste noch einmal an
      if (ton === null || (ton === this.zuletzt && ton !== ziel)) return null;
      if (ton !== ziel) return { art: "anders", ton };
      this.messungen = [];
      this.anfang = this.laut;
      return null;
    }
    // Einige Augenblicke lang mitschreiben, solange der Ton klingt
    if (this.laut < this.anfang * 0.25) {
      this.messungen = null;
      this.erkennung.letzter = null;
      return { art: "kurz" };
    }
    const staerke = frequenzenMessen(daten);
    this.klang.stimmungLernen(this.klang.spitzen(staerke));
    this.messungen.push(staerke);
    if (this.messungen.length < 7) return null;
    return this.gelernt(ziel, this.messungen.slice(1));
  }
}

// ---------- Ablauf beim Registrieren ----------
const MINDESTENS_GELERNT = 25; // sonst lohnt sich das Speichern nicht
// Übliche Größen, jeweils mit der tiefsten und der höchsten Taste
const GROESSEN = [
  { tasten: 88, erste: 21, letzte: 108 },
  { tasten: 76, erste: 28, letzte: 103 },
  { tasten: 61, erste: 36, letzte: 96 },
  { tasten: 49, erste: 36, letzte: 84 },
];
let pianos = []; // [{ datum, tasten: 88, stimmung, toene: { 48: [Teiltöne] } }]
let lernTaste = null; // Tonnummer, die gerade dran ist; null: noch nicht begonnen oder fertig
let lernListe = []; // Tasten, die in diesem Durchgang drankommen
let lernGroesse = GROESSEN[0];
let gelernt = {};
let lernStimmung = null;

const tastenName = (midi) => OKTAVE[midi % 12].name;

function registrierungStarten() {
  lernTaste = null;
  gelernt = {};
  lernStimmung = null;
  ausschnittZeigen();
  klaviaturZeichnen();
  lernKnoepfeZeigen();
  $("stand-text").textContent = "Neues Piano";
  melden("Stell das Gerät dorthin, wo es beim Spielen steht. Spiel dann eine Taste nach der anderen, normal laut, und halte sie, bis die nächste dran ist. Wie viele Tasten hat dein Piano?");
  antwortenBauen(GROESSEN.map((g) => ({ name: `${g.tasten} Tasten` })));
  $("antworten").classList.remove("beantwortet");
  $("antworten").hidden = false;
  return true;
}

function lernenBeginnen(knopf) {
  lernGroesse = GROESSEN.find((g) => knopf.dataset.name === `${g.tasten} Tasten`);
  // Vom mittleren C erst nach rechts, dann nach links: In der Mitte lernt die App, wie das
  // Piano gestimmt ist, das hilft ihr bei den schwierigen Tasten ganz außen
  const { erste, letzte } = lernGroesse;
  const alle = notenAb(erste, letzte - erste + 1).map((n) => n.midi);
  lernListe = [...alle.filter((t) => t >= MITTLERES_C), ...alle.filter((t) => t < MITTLERES_C).reverse()];
  lernTaste = lernListe[0];
  $("antworten").hidden = true;
  lernTasteZeigen();
}

function lernKnoepfeZeigen() {
  $("von-vorne").disabled = lernTaste === null;
  $("ueberspringen").disabled = lernTaste === null;
}

// Die ganze Klaviatur, damit man die Taste am Piano findet
function klaviaturZeichnen() {
  let weisse = "";
  let schwarze = "";
  let nr = 0;
  let mitte = 0;
  for (const { midi, schwarz } of notenAb(21, 88)) {
    const farbe = midi === lernTaste ? "#17a35c" : gelernt[midi] ? (schwarz ? "#3f7d5f" : "#cfeadb") : schwarz ? "#14171a" : "#fff";
    if (midi === MITTLERES_C) mitte = nr * 10 + 5;
    if (schwarz) schwarze += `<rect x="${nr * 10 - 3}" y="30" width="6" height="34" fill="${farbe}"/>`;
    else {
      weisse += `<rect x="${nr * 10}" y="30" width="10" height="56" fill="${farbe}" stroke="#7d8993" stroke-width=".8"/>`;
      nr++;
    }
  }
  $("system").setAttribute("viewBox", "0 0 520 120");
  $("system").setAttribute("aria-label", lernTaste === null ? "Klaviatur" : `Klaviatur, markiert ist ${tastenName(lernTaste)}`);
  $("system").innerHTML = `${weisse}${schwarze}<path d="M${mitte} 90l-5 8h10z" fill="${DUNKEL}"/>
    <text x="${mitte}" y="116" text-anchor="middle" font-size="19" fill="${DUNKEL}">mittleres C</text>`;
}

function lernTasteZeigen(davor = "") {
  $("stand-text").textContent = `Taste ${lernListe.indexOf(lernTaste) + 1} von ${lernListe.length}`;
  lernKnoepfeZeigen();
  klaviaturZeichnen();
  ausschnittZeigen([lernTaste]);
  const nr = lernListe.indexOf(lernTaste);
  let text = `${davor}Jetzt ${tastenName(lernTaste)}.`;
  if (lernTaste === MITTLERES_C) text = "Spiel das mittlere C, also die grüne Taste. Danach geht es nach rechts weiter.";
  else if (nr === 0) text = `Spiel die grüne Taste, ein ${tastenName(lernTaste)}.`;
  else if (lernTaste < MITTLERES_C && lernListe[nr - 1] > MITTLERES_C) text = `${davor}Jetzt geht es links vom mittleren C weiter, mit ${tastenName(lernTaste)}.`;
  melden(text);
}

function naechsteLerntaste(davor) {
  if (lernTaste === null) return;
  const naechste = lernListe[lernListe.indexOf(lernTaste) + 1];
  if (naechste) {
    lernTaste = naechste;
    lernTasteZeigen(davor);
    return;
  }
  lernTaste = null;
  lernKnoepfeZeigen();
  klaviaturZeichnen();
  ausschnittZeigen();
  const anzahl = Object.keys(gelernt).length;
  $("stand-text").textContent = `${anzahl} von ${lernGroesse.tasten} gelernt`;
  if (anzahl < MINDESTENS_GELERNT) {
    melden("Das waren zu wenige Tasten. Versuch es bitte noch einmal.", "falsch");
    return;
  }
  pianos.push({
    datum: new Date().toLocaleDateString("de-DE"),
    tasten: lernGroesse.tasten,
    stimmung: Math.round(lernStimmung ?? 0),
    toene: gelernt,
  });
  speichern("pianos", pianos);
  melden("Fertig! Ab jetzt erkennt die App dieses Piano beim Spielen von selbst.", "richtig");
}

function lerntonGehoert({ art: was, ton, muster, stimmung }) {
  if (lernTaste === null) return;
  if (was === "gelernt") {
    gelernt[ton] = muster;
    if (ton >= 48 && ton <= 76) lernStimmung = stimmung; // nur in der Mitte genau zu messen
    naechsteLerntaste("Gut. ");
  } else if (was === "kurz") {
    melden(`Halt ${tastenName(lernTaste)} bitte etwas länger.`);
  } else if (ton % 12 === lernTaste % 12) {
    melden(`Das war ein ${tastenName(ton)}, aber zu ${ton > lernTaste ? "hoch" : "tief"}. Schau auf die grüne Taste.`);
  } else {
    melden(`Das klang nach ${tastenName(ton)}. Spiel bitte ${tastenName(lernTaste)}.`);
  }
}

const pianoFunktion = () => ({
  id: "piano-lernen",
  art: "einstellungen",
  bereich: "klavier",
  titel: "Mein Piano registrieren",
  text: "Die App lernt den Klang deines Pianos kennen",
  bild: `<rect width="84" height="84" fill="#14171a"/><path d="M0 16h84" stroke="#b98518" stroke-width="4"/>
    <g fill="#fbfcfc"><path d="M3 18h18v62H3zM23 18h18v62H23zM43 18h18v62H43zM63 18h18v62H63z"/></g>
    <path d="M23 18h18v62H23z" fill="#2fa36c"/><g fill="#14171a"><path d="M16 18h12v36H16zM36 18h12v36H36zM56 18h12v36H56z"/></g>`,
  starten: registrierungStarten,
  alle: () => [],
  taste: () => {},
  antwort: lernenBeginnen,
  weiter: () => naechsteLerntaste(""),
  verlassen: () => lernTaste === null || !Object.keys(gelernt).length
    || confirm("Wirklich abbrechen? Die bisher gelernten Tasten gehen verloren."),
  hoerer: {
    fenster: KLANGFENSTER,
    bauen: (rate) => new PianoLernen(rate, () => lernTaste),
    ergebnis: lerntonGehoert,
  },
});

// Liste der registrierten Pianos auf der Startseite
function pianoListe() {
  if (!pianos.length) return "";
  return `<div class="pianos"><h2>Registriert</h2>
    <p>Beim Spielen erkennt die App selbst, welches Piano klingt.</p>
    <ul>${pianos.map((p, i) => `<li><span><strong>Piano ${i + 1}</strong><small>vom ${p.datum}, ${Object.keys(p.toene).length} Tasten</small></span>
      <button type="button" data-piano="${i}" aria-label="Piano ${i + 1} löschen">Löschen</button></li>`).join("")}</ul></div>`;
}

function pianoLoeschen(nr) {
  if (!confirm(`Piano ${nr + 1} vom ${pianos[nr].datum} wirklich löschen?`)) return;
  pianos.splice(nr, 1);
  speichern("pianos", pianos);
  bereichZeigen();
}
