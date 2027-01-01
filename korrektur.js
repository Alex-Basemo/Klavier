"use strict";

// ---------- Falsche Noten korrigieren ----------
// Nur auf Wunsch über das Zahnrad und nur bei selbst hinzugefügten Liedern. Geändert wird die
// gewählte Version. Jede Änderung ist sofort gespeichert.
let korrektur = null; // { vorher: Einstellungen, mikrofon, stand: ältere Fassungen, geaendert, wahl: { klang, ton } oder { pause }, meldung }

const korrigierbar = () => Boolean(stueck && [...ordnerLieder, ...eigeneLieder].some((l) => l.id === stueck.id));

function korrekturStarten() {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  schalterZeigen(false);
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

// Der Notenkopf oder die Pause, die dem Finger am nächsten ist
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
  for (const pause of blatt.pausen) {
    const halb = pause.wert >= 2 ? 3 : 12; // das Zeichen ist höher als ein Notenkopf
    const abstand = Math.hypot(pause.x - x, Math.max(0, Math.abs(pause.y - y) - halb));
    if (abstand * rahmen.a < 30 && (!beste || abstand < beste.abstand)) beste = { pause, abstand };
  }
  korrekturWaehlen(beste && (beste.pause ? { pause: beste.pause } : tonKette(beste)[0]));
}

function korrekturWaehlen(wahl) {
  korrektur.wahl = wahl;
  korrektur.meldung = "";
  korrekturAnspielen();
  korrekturZeigen();
}

function korrekturAnspielen() {
  const ton = korrektur.wahl?.ton;
  if (ton) tonStarten(ton.midi)(audio ? audio.currentTime + 0.6 : 0);
}

const fragliche = () => stueck.vorlage.klaenge.flatMap((klang) => klang.toene.filter((t) => t.unsicher && !t.gebunden).map((ton) => ({ klang, ton })));

function naechsteFrage() {
  const liste = fragliche();
  if (!liste.length) return korrekturWaehlen(null);
  const { wahl } = korrektur;
  const ab = wahl ? (wahl.klang || wahl.pause).beginn : schritte[schrittNr].beginn - 1;
  const neu = liste.find((f) => f.klang.beginn > ab + FAST) || liste[0];
  korrekturStelle(neu.klang.beginn);
  korrekturWaehlen(neu);
}

// ---------- Anzeigen ----------
function korrekturMarkieren() {
  const { wahl } = korrektur;
  const farbe = 'fill="#1a6fc9" fill-opacity=".14" stroke="#1a6fc9" stroke-width="2"';
  const pause = wahl?.pause;
  const halb = pause?.wert >= 2 ? 9 : 19;
  $("auswahlband").innerHTML = "";
  $("griffe").innerHTML = !wahl ? "" : pause
    ? `<rect x="${pause.x - 12}" y="${pause.y - halb}" width="24" height="${2 * halb}" rx="9" ${farbe}/>`
    : tonKette(wahl).map(({ klang, ton }) => `<circle cx="${ton.x}" cy="${klang.y(ton.stufe)}" r="10.5" ${farbe}/>`).join("");
}

function korrekturZeigen() {
  const { wahl, stand } = korrektur;
  korrekturMarkieren();
  ausschnittZeigen(wahl?.ton ? [wahl.ton.midi] : []);
  const offen = fragliche().length;
  for (const id of ["ton-tiefer", "ton-hoeher"]) $(id).disabled = !wahl?.ton;
  for (const id of ["ton-dazu", "ton-weg"]) $(id).disabled = !wahl;
  $("ton-zurueck").disabled = !stand.length;
  $("ton-frage").textContent = wahl?.ton?.unsicher ? "Stimmt so" : "Nächstes ?";
  $("ton-frage").disabled = !offen;
  korrekturMelden();
}

function korrekturMelden() {
  const { wahl, meldung } = korrektur;
  if (meldung) return melden(meldung);
  const pausenname = ({ ganz, wert }) => (ganz ? "Pause für den ganzen Takt"
    : { 4: "Ganze Pause", 2: "Halbe Pause", 1: "Viertelpause", 0.5: "Achtelpause", 0.25: "Sechzehntelpause" }[wert] || "Pause");
  if (wahl) return melden(`${wahl.pause ? pausenname(wahl.pause) : tonNamen([wahl.ton])}, ${(wahl.klang || wahl.pause).hand === "links" ? "linke" : "rechte"} Hand`);
  const offen = fragliche().length;
  melden(offen ? `Tippe auf eine Note. ${offen === 1 ? "Eine ist" : `${offen} sind`} noch unsicher.` : "Tippe auf eine Note oder Pause, um sie zu ändern.");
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
  korrektur.meldung = "";
  const wahl = tun();
  if (wahl === false) return;
  korrektur.stand.push(davor);
  korrektur.geaendert = true;
  korrektur.wahl = wahl;
  korrekturNeuZeichnen();
  korrekturAnspielen();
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
const nachZeit = (klaenge) => klaenge.sort((a, b) => a.beginn - b.beginn || (a.hand === b.hand ? 0 : a.hand < b.hand ? 1 : -1)); // zwei Stimmen einer Hand behalten ihre Reihenfolge

// Diese Teile des Lieds gibt es in stueck und in der Vorlage
const korrekturSetzen = (teile) => { for (const ziel of [stueck, stueck.vorlage]) Object.assign(ziel, teile); };

// Beim Umwandeln aus PDF ragt oft eine falsche Note oder Pause über das Taktende. Ist sie weg, wird
// der Takt wieder so lang, wie es die Taktart sagt, und alles danach rückt nach. Die Lücke, die nur
// durch die Überlänge da war, verschwindet damit in beiden Händen
function taktKuerzen(nr) {
  const { takte, klaenge, pedal, ohnePause = [] } = stueck.vorlage;
  const t = takte[nr];
  const soll = runden(Math.max((t.zaehler * 4) / t.nenner, ...klaenge.filter((k) => k.takt === nr).map((k) => k.beginn + k.dauer - t.beginn)));
  const weg = runden(t.dauer - soll);
  if (weg <= FAST) return;
  const ende = runden(t.beginn + soll);
  const neu = (zeit) => (zeit > ende ? runden(Math.max(ende, zeit - weg)) : zeit);
  for (const k of klaenge) if (k.takt > nr) k.beginn = neu(k.beginn);
  korrekturSetzen({
    takte: takte.map((x, i) => (i < nr ? x : i === nr ? { ...x, dauer: soll } : { ...x, beginn: neu(x.beginn) })),
    pedal: pedal.map((p) => ({ von: neu(p.von), bis: neu(p.bis) })).filter((p) => p.bis > p.von),
    ohnePause: ohnePause.filter((o) => o[0] !== nr || o[2] < soll - FAST),
  });
  korrektur.meldung = `Erledigt. Takt ${nr + 1} war zu lang und hat jetzt wieder die richtige Länge.`;
}

// Hat nur diese Hand zu viel im Takt, rückt nach, was nach der Pause noch kommt. Sonst verschwindet
// nur das Zeichen, auch in freien Stücken ohne Taktstriche: Da sind beide Hände länger als die Taktart
function pauseEntfernen({ hand, takt, beginn, dauer }) {
  const { vorlage } = stueck;
  const t = vorlage.takte[takt];
  const links = hand === "links" ? 1 : 0;
  const ab = runden(beginn - t.beginn);
  const voll = (t.zaehler * 4) / t.nenner;
  const imTakt = vorlage.klaenge.filter((k) => k.takt === takt);
  const danach = imTakt.filter((k) => k.hand === hand && k.beginn > beginn);
  const nurHier = imTakt.every((k) => k.hand === hand || k.beginn + k.dauer <= t.beginn + voll + FAST);
  const weg = danach.length && nurHier ? runden(Math.min(dauer, Math.max(0, t.dauer - voll))) : 0;
  for (const k of danach) k.beginn = runden(k.beginn - weg);
  nachZeit(vorlage.klaenge);
  const ohnePause = (vorlage.ohnePause || []).map((o) => (o[0] === takt && o[1] === links && o[2] > ab ? [takt, links, runden(o[2] - weg), runden(o[3] - weg)] : o));
  if (dauer - weg > FAST) ohnePause.push([takt, links, ab, runden(ab + dauer - weg)]);
  korrekturSetzen({ ohnePause });
  taktKuerzen(takt);
  bindungenPruefen(vorlage.klaenge);
  return null;
}

// Fehlt an dieser Stelle eine Note, kommt sie in der Länge der Pause. Die Höhe ist erst einmal die
// der Nachbarnote
function pauseErsetzen({ hand, takt, beginn, dauer }) {
  const { vorlage } = stueck;
  const eigene = vorlage.klaenge.filter((k) => k.hand === hand);
  const nachbar = eigene.filter((k) => k.beginn < beginn).pop() || eigene[0];
  const { midi, stufe } = nachbar ? nachbar.toene[nachbar.toene.length - 1] : tonSchreiben(hand === "links" ? MITTLERES_C - 12 : MITTLERES_C, vorlage.takte[takt].v);
  const art = schluesselBei(hand, beginn);
  const neue = stimmeSchreiben([{ beginn, ende: runden(beginn + dauer), toene: [{ midi, stufe }] }], vorlage.takte, hand, () => art);
  vorlage.klaenge.push(...neue);
  nachZeit(vorlage.klaenge);
  return { klang: neue[0], ton: neue[0].toene[0] };
}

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
  if (korrektur.wahl.pause) return pauseEntfernen(korrektur.wahl.pause);
  const { vorlage } = stueck;
  const kette = tonKette(korrektur.wahl);
  const bleibt = vorlage.klaenge.some((k) => k.toene.some((t) => !kette.some((x) => x.ton === t)));
  if (!bleibt) {
    melden("Die letzte Note kannst du nicht löschen.");
    return false;
  }
  for (const { klang, ton } of kette) klang.toene = klang.toene.filter((t) => t !== ton);
  vorlage.klaenge = vorlage.klaenge.filter((k) => k.toene.length);
  for (const nr of new Set(kette.map((x) => x.klang.takt))) taktKuerzen(nr);
  return null;
}

// Ein weiterer Ton zur selben Zeit, zuerst eine Terz darüber
function tonDazu() {
  if (korrektur.wahl.pause) return pauseErsetzen(korrektur.wahl.pause);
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
  if (!korrektur.wahl?.ton?.unsicher) return naechsteFrage();
  korrekturAendern(() => {
    for (const { ton } of tonKette(korrektur.wahl)) delete ton.unsicher;
    return korrektur.wahl;
  });
  if (fragliche().length) naechsteFrage();
}

function korrekturZurueck() {
  anhoerenStoppen("hier");
  const gepackt = korrektur.stand.pop();
  const { takte, klaenge, pedal, ohnePause } = liedEntpacken(gepackt);
  korrekturSetzen({ takte, klaenge, pedal, ohnePause });
  korrektur.wahl = null;
  korrektur.meldung = "";
  korrektur.geaendert = true;
  korrekturNeuZeichnen();
  korrekturZeigen();
  korrekturUebernehmen(gepackt);
}

document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  $("korrigieren").addEventListener("click", korrekturStarten);
  $("ton-tiefer").addEventListener("click", () => korrekturAendern(() => tonVerschieben(-1)));
  $("ton-hoeher").addEventListener("click", () => korrekturAendern(() => tonVerschieben(1)));
  $("ton-dazu").addEventListener("click", () => korrekturAendern(tonDazu));
  $("ton-weg").addEventListener("click", () => korrekturAendern(tonEntfernen));
  $("ton-zurueck").addEventListener("click", korrekturZurueck);
  $("ton-frage").addEventListener("click", korrekturFrage);
  $("ton-fertig").addEventListener("click", () => korrekturBeenden());
});
