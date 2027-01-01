"use strict";

// ---------- Ein Lied anhören ----------
// Spielt die gewählte Stufe und Hand ab der Stelle, die gerade dran ist. Die Noten laufen mit.
// Ein ausgewählter Bereich wiederholt sich. Danach geht es an der alten Stelle weiter.
// Die Noten stehen dabei genau wie beim Spielen. Was gerade klingt, leuchtet
// in den Noten und auf der kleinen Tastatur: rechts grün, links blau.
const VORLAUF = 0.6;  // so viele Sekunden im Voraus werden Töne eingeplant
let anhoeren = null;  // { schrittNr, mikrofon, toene, von, ab, bis, viertel, start, nr, schlaege, vorher, stopps, uhr, bild }
let liedTempo = 100;  // in Prozent vom Tempo des Lieds, gilt, bis das Lied verlassen wird

const viertelDauer = () => 60 / Math.max(30, Math.min(240, stueck.tempo || 100)) / (liedTempo / 100);

// Läuft das Lied gerade, geht es an derselben Stelle im neuen Tempo weiter
function tempoSetzen(neu) {
  liedTempo = neu;
  tempoZeigen();
  if (anhoeren && anhoeren.viertel !== viertelDauer()) anhoerenUmplanen();
}

function anhoerenUmplanen() {
  const a = anhoeren;
  if (!a?.viertel) return;
  if (a.vorher.length && audio.currentTime < a.start) { // es wird noch eingezählt: damit neu beginnen
    for (const s of a.stopps) s.stopp(audio.currentTime, 0);
    a.stopps.clear();
    return vonHierAnhoeren(a.ab);
  }
  const ab = Math.max(audio.currentTime + 0.03, a.start); // ab hier wird neu geplant
  const stelle = a.ab + (ab - a.start) / a.viertel;
  for (const s of a.stopps) {
    if (s.wann < ab - FAST * a.viertel) continue; // klingt schon oder gehört noch zur Runde davor
    s.stopp(audio.currentTime, 0);
    a.stopps.delete(s);
  }
  const davor = ab > a.start ? a : a.davor; // die Runde, die neu geplant wird, war noch gar nicht zu hören
  a.schlaege = metronomAn ? liedSchlaege() : [];
  rundeAnhoeren(stelle, ab, davor);
  a.viertel = viertelDauer();
}

// Mit Metronom wird zuerst eingezählt
function vonHierAnhoeren(stelle) {
  const a = anhoeren;
  a.viertel = viertelDauer();
  a.schlaege = metronomAn ? liedSchlaege() : [];
  a.vorher = metronomAn ? einzaehlen(stelle) : [];
  a.vorherNr = 0;
  rundeAnhoeren(stelle, audio.currentTime + 0.15 + (a.vorher.length ? (stelle - a.vorher[0].beginn) * a.viertel : 0));
}

function tempoZeigen() {
  segmentZeigen("stuecktempo", "tempo", String(liedTempo));
  klappeBeschriften("stuecktempo", liedTempo === 100 ? "Tempo" : `${liedTempo} %`);
  $("stuecktempo").previousElementSibling.setAttribute("aria-pressed", metronomAn); // farbig, solange das Metronom an ist
  $("metronom").setAttribute("aria-pressed", metronomAn);
  $("metronom").lastElementChild.textContent = metronomAn ? "An" : "Aus";
}

// Der Knopf steht bei den Einstellungen. Läuft das Lied, gibt es einen zweiten zum Anhalten in der Zeile
function anhoerenZeigen() {
  $("anhoeren").innerHTML = $("lied-anhoeren").innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path class="voll" d="${anhoeren ? "M4 4h8v8H4z" : "M4.500 3v10L13 8z"}"/></svg>${anhoeren ? "Stopp" : "Anhören"}`;
  for (const id of ["anhoeren", "lied-anhoeren"]) $(id).setAttribute("aria-pressed", Boolean(anhoeren));
  $("system").classList.toggle("spielt", Boolean(anhoeren));
  document.body.classList.toggle("spielt-vor", Boolean(anhoeren)); // so lange ist das Mikrofon absichtlich aus
}

async function anhoerenStarten() {
  if (zug) zugBeenden();
  const a = anhoeren = { schrittNr, mikrofon: ["an", "startet"].includes(mikrofon.zustand), stopps: new Set() };
  taktgeberStoppen();
  mikrofonStoppen(); // sonst hört die App sich selbst zu
  tonAktivieren(); // muss direkt beim Antippen passieren
  wahlSetzen(false);
  mikrofonZeigen("aus");
  schalterZeigen(false);
  anhoerenZeigen();
  a.toene = toeneSammeln(stueckKlaenge).filter((t) => stueckHand === "beide" || t.hand === stueckHand);
  let nr = 0;
  for (const t of a.toene) t.losgelassen = t.ende;
  for (const t of a.toene) { // mit getretenem Pedal klingen Töne weiter
    while (stueck.pedal[nr]?.bis <= t.beginn) nr++;
    if (stueck.pedal[nr]?.von <= t.beginn) t.ende = Math.max(t.ende, stueck.pedal[nr].bis);
  }
  const geduld = setTimeout(() => hinweis("Einen Moment …", "", 30), 400);
  const [bereit] = await Promise.all([tonBereit(a.mikrofon), ...[...new Set(a.toene.map((t) => naechsteAufnahme(t.midi)))].map(aufnahmeLaden)]);
  clearTimeout(geduld);
  if (anhoeren !== a) return;
  if (!bereit) {
    anhoerenStoppen();
    return hinweis("Der Ton startet gerade nicht. Tippe noch einmal auf „Anhören“.", "falsch", 6);
  }
  melden("");
  anhoerenTasten();
  $("mini-klavier").classList.add("sichtbar");
  a.von = wiederholung ? wiederholung.von : 0; // hier beginnt die nächste Runde
  a.bis = wiederholung ? wiederholung.bis : liedEnde();
  vonHierAnhoeren(schritte[schrittNr].beginn);
  a.uhr = setInterval(anhoerenPlanen, 60);
  anhoerenPlanen();
  a.bild = requestAnimationFrame(anhoerenZeichnen);
}

function anhoerenTasten() {
  kleinesKlavierZeichnen(anhoeren.toene.map((t) => t.midi));
  anhoeren.tasten = new Map([...$("mini-klavier").children].map((taste) => [Number(taste.dataset.midi), taste]));
}

// davor: Was bis dahin noch aus dem Lautsprecher kommt. Geplant wird ja etwas im Voraus
function rundeAnhoeren(ab, start, davor = null) {
  if (davor) davor = { ab: davor.ab, start: davor.start, viertel: davor.viertel, davor: davor.davor };
  const erster = (liste) => { const nr = liste.findIndex((t) => t.beginn >= ab - FAST); return nr < 0 ? liste.length : nr; };
  Object.assign(anhoeren, { ab, start, davor, nr: erster(anhoeren.toene), schlagNr: erster(anhoeren.schlaege) });
}

function anhoerenPlanen() {
  const a = anhoeren;
  const zeit = (viertel) => a.start + (viertel - a.ab) * a.viertel;
  // War das Gerät kurz zu beschäftigt, verschiebt sich alles gemeinsam. So bleibt der Takt gleich
  const verspaetet = a.nr < a.toene.length ? audio.currentTime + 0.02 - zeit(a.toene[a.nr].beginn) : 0;
  if (verspaetet > 0) a.start += verspaetet;
  while (a.nr < a.toene.length && a.toene[a.nr].beginn < a.bis - FAST && zeit(a.toene[a.nr].beginn) < audio.currentTime + VORLAUF) {
    const t = a.toene[a.nr++];
    const ende = zeit(Math.min(t.ende, a.bis)) - 0.02; // kurz absetzen, damit gleiche Töne getrennt klingen
    const wann = zeit(t.beginn);
    const stopp = tonStarten(t.midi, wann);
    stopp(ende, 0.08);
    a.stopps.add({ stopp, wann, ende });
  }
  const ticken = ({ beginn, eins, zahl }) => {
    const wann = zeit(beginn);
    if (wann > audio.currentTime - 0.03) a.stopps.add({ stopp: tickStarten(wann, eins, zahl), wann, ende: wann + 0.1 });
  };
  const bald = (s) => s && s.beginn < a.bis - FAST && zeit(s.beginn) < audio.currentTime + VORLAUF;
  while (bald(a.vorher[a.vorherNr])) ticken(a.vorher[a.vorherNr++]);
  while (bald(a.schlaege[a.schlagNr])) ticken(a.schlaege[a.schlagNr++]);
  for (const s of a.stopps) if (s.ende < audio.currentTime) a.stopps.delete(s);
  const schluss = zeit(a.bis);
  if (wiederholung) {
    if (schluss < audio.currentTime + VORLAUF) rundeAnhoeren(a.von, schluss, a);
  } else if (audio.currentTime > schluss + 0.6) {
    anhoerenStoppen();
  }
}

// Das Notenblatt gleitet gleichmäßig mit
function anhoerenZeichnen() {
  const a = anhoeren;
  if (!a) return;
  // Bis der Ton aus dem Lautsprecher kommt, vergeht etwas Zeit, mit Bluetooth deutlich mehr
  const gehoert = audio.currentTime - (audio.outputLatency || audio.baseLatency || 0);
  if (gehoert >= a.start) a.davor = null;
  let teil = a;
  while (teil.davor && gehoert < teil.start) teil = teil.davor;
  const jetzt = teil.ab + (gehoert - teil.start) / teil.viertel;
  const { erster, letzter } = grenzen();
  let nr = erster;
  while (nr < letzter && schritte[nr + 1].beginn <= jetzt) nr++;
  a.jetzt = Math.max(teil.ab, Math.min(a.bis, jetzt)); // danach richten sich auch die Balken
  laufbandSetzen(gleitStelle(a.jetzt, teil.ab, a.bis));
  leuchten(jetzt);
  taktZeigen(nr);
  a.aktuell = nr;
  a.bild = requestAnimationFrame(anhoerenZeichnen);
}

function stelleImBand(zeit) {
  let nr = 0;
  while (nr + 1 < spalten.length && spalten[nr + 1].zeit <= zeit) nr++;
  const s = spalten[nr];
  return s.x + ((zeit - s.zeit) / s.dauer) * ((spalten[nr + 1]?.x ?? blatt.breiteBand) - s.x);
}

// Das Blatt läuft gleichmäßig durch, auch wo es einmal etwas enger oder weiter wird: Die Stelle ist
// der Durchschnitt aus zwei Vierteln davor und danach. Am Anfang und Ende wird es ganz genau.
function gleitStelle(zeit, von = 0, bis = liedEnde()) {
  const weite = Math.max(0, Math.min(2, zeit - von, bis - zeit));
  let summe = 0;
  for (let i = -12; i <= 12; i++) summe += stelleImBand(zeit + (i / 12) * weite);
  return summe / 25;
}

// Kurz vor dem Ende geht das Licht aus, damit man sieht, wenn dieselbe Taste noch einmal kommt
function leuchten(jetzt) {
  const { toene, tasten, viertel } = anhoeren;
  const klingt = (von, bis) => jetzt >= von && jetzt < bis - Math.min(0.09 / viertel, (bis - von) * 0.4);
  blatt.klaenge.forEach((k, i) => {
    const an = klingt(k.beginn, k.ende);
    if (an === Boolean(k.an)) return;
    k.an = an;
    blatt.klangbilder[i].classList.toggle("klingt", an);
  });
  const gedrueckt = new Map();
  for (const t of toene) {
    if (t.beginn > jetzt) break;
    if (klingt(t.beginn, t.losgelassen)) gedrueckt.set(t.midi, t.hand);
  }
  for (const [midi, taste] of tasten) taste.setAttribute("class", gedrueckt.get(midi) || "");
}

// weiter: "zurueck" an die Stelle von vorher, "hier" an der gerade gehörten, "neu", wenn das Lied
// neu aufgebaut wird, "ende", wenn es verlassen wird
function anhoerenStoppen(weiter = "zurueck") {
  const a = anhoeren;
  if (!a) return;
  anhoeren = null;
  schrittSeit = 0;
  clearInterval(a.uhr);
  cancelAnimationFrame(a.bild);
  for (const { stopp } of a.stopps) stopp(audio.currentTime, 0);
  anhoerenZeigen();
  if (weiter === "zurueck" || weiter === "hier") {
    schrittNr = weiter === "hier" ? a.aktuell ?? a.schrittNr : a.schrittNr;
    taktZeigen();
    ausschnittZeigen();
    notenblattZeichnen();
    if (korrektur) korrekturMelden();
    else melden("");
  }
  if (a.mikrofon && weiter !== "ende" && !document.hidden) zuhoeren();
}

document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  for (const id of ["anhoeren", "lied-anhoeren"]) $(id).addEventListener("click", () => (anhoeren ? anhoerenStoppen() : anhoerenStarten()));
  anhoerenZeigen();
  $("stuecktempo").addEventListener("click", (e) => { if (e.target.dataset.tempo) tempoSetzen(Number(e.target.dataset.tempo)); });
});
document.addEventListener("visibilitychange", () => { if (document.hidden) anhoerenStoppen(); });
