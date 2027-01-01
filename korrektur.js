"use strict";

// ---------- Falsche Noten korrigieren ----------
// Nur auf Wunsch über den kleinen Stift und nur bei selbst hinzugefügten Liedern. Geändert wird die
// gewählte Version. Jede Änderung ist sofort gespeichert.
let korrektur = null; // { vorher: Einstellungen, mikrofon, stand: ältere Fassungen, geaendert, wahl: { klang, ton } }

const korrigierbar = () => Boolean(stueck && [...ordnerLieder, ...eigeneLieder].some((l) => l.id === stueck.id));

function korrekturStarten() {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  klappen(null);
  const stelle = schritte[schrittNr].beginn;
  korrektur = { vorher: { stueckHand, wiederholung }, mikrofon: ["an", "startet"].includes(mikrofon.zustand), stand: [], wahl: null };
  mikrofonStoppen();
  mikrofonZeigen("aus");
  [stueckHand, wiederholung] = ["beide", null];
  korrekturLeiste();
  stueckStarten();
  korrekturStelle(stelle);
  korrekturZeigen();
}

// verlassen: true, wenn gleich die Startseite kommt
function korrekturBeenden(verlassen = false) {
  if (!korrektur) return;
  anhoerenStoppen(verlassen ? "ende" : "hier");
  const k = korrektur;
  korrektur = null;
  korrekturLeiste();
  if (verlassen) return;
  if (zug) zugBeenden();
  const stelle = schritte[schrittNr].beginn;
  ({ stueckHand, wiederholung } = k.vorher);
  if (k.geaendert) {
    stueck.masse = null;
    if (!stueck.vorlage.klaenge.some((x) => x.hand === stueckHand)) stueckHand = "beide";
  }
  stueckStarten();
  korrekturStelle(stelle);
  if (k.mikrofon) zuhoeren();
}

function korrekturLeiste() {
  document.body.classList.toggle("korrigiert", Boolean(korrektur));
  if (stueck) {
    fallEinrichten(); // korrigiert wird immer in den Noten
    ausschnittZeigen();
  }
  $("korrektur").hidden = !korrektur;
  $("korrigieren").setAttribute("aria-pressed", Boolean(korrektur));
}

function korrekturStelle(zeit) {
  const { erster, letzter } = grenzen();
  let nr = erster;
  while (nr < letzter && schritte[nr + 1].beginn <= zeit + FAST) nr++;
  schrittNr = nr;
  taktZeigen();
  laufbandSetzen();
}

// ---------- Auswählen ----------
// Ein gehaltener Ton besteht aus mehreren verbundenen Noten: alle davon, die erste zuerst
function tonKette({ klang, ton }) {
  const { klaenge } = stueck.vorlage;
  const gleicher = (passt) => {
    for (const k of klaenge) {
      const t = k.hand === klang.hand && passt(k) && k.toene.find((x) => x.midi === ton.midi);
      if (t) return { klang: k, ton: t };
    }
    return null;
  };
  let kette = [{ klang, ton }];
  while (kette[0].ton.gebunden) {
    const davor = gleicher((k) => gleich(k.beginn + k.dauer, kette[0].klang.beginn));
    if (!davor) break;
    kette = [davor, ...kette];
  }
  for (;;) {
    const letzter = kette[kette.length - 1].klang;
    const danach = gleicher((k) => gleich(k.beginn, letzter.beginn + letzter.dauer) && k.toene.some((x) => x.midi === ton.midi && x.gebunden));
    if (!danach) return kette;
    kette.push(danach);
  }
}

// Der Notenkopf, der dem Finger am nächsten ist
function korrekturAntippen(pixelX, pixelY) {
  const rahmen = $("system").getScreenCTM();
  const x = (pixelX - rahmen.e) / rahmen.a - jetztX + ansicht;
  const y = (pixelY - rahmen.f) / rahmen.d;
  let beste = null;
  for (const klang of stueckKlaenge) {
    if (Math.abs(klang.x - x) > 60) continue;
    for (const ton of klang.toene) {
      const abstand = Math.hypot(ton.x - x, klang.y(ton.stufe) - y);
      if (abstand * rahmen.a < 30 && (!beste || abstand < beste.abstand)) beste = { klang, ton, abstand };
    }
  }
  korrekturWaehlen(beste && tonKette(beste)[0]);
}

function korrekturWaehlen(wahl) {
  korrektur.wahl = wahl;
  if (wahl) tonStarten(wahl.ton.midi)(audio ? audio.currentTime + 0.6 : 0);
  korrekturZeigen();
}

const fragliche = () => stueck.vorlage.klaenge.flatMap((klang) => klang.toene.filter((t) => t.unsicher && !t.gebunden).map((ton) => ({ klang, ton })));

function naechsteFrage() {
  const liste = fragliche();
  if (!liste.length) return korrekturWaehlen(null);
  const { wahl } = korrektur;
  const ab = wahl ? wahl.klang.beginn : schritte[schrittNr].beginn - 1;
  const neu = liste.find((f) => f.klang.beginn > ab + FAST) || liste[0];
  korrekturStelle(neu.klang.beginn);
  korrekturWaehlen(neu);
}

// ---------- Anzeigen ----------
function korrekturMarkieren() {
  $("auswahlband").innerHTML = "";
  $("griffe").innerHTML = korrektur.wahl ? tonKette(korrektur.wahl).map(({ klang, ton }) =>
    `<circle cx="${ton.x}" cy="${klang.y(ton.stufe)}" r="10.5" fill="#1a6fc9" fill-opacity=".14" stroke="#1a6fc9" stroke-width="2"/>`).join("") : "";
}

function korrekturZeigen() {
  const { wahl, stand } = korrektur;
  korrekturMarkieren();
  ausschnittZeigen(wahl ? [wahl.ton.midi] : []);
  const offen = fragliche().length;
  for (const id of ["ton-tiefer", "ton-hoeher", "ton-dazu", "ton-weg"]) $(id).disabled = !wahl;
  $("ton-zurueck").disabled = !stand.length;
  $("ton-frage").textContent = wahl?.ton.unsicher ? "Stimmt so" : "Nächstes ?";
  $("ton-frage").disabled = !offen;
  korrekturMelden();
}

function korrekturMelden() {
  const { wahl } = korrektur;
  if (wahl) return melden(`${tonNamen([wahl.ton])}, ${wahl.klang.hand === "links" ? "linke" : "rechte"} Hand`);
  const offen = fragliche().length;
  melden(offen ? `Tippe auf eine Note. ${offen === 1 ? "Eine ist" : `${offen} sind`} noch unsicher.` : "Tippe auf eine Note, um sie zu ändern.");
}

// ---------- Ändern ----------
const korrekturPacken = () => liedPacken(stueck.vorlage);

function korrekturUebernehmen(gepackt) {
  try {
    if (gepackt.ausOrdner) ordnerKorrigieren(gepackt);
    else eigeneSpeichern(eigeneLieder.map((l) => (l.id === stueck.id ? gepackt : l)));
    return true;
  } catch (e) {
    melden(e instanceof LiedFehler ? e.message : "Das Speichern hat nicht geklappt.", "falsch");
    return false;
  }
}

// tun() verändert die Noten und gibt die neue Auswahl zurück, false: nichts zu ändern
function korrekturAendern(tun) {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  const davor = korrekturPacken();
  const wahl = tun();
  if (wahl === false) return;
  korrektur.stand.push(davor.klaenge);
  korrektur.geaendert = true;
  korrektur.wahl = wahl;
  korrekturNeuZeichnen();
  if (wahl) tonStarten(wahl.ton.midi)(audio ? audio.currentTime + 0.6 : 0);
  korrekturZeigen();
  korrekturUebernehmen(korrekturPacken());
}

function korrekturNeuZeichnen() {
  const stelle = schritte[schrittNr].beginn;
  stueckKlaenge = stueck.vorlage.klaenge;
  stueck.masse = null;
  schritteBauen();
  rundeStarten();
  notenblattZeichnen();
  korrekturStelle(stelle);
}

const nachHoehe = (toene) => toene.sort((a, b) => a.midi - b.midi);

// Einen Halbton höher oder tiefer. Steht dort schon ein Ton, geht es gleich zum nächsten
function tonVerschieben(richtung) {
  const kette = tonKette(korrektur.wahl);
  let { midi } = korrektur.wahl.ton;
  do midi += richtung; while (kette.some(({ klang }) => klang.toene.some((t) => t.midi === midi)));
  if (midi < 21 || midi > 108) return false;
  for (const { klang, ton } of kette) {
    Object.assign(ton, tonSchreiben(midi, stueck.takte[klang.takt].v));
    delete ton.unsicher;
    nachHoehe(klang.toene);
  }
  return kette[0];
}

function tonEntfernen() {
  const { vorlage } = stueck;
  const kette = tonKette(korrektur.wahl);
  const bleibt = vorlage.klaenge.some((k) => k.toene.some((t) => !kette.some((x) => x.ton === t)));
  if (!bleibt) {
    melden("Die letzte Note kannst du nicht löschen.");
    return false;
  }
  for (const { klang, ton } of kette) klang.toene = klang.toene.filter((t) => t !== ton);
  vorlage.klaenge = vorlage.klaenge.filter((k) => k.toene.length);
  return null;
}

// Ein weiterer Ton zur selben Zeit, zuerst eine Terz darüber
function tonDazu() {
  const kette = tonKette(korrektur.wahl);
  const { ton, klang } = kette[0];
  const { v } = stueck.takte[klang.takt];
  const belegt = (midi) => kette.some((x) => x.klang.toene.some((t) => t.midi === midi));
  const inTonart = (midi) => versetzung(tonSchreiben(midi, v)) === vorzeichenBei(tonSchreiben(midi, v).stufe, v);
  let midi = ton.midi + 3;
  while (belegt(midi) || !inTonart(midi)) midi++;
  if (midi > 108) return false;
  const neue = kette.map((x) => {
    const neu = { ...tonSchreiben(midi, stueck.takte[x.klang.takt].v) };
    neu.gebunden = x.ton.gebunden;
    x.klang.toene = nachHoehe([...x.klang.toene, neu]);
    return { klang: x.klang, ton: neu };
  });
  return neue[0];
}

function korrekturFrage() {
  anhoerenStoppen("hier");
  if (!korrektur.wahl?.ton.unsicher) return naechsteFrage();
  korrekturAendern(() => {
    for (const { ton } of tonKette(korrektur.wahl)) delete ton.unsicher;
    return korrektur.wahl;
  });
  if (fragliche().length) naechsteFrage();
}

function korrekturZurueck() {
  anhoerenStoppen("hier");
  const klaenge = korrektur.stand.pop();
  const gepackt = { ...korrekturPacken(), klaenge };
  stueck.vorlage.klaenge = liedEntpacken(gepackt).klaenge;
  korrektur.wahl = null;
  korrektur.geaendert = true;
  korrekturNeuZeichnen();
  korrekturZeigen();
  korrekturUebernehmen(gepackt);
}

document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  $("korrigieren").addEventListener("click", () => (korrektur ? korrekturBeenden() : korrekturStarten()));
  $("ton-tiefer").addEventListener("click", () => korrekturAendern(() => tonVerschieben(-1)));
  $("ton-hoeher").addEventListener("click", () => korrekturAendern(() => tonVerschieben(1)));
  $("ton-dazu").addEventListener("click", () => korrekturAendern(tonDazu));
  $("ton-weg").addEventListener("click", () => korrekturAendern(tonEntfernen));
  $("ton-zurueck").addEventListener("click", korrekturZurueck);
  $("ton-frage").addEventListener("click", korrekturFrage);
  $("ton-fertig").addEventListener("click", () => korrekturBeenden());
});
