"use strict";

// ---------- Lieder aus MusicXML-Dateien lesen ----------
// Ergebnis ist ein Lied { titel, von, tempo, takte, klaenge, pedal }.
// takte:   { beginn, dauer, v, zaehler, nenner }, v = Kreuze (+) oder Bs (-) am Zeilenanfang
// klaenge: { hand, stimme, geteilt, takt, beginn, dauer, wert, punkte, tupel, schluessel, toene }
//          beginn und dauer in Vierteln, wert = Notenform (4 Ganze, 1 Viertel, .5 Achtel ...)
// toene:   { midi, stufe, gebunden, unsicher, finger }, gebunden = klingt nur weiter, wird nicht neu
//          gespielt; unsicher = aus einem Video, die App ist sich nicht sicher; finger = 1 bis 5,
//          nur wenn die Datei einen Fingersatz enthält

// Fehler, deren Text der Nutzer zu sehen bekommt
class LiedFehler extends Error {}

// Rundet auf ein Raster, in das auch Triolen und Quintolen passen. So sind Zeiten vergleichbar.
const runden = (x) => Math.round(x * 10080) / 10080;
const FAST = 1e-4;

async function liedAusDatei(datei) {
  if (datei.size > 20e6) throw new LiedFehler("Die Datei ist zu groß.");
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b ? await ausZip(bytes) : textLesen(bytes);
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.querySelector("parsererror") || !/^score-/.test(xml.documentElement.nodeName)) {
    throw new LiedFehler("Das ist keine MusicXML-Datei.");
  }
  if (xml.documentElement.nodeName !== "score-partwise") {
    throw new LiedFehler("Diese seltene Art von MusicXML kann ich nicht lesen. Speichere das Stück in MuseScore neu ab.");
  }
  return liedAusXml(xml, datei.name.replace(/\.[^.]*$/, ""));
}

function textLesen(bytes) {
  let art = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) art = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) art = "utf-16be";
  else art = new TextDecoder("latin1").decode(bytes.slice(0, 200)).match(/encoding=["']([\w-]+)["']/)?.[1] || art;
  try {
    return new TextDecoder(art).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// .mxl ist ein ZIP-Archiv. Das Verzeichnis steht am Ende.
async function ausZip(bytes) {
  const kaputt = () => new LiedFehler("Die Datei ist beschädigt oder keine MusicXML-Datei.");
  const sicht = new DataView(bytes.buffer);
  let ende = bytes.length - 22;
  while (ende >= 0 && sicht.getUint32(ende, true) !== 0x06054b50) ende--;
  if (ende < 0) throw kaputt();
  const eintraege = new Map();
  let ort = sicht.getUint32(ende + 16, true);
  for (let i = sicht.getUint16(ende + 10, true); i > 0; i--) {
    if (ort + 46 > bytes.length || sicht.getUint32(ort, true) !== 0x02014b50) throw kaputt();
    const [name, extra, notiz] = [28, 30, 32].map((o) => sicht.getUint16(ort + o, true));
    eintraege.set(new TextDecoder().decode(bytes.subarray(ort + 46, ort + 46 + name)), {
      art: sicht.getUint16(ort + 10, true), laenge: sicht.getUint32(ort + 20, true), ort: sicht.getUint32(ort + 42, true),
    });
    ort += 46 + name + extra + notiz;
  }
  const lesen = async (name) => {
    const e = eintraege.get(name);
    if (!e || e.ort + 30 > bytes.length) throw kaputt();
    const beginn = e.ort + 30 + sicht.getUint16(e.ort + 26, true) + sicht.getUint16(e.ort + 28, true);
    const inhalt = bytes.subarray(beginn, beginn + e.laenge);
    if (e.art === 0) return textLesen(inhalt);
    let strom;
    try {
      strom = new DecompressionStream("deflate-raw");
    } catch {
      throw new LiedFehler("Dieses Gerät kann .mxl nicht öffnen. Speichere das Stück als .musicxml.");
    }
    try {
      return textLesen(new Uint8Array(await new Response(new Blob([inhalt]).stream().pipeThrough(strom)).arrayBuffer()));
    } catch {
      throw kaputt();
    }
  };
  let name = null;
  if (eintraege.has("META-INF/container.xml")) {
    name = (await lesen("META-INF/container.xml")).match(/full-path=["']([^"']+)["']/)?.[1];
  }
  if (!eintraege.has(name)) name = [...eintraege.keys()].find((n) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith("META-INF"));
  if (!name) throw new LiedFehler("In der Datei sind keine Noten.");
  return lesen(name);
}

const kind = (e, name) => [...e.children].find((k) => k.nodeName === name);
const kinder = (e, name) => [...e.children].filter((k) => k.nodeName === name);
const wertVon = (e, name) => (e && kind(e, name)?.textContent.trim()) || "";

function liedAusXml(xml, dateiname) {
  const wurzel = xml.documentElement;
  const sauber = (text) => text.replace(/\s+/g, " ").trim().slice(0, 80);
  const ohneTitel = /^(untitled|unbenannt|ohne titel|title|titel)/i;
  const titel = [wertVon(kind(wurzel, "work"), "work-title"), wertVon(wurzel, "movement-title")]
    .map(sauber).find((t) => t && !ohneTitel.test(t)) || sauber(dateiname) || "Ohne Titel";
  const schoepfer = kind(wurzel, "identification") ? kinder(kind(wurzel, "identification"), "creator") : [];
  const von = sauber(["composer", "artist", "performer"].map((art) => schoepfer.find((c) => c.getAttribute("type") === art)).find(Boolean)?.textContent || "");

  const { spuren, takte: rohe, tempo } = taktLesen(stimmenWaehlen(xml, wurzel));
  if (!spuren) throw new LiedFehler("In der Datei sind keine Noten für Klavier.");

  // Wiederholungen ausschreiben: Beim Spielen geht es immer nur vorwärts
  const lied = { titel, von: /^(composer|komponist)/i.test(von) ? "" : von, tempo, takte: [], klaenge: [], pedal: [] };
  let beginn = 0;
  let pedalAb = null;
  for (const nr of reihenfolge(rohe)) {
    const t = rohe[nr];
    const takt = lied.takte.length;
    lied.takte.push({ beginn, dauer: t.dauer, v: t.v, zaehler: t.zaehler, nenner: t.nenner });
    for (const k of t.klaenge) {
      lied.klaenge.push({ ...k, takt, beginn: runden(beginn + k.beginn), toene: k.toene.map((ton) => ({ ...ton })) });
    }
    for (const { zeit, an } of t.pedal) {
      if (pedalAb !== null) lied.pedal.push({ von: pedalAb, bis: runden(beginn + zeit) });
      pedalAb = an ? runden(beginn + zeit) : null;
    }
    beginn = runden(beginn + t.dauer);
  }
  if (!lied.klaenge.length) throw new LiedFehler("In der Datei sind keine Noten für Klavier.");
  if (pedalAb !== null) lied.pedal.push({ von: pedalAb, bis: beginn });
  lied.klaenge.sort((a, b) => a.beginn - b.beginn || (a.hand < b.hand ? 1 : -1) || a.stimme - b.stimme);
  bindungenPruefen(lied.klaenge);
  return lied;
}

// Sucht die Klavierstimme: am liebsten eine mit zwei Notenzeilen, sonst zwei einzelne
// Stimmen (rechts und links) oder nur eine Melodie. Ergebnis: [{ teil, hand }]
function stimmenWaehlen(xml, wurzel) {
  const namen = new Map([...xml.querySelectorAll("part-list > score-part")].map((p) => [
    p.getAttribute("id"), [...p.querySelectorAll("part-name, instrument-name, instrument-sound")].map((n) => n.textContent).join(" "),
  ]));
  const teile = kinder(wurzel, "part").map((teil) => ({
    teil,
    klavier: /piano|klavier|pno|keyboard|flügel/i.test(namen.get(teil.getAttribute("id")) || ""),
    zeilen: Math.max(1, ...[...teil.querySelectorAll("attributes > staves")].map((s) => Number(s.textContent) || 1)),
    noten: teil.querySelectorAll("note > pitch").length,
  })).filter((t) => t.noten);
  if (!teile.length) return [];
  const meiste = (liste) => [...liste].sort((a, b) => b.klavier - a.klavier || b.noten - a.noten)[0];
  const doppelt = teile.filter((t) => t.zeilen >= 2);
  if (doppelt.length) return [{ teil: meiste(doppelt).teil, hand: null }];
  const klavier = teile.filter((t) => t.klavier);
  const paar = klavier.length === 2 ? klavier : teile;
  if (paar.length === 2) return [{ teil: paar[0].teil, hand: "rechts" }, { teil: paar[1].teil, hand: "links" }];
  if (teile.length > 2 && klavier.length !== 1) {
    throw new LiedFehler("Das Stück ist für mehrere Instrumente, eine Klavierstimme habe ich nicht gefunden.");
  }
  const { teil } = meiste(teile);
  const schluessel = [...teil.querySelectorAll("clef > sign")].map((s) => s.textContent.trim());
  return [{ teil, hand: schluessel.length && schluessel.every((s) => s === "F") ? "links" : "rechts" }];
}

const NOTENFORMEN = {
  breve: 8, whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25, "32nd": 0.125, "64th": 0.0625, "128th": 0.03125,
};

// Mit welchem Finger? 0, wenn nichts dasteht. Mehrere Angaben an einer Note gehören zu einer
// Verzierung, und die entfallen hier. "13" heißt: Daumen und Mittelfinger
function fingerLesen(note) {
  const angaben = [...note.querySelectorAll("notations > technical > fingering")].map((f) => f.textContent.trim());
  return angaben.length === 1 && /^[1-5]{1,2}$/.test(angaben[0]) ? Number(angaben[0]) : 0;
}

// Liest die Takte so, wie sie auf dem Papier stehen, Zeiten ab Taktanfang
function taktLesen(teile) {
  const takte = [];
  let tempo = 0;
  let spuren = 0;
  for (const { teil, hand: festeHand } of teile) {
    let teilung = 1;
    let v = 0;
    let zeit = { zaehler: 4, nenner: 4 };
    const schluessel = { rechts: "G", links: "F" };
    const handVon = (zeile) => festeHand || (Number(zeile || 1) === 1 ? "rechts" : "links");
    let klammer = null; // Nummern der laufenden Klammer (1. oder 2. Schluss)

    kinder(teil, "measure").forEach((m, nr) => {
      const t = (takte[nr] ||= { klaenge: [], pedal: [], laenge: 0 });
      const eigene = [];
      let ort = 0;
      let letzterBeginn = 0;
      let geaendert = [];
      const ton = (e) => {
        if (e.hasAttribute("tempo")) tempo ||= Number(e.getAttribute("tempo")) || 0;
        for (const name of ["dacapo", "dalsegno", "fine", "coda", "tocoda", "segno"]) if (e.hasAttribute(name)) t[name] = true;
      };

      for (const e of m.children) {
        if (e.nodeName === "attributes") {
          teilung = Number(wertVon(e, "divisions")) || teilung;
          const tonart = kind(e, "key");
          if (tonart) v = Math.max(-7, Math.min(7, Number(wertVon(tonart, "fifths")) || 0));
          const taktart = kind(e, "time");
          if (taktart && wertVon(taktart, "beats")) {
            const zaehler = wertVon(taktart, "beats").split("+").reduce((s, x) => s + (Number(x) || 0), 0);
            zeit = { zaehler: zaehler || 4, nenner: Number(wertVon(taktart, "beat-type")) || 4 };
          }
          for (const c of kinder(e, "clef")) {
            const art = wertVon(c, "sign");
            if (art !== "G" && art !== "F") continue;
            schluessel[handVon(c.getAttribute("number"))] = art;
            geaendert.push({ hand: handVon(c.getAttribute("number")), art, ort });
          }
        } else if (e.nodeName === "backup") {
          ort = Math.max(0, ort - (Number(wertVon(e, "duration")) || 0) / teilung);
        } else if (e.nodeName === "forward") {
          ort += (Number(wertVon(e, "duration")) || 0) / teilung;
        } else if (e.nodeName === "sound") {
          ton(e);
        } else if (e.nodeName === "direction") {
          if (kind(e, "sound")) ton(kind(e, "sound"));
          for (const p of e.querySelectorAll("direction-type > pedal")) {
            const art = p.getAttribute("type");
            if (["start", "stop", "change"].includes(art)) t.pedal.push({ zeit: runden(ort), an: art !== "stop" });
          }
          if (e.querySelector("direction-type > segno")) t.segno = true;
          if (e.querySelector("direction-type > coda") && !e.querySelector("sound[tocoda]")) t.coda = true;
        } else if (e.nodeName === "barline") {
          const wdh = kind(e, "repeat");
          if (wdh?.getAttribute("direction") === "forward") { t.vor = true; klammer = null; } // manchen Dateien fehlt das Ende der Klammer
          if (wdh?.getAttribute("direction") === "backward") { t.rueck = true; t.mal = Number(wdh.getAttribute("times")) || 2; }
          const schluss = kind(e, "ending");
          if (schluss?.getAttribute("type") === "start") klammer = (schluss.getAttribute("number") || "1").split(/\D+/).filter(Boolean).map(Number);
          if (klammer?.length) t.klammer = klammer;
          if (schluss && schluss.getAttribute("type") !== "start") { t.klammerEnde = true; klammer = null; }
        } else if (e.nodeName === "note") {
          // Verzierungen (Vorschlagsnoten) und Stichnoten haben keine eigene Zeit und entfallen
          if (kind(e, "grace") || kind(e, "cue")) continue;
          const dauer = (Number(wertVon(e, "duration")) || 0) / teilung;
          const beginn = kind(e, "chord") ? letzterBeginn : ort;
          if (!kind(e, "chord")) { letzterBeginn = ort; ort += dauer; }
          const hoehe = kind(e, "pitch");
          if (!hoehe || dauer <= 0 || e.getAttribute("print-object") === "no") continue;
          const stamm = "CDEFGAB".indexOf(wertVon(hoehe, "step"));
          const oktave = Number(wertVon(hoehe, "octave")) - 4;
          const midi = MITTLERES_C + oktave * 12 + HALBTOENE[stamm] + Math.round(Number(wertVon(hoehe, "alter")) || 0);
          if (!(midi >= 21 && midi <= 108)) continue;
          const hand = handVon(wertVon(e, "staff"));
          const stimmname = wertVon(e, "voice") || "1";
          const gebunden = kinder(e, "tie").some((b) => b.getAttribute("type") === "stop");
          const finger = gebunden ? 0 : fingerLesen(e);
          const neuerTon = { midi, stufe: oktave * 7 + stamm, gebunden, ...(finger && { finger }) };
          const passend = kind(e, "chord") && eigene.find((k) => k.hand === hand && k.stimmname === stimmname
            && Math.abs(k.beginn - beginn) < FAST && Math.abs(k.dauer - dauer) < FAST);
          if (passend) {
            if (!passend.toene.some((x) => x.midi === midi)) passend.toene.push(neuerTon);
            continue;
          }
          const wert = NOTENFORMEN[wertVon(e, "type")];
          const tupel = kind(e, "time-modification");
          eigene.push({
            hand, stimmname, beginn: runden(beginn), dauer: runden(dauer),
            ...(wert ? { wert, punkte: Math.min(2, kinder(e, "dot").length), tupel: tupel ? Number(wertVon(tupel, "actual-notes")) || 0 : 0 } : notenwert(dauer)),
            schluessel: schluessel[hand], toene: [neuerTon],
          });
        }
        if (klammer?.length) t.klammer = klammer;
        t.laenge = Math.max(t.laenge, ort);
      }

      // Ein Schlüsselwechsel gilt für alles, was danach klingt, auch wenn es vorher in der Datei steht
      for (const { hand, art, ort: ab } of geaendert) {
        for (const k of eigene) if (k.hand === hand && k.beginn >= ab - FAST) k.schluessel = art;
      }
      for (const hand of ["rechts", "links"]) {
        const seite = eigene.filter((k) => k.hand === hand);
        const stimmen = [...new Set(seite.map((k) => k.stimmname))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
        for (const k of seite) {
          k.stimme = Math.min(1, stimmen.indexOf(k.stimmname));
          k.geteilt = stimmen.length > 1;
          k.toene.sort((a, b) => a.stufe - b.stufe || a.midi - b.midi);
          delete k.stimmname;
        }
      }
      spuren += eigene.length;
      t.klaenge.push(...eigene);
      const voll = (zeit.zaehler * 4) / zeit.nenner;
      const kurz = m.getAttribute("implicit") === "yes" || nr === 0 || !m.nextElementSibling;
      t.dauer = runden(kurz && t.laenge > 0 ? Math.max(t.dauer || 0, t.laenge) : Math.max(voll, t.laenge));
      Object.assign(t, { v, ...zeit });
    });
  }
  return { spuren, takte, tempo: tempo >= 20 && tempo <= 400 ? tempo : 100 };
}

// In welcher Reihenfolge die Takte gespielt werden, mit Wiederholungen, Klammern, D.C. und D.S.
function reihenfolge(takte) {
  // Höchste Nummer jeder Gruppe von Klammern
  for (let i = 0; i < takte.length; i++) {
    if (!takte[i].klammer) continue;
    let j = i;
    let hoechste = 0;
    while (takte[j]?.klammer && !(j > i && takte[j].klammer.includes(1) && takte[j].klammer !== takte[j - 1].klammer)) {
      hoechste = Math.max(hoechste, ...takte[j].klammer);
      j++;
    }
    for (let k = i; k < j; k++) takte[k].hoechste = hoechste;
    i = j - 1;
  }
  const folge = [];
  let start = 0;
  let durchgang = 1;
  let gesprungen = false; // nach D.C. oder D.S. wird nicht mehr wiederholt
  let i = 0;
  while (i < takte.length && folge.length < 3000) {
    const t = takte[i];
    if (t.vor && start !== i) { start = i; durchgang = 1; }
    if (t.klammer && !t.klammer.includes(gesprungen ? t.hoechste : durchgang)) { i++; continue; }
    folge.push(i);
    if (gesprungen && t.fine) break;
    if (gesprungen && t.tocoda) {
      const coda = takte.findIndex((x, nr) => nr > i && x.coda);
      if (coda > 0) { i = coda; continue; }
    }
    if (t.rueck && !gesprungen && durchgang < (t.klammer ? Math.max(t.hoechste, 2) : t.mal)) {
      durchgang++;
      i = start;
      continue;
    }
    if (t.rueck || (t.klammerEnde && durchgang >= t.hoechste)) { start = i + 1; durchgang = 1; }
    if ((t.dacapo || t.dalsegno) && !gesprungen) {
      gesprungen = true;
      i = t.dacapo ? 0 : Math.max(0, takte.findIndex((x) => x.segno));
      continue;
    }
    i++;
  }
  return folge;
}

// Nach einer Wiederholung kann der Anfang eines Bindebogens fehlen: Dann wird neu gespielt
function bindungenPruefen(klaenge) {
  const enden = new Set(klaenge.flatMap((k) => k.toene.map((t) => `${k.hand}${t.midi}/${runden(k.beginn + k.dauer)}`)));
  for (const k of klaenge) {
    for (const t of k.toene) if (t.gebunden && !enden.has(`${k.hand}${t.midi}/${k.beginn}`)) t.gebunden = false;
  }
}

// ---------- Eigene Lieder speichern ----------
let eigeneLieder = []; // geladen am Ende von app.js

// Kurze Schreibweise, damit viele Lieder in den Speicher passen
const liedPacken = (lied) => ({
  ...lied,
  takte: lied.takte.map((t) => [t.dauer, t.v, t.zaehler, t.nenner]),
  klaenge: lied.klaenge.map((k) => [
    k.takt, runden(k.beginn - lied.takte[k.takt].beginn), k.dauer, k.wert, k.punkte, k.tupel,
    (k.hand === "links" ? 1 : 0) + (k.schluessel === "F" ? 2 : 0) + (k.stimme ? 4 : 0) + (k.geteilt ? 8 : 0),
    ...k.toene.flatMap((t) => [t.midi, t.stufe, (t.gebunden ? 1 : 0) + (t.unsicher ? 2 : 0) + (t.finger || 0) * 4]),
  ].map((x) => Math.round(x * 1e5) / 1e5)),
});

function liedEntpacken(lied) {
  let beginn = 0;
  const takte = lied.takte.map(([dauer, v, zaehler, nenner]) => {
    const takt = { beginn, dauer, v, zaehler, nenner };
    beginn = runden(beginn + dauer);
    return takt;
  });
  const klaenge = lied.klaenge.map(([takt, ab, dauer, wert, punkte, tupel, art, ...rest]) => {
    const toene = [];
    for (let i = 0; i < rest.length; i += 3) toene.push({ midi: rest[i], stufe: rest[i + 1], gebunden: (rest[i + 2] & 1) === 1, ...(rest[i + 2] & 2 && { unsicher: true }), ...(rest[i + 2] > 3 && { finger: rest[i + 2] >> 2 }) });
    return {
      hand: art & 1 ? "links" : "rechts", schluessel: art & 2 ? "F" : "G", stimme: art & 4 ? 1 : 0, geteilt: Boolean(art & 8),
      takt, beginn: runden(takte[takt].beginn + runden(ab)), dauer: runden(dauer), wert, punkte, tupel, toene,
    };
  });
  return { ...lied, takte, klaenge };
}

function eigeneSpeichern(liste) {
  try {
    localStorage.setItem("klavier.lieder", JSON.stringify(liste));
  } catch {
    throw new LiedFehler("Der Speicher ist voll. Lösche zuerst ein anderes Lied.");
  }
  imOrdnerAblegen("lieder");
  eigeneLieder = liste;
  liederEintragen();
}

// ---------- Lieder aus dem Ordner "Lieder" ----------
// Am PC liefert .claude/vorschau-server.ps1 den Inhalt des Ordners. Was dort liegt, ist in jedem
// Browser da und steht nicht im Speicher. Wie es am iPhone geht, steht in liedordner.js
let ordnerLieder = [];
const ordnerGelesen = new Map(); // Name und Stand der Datei -> Lied oder Fehlertext
let ordnerLauf = Promise.resolve();

// Der Browser merkt sich gelesene Dateien, sonst dauert der Start bei vielen Liedern lange.
// Ändert sich das Lesen oben oder liedPacken(), muss LESART hochgezählt werden
const LESART = 2;
async function geleseneHolen() {
  try {
    const { lesart, lieder } = await (await (await caches.open("klavier-lieder")).match("gelesen")).json();
    if (lesart === LESART) for (const [schluessel, lied] of Object.entries(lieder)) ordnerGelesen.set(schluessel, lied);
  } catch { /* noch nichts gemerkt */ }
}

async function geleseneMerken(schluessel) {
  const lieder = Object.fromEntries(schluessel.map((s) => [s, ordnerGelesen.get(s)]).filter(([, lied]) => typeof lied === "object"));
  try {
    await (await caches.open("klavier-lieder")).put("gelesen", new Response(JSON.stringify({ lesart: LESART, lieder })));
  } catch { /* dann wird beim nächsten Start neu gelesen */ }
}
let ordnerVeraltet = false; // Korrekturen aus einem anderen Browser sind dazugekommen

// Korrigierte Lieder gelten, bis sich die Datei im Ordner ändert
const ordnerKorrekturen = () => laden("ordner-korrekturen", {});

function ordnerKorrigieren(gepackt) {
  try {
    localStorage.setItem("klavier.ordner-korrekturen", JSON.stringify({ ...ordnerKorrekturen(), [gepackt.id]: gepackt }));
  } catch {
    throw new LiedFehler("Der Speicher ist voll. Lösche zuerst ein anderes Lied.");
  }
  imOrdnerAblegen("ordner-korrekturen");
  ordnerLieder = ordnerLieder.map((l) => (l.id === gepackt.id ? gepackt : l));
  liederEintragen();
}

// Nacheinander: Wer nach dem Ablegen einer Datei liest, sieht sie sicher
// imLied: auch lesen, während ein Lied offen ist
const ordnerLesen = (imLied = false) => (ordnerLauf = ordnerLauf.then(() => ordnerListeLesen(imLied)).then(() => { bilderSuchen(); }));

async function ordnerListeLesen(imLied) {
  await speicherAbgleichen();
  if (modus && !imLied) return;
  try {
    const antwort = await liedordner("", { cache: "no-store" });
    if (!antwort.ok || !antwort.headers.get("content-type")?.includes("json")) return;
    let dateien = await antwort.json();
    if (eigeneLieder.length) {
      await eigeneInOrdner();
      dateien = await (await liedordner("", { cache: "no-store" })).json();
    }
    const lieder = [];
    const fehler = [];
    const korrekturen = ordnerKorrekturen();
    if (!ordnerGelesen.size) await geleseneHolen();
    let neuGelesen = false;
    for (const { name, stand } of dateien) {
      const schluessel = `${name}|${stand}`;
      if (!ordnerGelesen.has(schluessel)) {
        ordnerGelesen.set(schluessel, await ordnerDatei(name));
        neuGelesen = true;
      }
      const lied = ordnerGelesen.get(schluessel);
      if (typeof lied === "string") { fehler.push(`„${name}“ im Ordner „Lieder“ hat nicht geklappt. ${lied}`); continue; }
      const id = `ordner-${encodeURIComponent(name)}`;
      lieder.push(korrekturen[id]?.stand === stand ? korrekturen[id] : { ...lied, id, stand, ausOrdner: true });
    }
    if (neuGelesen) await geleseneMerken(dateien.map(({ name, stand }) => `${name}|${stand}`));
    if (modus && !imLied) return; // inzwischen wurde ein Lied geöffnet. Beim Zurückgehen wird neu gelesen
    const zustand = (liste) => liste.map((l) => l.id + l.stand).join();
    const neu = ordnerVeraltet || zustand(lieder) !== zustand(ordnerLieder);
    ordnerLieder = lieder;
    ordnerVeraltet = false;
    if (neu) {
      liederEintragen();
      if (!modus) bereichZeigen();
    }
    if (fehler.length) $("lied-meldung").innerHTML = fehler.map((text) => `<span class="falsch">${sicher(text)}</span>`).join("");
  } catch { /* kein Server mit Ordner */ }
}

// Legt eine neue Datei in den Ordner. Ergebnis { id, stand }, oder null, wenn das nicht geht
// ordner: Name des Liedes, wenn es eine weitere Version davon ist
async function inOrdnerLegen(dateiname, inhalt, ordner = "") {
  const [, stamm, endung] = dateiname.match(/^(.*?)(\.(?:musicxml|mxl|xml))?$/is);
  const saeubern = (text) => text.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").slice(0, 80).replace(/^[. ]+|[. ]+$/g, "") || "Lied";
  const sauber = (ordner ? `${saeubern(ordner)}/` : "") + saeubern(stamm);
  try {
    for (let nr = 1; nr < 100; nr++) { // gibt es den Namen schon, kommt eine Nummer dazu
      const name = `${sauber}${nr > 1 ? ` ${nr}` : ""}${endung || ".musicxml"}`;
      const antwort = await liedordner(encodeURIComponent(name), { method: "POST", headers: { "X-Klavier-Stand": "neu" }, body: inhalt });
      if (antwort.status === 409) continue;
      if (!antwort.ok) return null;
      return { id: `ordner-${encodeURIComponent(name)}`, stand: (await antwort.json()).stand };
    }
  } catch { /* kein Server mit Ordner */ }
  return null;
}

// Ein Lied, das es noch nicht als Datei gibt. Fragezeichen und Pedal passen nicht in die Datei,
// deshalb merkt sich die App die genaue Fassung wie eine Korrektur.
async function liedInOrdnerLegen(gepackt, ordner) {
  const ablage = await inOrdnerLegen(gepackt.version || gepackt.titel, new Blob([liedAlsXml(liedEntpacken(gepackt))]), ordner);
  if (!ablage) return false;
  try {
    ordnerKorrigieren({ ...gepackt, ...ablage, ausOrdner: true, herkunft: gepackt.id });
  } catch { /* Speicher voll: Dann gilt, was in der Datei steht */ }
  return true;
}

// Lieder, die nur im Speicher stehen, werden zu Dateien. Zwei Stimmen in einer Hand kann
// liedAlsXml nicht schreiben, solche Lieder bleiben im Speicher.
async function eigeneInOrdner() {
  for (const lied of eigeneLieder.filter((l) => l.klaenge.every((k) => !(k[6] & 4)))) {
    if (lied.gruppe && eigeneLieder.some((l) => l.id === lied.gruppe)) continue; // bleibt beim Original
    const ausSpeicher = (id) => Object.values(ordnerKorrekturen()).find((k) => k.herkunft === id);
    const original = lied.gruppe && ausSpeicher(lied.gruppe);
    const ordner = original ? dateiTeile(original.id)[0] : lied.gruppenname;
    if (ausSpeicher(lied.id) || await liedInOrdnerLegen(lied, ordner)) eigeneSpeichern(eigeneLieder.filter((l) => l.id !== lied.id));
  }
}

async function ordnerDatei(name) {
  try {
    const antwort = await liedordner(encodeURIComponent(name), { cache: "no-store" });
    if (!antwort.ok) return "Die Datei lässt sich nicht öffnen.";
    const lied = await liedAusDatei(new File([await antwort.blob()], name));
    return liedPacken(lied);
  } catch (e) {
    if (!(e instanceof LiedFehler)) console.error(e);
    return e instanceof LiedFehler ? e.message : "Die Datei kann ich nicht lesen.";
  }
}

// Wer gerade eine Datei in den Ordner gelegt hat, kommt zurück und sieht das Lied sofort
const ordnerNachsehen = () => { if (!document.hidden && document.readyState === "complete") ordnerLesen(); };
window.addEventListener("focus", ordnerNachsehen);
document.addEventListener("visibilitychange", ordnerNachsehen);

async function liederHinzufuegen(dateien) {
  const meldungen = [];
  for (const datei of dateien) {
    try {
      const lied = await liedAusDatei(datei);
      const inDatei = lied.von;
      // Vorgeschlagen wird, was in der Datei steht
      const von = await textFragen({ frage: `Von wem ist „${lied.titel}“?`, wert: lied.von, hinweis: "Interpret oder Komponist", laenge: 80, pflicht: false, vonWem: true });
      if (von === null) continue;
      ebenVon.add(von);
      lied.von = von;
      const ablage = await inOrdnerLegen(datei.name, datei);
      if (!ablage) {
        lied.id = `eigen-${Date.now().toString(36)}-${eigeneLieder.length}`;
        eigeneSpeichern([...eigeneLieder, liedPacken(lied)]);
      } else if (von !== inDatei) {
        // Die Datei bleibt, wie sie ist. Den Namen merkt sich die App wie eine Korrektur
        ordnerKorrigieren({ ...liedPacken(lied), ...ablage, ausOrdner: true });
      }
      meldungen.push(["richtig", `„${lied.titel}“ ist dabei.`]);
    } catch (e) {
      if (!(e instanceof LiedFehler)) console.error(e);
      meldungen.push(["falsch", `„${datei.name}“ hat nicht geklappt. ${e instanceof LiedFehler ? e.message : "Die Datei kann ich nicht lesen."}`]);
    }
  }
  await ordnerLesen();
  if (!modus) bereichZeigen();
  $("lied-meldung").innerHTML = meldungen.map(([art, text]) => `<span class="${art}">${sicher(text)}</span>`).join("");
}

// Löscht eine Version, Dateien kommen in den Papierkorb. Danach ordnerLesen() aufrufen
async function liedEntfernen(lied) {
  if (!lied.ausOrdner) {
    eigeneSpeichern(eigeneLieder.filter((l) => l.id !== lied.id));
    fortschrittVergessen(lied.id);
    return true;
  }
  try {
    const antwort = await liedordner(lied.id.slice(7), { method: "DELETE", headers: { "X-Klavier-Stand": lied.stand } });
    if (!antwort.ok && antwort.status !== 404) return false;
  } catch {
    return false; // die App läuft nicht mehr
  }
  const { [lied.id]: alt, ...rest } = ordnerKorrekturen();
  if (alt) speichern("ordner-korrekturen", rest);
  fortschrittVergessen(lied.id);
  return true;
}

// Löscht ein Lied mit allen Versionen
async function liedLoeschen(key) {
  const gruppe = liedGruppen().find((g) => g.key === key);
  if (!gruppe) return;
  const { titel, versionen } = gruppe;
  const dateien = versionen.filter((v) => v.lied.ausOrdner).length;
  if (!confirm(`„${titel}“${versionen.length > 1 ? ` mit allen ${versionen.length} Versionen` : ""} wirklich löschen?${
    dateien && !liederAmGeraet ? ` ${dateien > 1 ? "Die Dateien kommen" : "Die Datei kommt"} in den Papierkorb.` : ""}`)) return;
  let alle = true;
  for (const { lied } of versionen) alle = (await liedEntfernen(lied)) && alle;
  if (alle) {
    liedVergessen(key);
    bildMerken(key, null);
  }
  await ordnerLesen();
  if (modus) return;
  bereichZeigen();
  if (!alle) $("lied-meldung").innerHTML = `<span class="falsch">„${sicher(titel)}“ ließ sich nicht ganz löschen. Versuch es noch einmal.</span>`;
}
