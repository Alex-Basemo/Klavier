"use strict";

// ---------- Metronom ----------
// Zählt zuerst einen Takt ein und tickt dann weiter, beim Anhören genau zum Lied. Beim eigenen
// Spiel wartet die App auf die Töne, dort gibt das Metronom nur das Tempo vor.
let metronomAn = false; // gilt, bis das Lied verlassen wird
let taktgeber = null;   // beim eigenen Spiel: { naechster, schlag, vorzaehlen, ticks }
let taktgeberUhr = 0;

// Klingt wie ein Metronom mit Pendel: Ein kurzer Schlag bringt das Holzgehäuse zum Schwingen, und
// zwar mehrere Töne zugleich, die nicht zusammenpassen und sofort wieder verklingen. Dadurch hört
// man ein trockenes Klopfen und keinen Ton. Jeweils Hertz, Lautstärke, Sekunden bis zum Verklingen.
// Tiefer als 2500 Hz darf es nicht klingen, sonst hält die Tonerkennung das Ticken für neue Töne
const HOLZ = [[2500, 1, 0.0038], [3170, 0.85, 0.003], [4650, 0.6, 0.002], [6900, 0.4, 0.0013]];
function tickKlang(rate, eins) {
  const daten = new Float32Array(Math.round(rate * 0.07));
  const hoehe = eins ? 1.22 : 1; // die Eins klingt heller und lauter
  let zufall = 7; // immer dasselbe Rauschen, sonst klänge jeder Schlag anders
  for (let i = 0; i < daten.length; i++) {
    const t = i / rate;
    zufall = (zufall * 16807) % 2147483647;
    const schlag = (zufall / 1073741823.5 - 1) * 0.5 * Math.exp(-t / 0.0009);
    const holz = HOLZ.reduce((summe, [hertz, laut, aus]) => summe + laut * Math.sin(2 * Math.PI * hertz * hoehe * t) * Math.exp(-t / aus), 0);
    daten[i] = (schlag + holz) * Math.min(1, t / 0.0003);
  }
  const spitze = daten.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  return daten.map((x) => (x / spitze) * (eins ? 0.7 : 0.45));
}
const tickPuffer = new Map(); // eins: fertiger Klang

// zahl: erscheint dabei groß über den Noten
function tickStarten(wann, eins, zahl = null) {
  const start = Math.max(wann, audio.currentTime);
  if (tickPuffer.get(eins)?.sampleRate !== audio.sampleRate) {
    const klang = tickKlang(audio.sampleRate, eins);
    const puffer = audio.createBuffer(1, klang.length, audio.sampleRate);
    puffer.copyToChannel(klang, 0);
    tickPuffer.set(eins, puffer);
  }
  const quelle = audio.createBufferSource();
  quelle.buffer = tickPuffer.get(eins);
  quelle.connect(audio.destination);
  quelle.start(start);
  const verzug = audio.outputLatency || audio.baseLatency || 0;
  const uhr = zahl === null ? 0 : setTimeout(() => zahlZeigen(zahl), (start - audio.currentTime + verzug) * 1000);
  return () => {
    clearTimeout(uhr);
    try { quelle.stop(); } catch { /* schon vorbei */ }
  };
}

function zahlZeigen(zahl) {
  const neu = document.createElement("span");
  neu.textContent = zahl ?? "";
  $("einzaehler").replaceChildren(neu); // ein neues Element, damit es jedes Mal von vorn verblasst
}

// Wie viele Schläge hat ein Takt, und wie lang sind sie in Vierteln? Schnelle 6/8 zählen in zwei
// Schlägen, 12/8 auch langsamer schon in vier
function schlagart({ zaehler, nenner }) {
  const laenge = 4 / nenner;
  const gruppen = nenner >= 8 && zaehler > 3 && zaehler % 3 === 0 && laenge * viertelDauer() < (zaehler > 6 ? 0.6 : 0.25);
  return gruppen ? { zahl: zaehler / 3, laenge: laenge * 3 } : { zahl: zaehler, laenge };
}

// Ein Auftakt ist ein unvollständiger Takt: Gezählt wird, als stünde davor eine Pause. Auch ein
// Takt, den eine Wiederholung teilt, wird weitergezählt. Ergebnis: so viel fehlt am Anfang
function taktVersatz(nr) {
  const { takte } = stueck;
  const voll = (t) => (t.zaehler * 4) / t.nenner;
  const fehlt = voll(takte[nr]) - takte[nr].dauer;
  if (fehlt < FAST) return 0;
  if (!nr) return fehlt;
  const davor = takte[nr - 1];
  return Math.abs(davor.dauer - fehlt) < FAST && voll(davor) - davor.dauer > FAST ? fehlt : 0;
}

// Alle Schläge des Lieds: [{ beginn, eins }]
function liedSchlaege() {
  return stueck.takte.flatMap((takt, nr) => {
    const { zahl, laenge } = schlagart(takt);
    const versatz = taktVersatz(nr);
    // Freie Takte können viel länger sein, als die Taktart sagt
    const anzahl = Math.ceil((takt.dauer + versatz) / laenge - FAST);
    return Array.from({ length: anzahl }, (_, i) => ({ beginn: takt.beginn + i * laenge - versatz, eins: i % zahl === 0 }))
      .filter((s) => s.beginn > takt.beginn - FAST);
  });
}

// Was vor einer Stelle gezählt wird: ein ganzer Takt und dazu, was im Takt noch vor ihr liegt
function einzaehlen(stelle) {
  let nr = stueck.takte.length - 1;
  while (nr && stueck.takte[nr].beginn > stelle + FAST) nr--;
  const { zahl, laenge } = schlagart(stueck.takte[nr]);
  const davor = zahl * laenge + stelle - stueck.takte[nr].beginn + taktVersatz(nr);
  const schlaege = [];
  for (let i = 0; i * laenge < davor - FAST; i++) {
    schlaege.push({ beginn: stelle - davor + i * laenge, eins: i % zahl === 0, zahl: (i % zahl) + 1 });
  }
  return schlaege;
}

function metronomSetzen(an) {
  if (an === metronomAn) return;
  metronomAn = an;
  mikrofonFiltern(an);
  tempoZeigen();
  clearInterval(taktgeberUhr);
  taktgeberStoppen();
  if (an) {
    tonAktivieren(); // muss direkt beim Antippen passieren
    taktgeberUhr = setInterval(taktgeberPlanen, 60);
  }
  anhoerenUmplanen();
}

// Beim nächsten Mal wird wieder eingezählt
function taktgeberStoppen() {
  taktgeber?.ticks.forEach((t) => t.stopp());
  taktgeber = null;
}

function taktgeberPlanen() {
  if (!stueck || !audio || anhoeren || korrektur || document.hidden || $("fortschritt-dialog").open) return taktgeberStoppen();
  const jetzt = audio.currentTime;
  taktgeber ||= { naechster: jetzt + 0.4, schlag: 0, vorzaehlen: einzaehlen(schritte[schrittNr].beginn).length, ticks: [] };
  const g = taktgeber;
  if (g.naechster < jetzt - 0.05) g.naechster = jetzt; // das Gerät war kurz zu beschäftigt
  while (g.naechster < jetzt + 0.3) {
    if (!g.schlag) g.art = stueck.takte[schritte[schrittNr].takt];
    const { zahl, laenge } = schlagart(g.art);
    const stopp = tickStarten(g.naechster, !g.schlag, g.vorzaehlen > 0 ? g.schlag + 1 : null);
    g.ticks = [...g.ticks.filter((t) => t.wann > jetzt), { wann: g.naechster, stopp }];
    g.vorzaehlen--;
    g.schlag = (g.schlag + 1) % zahl;
    g.naechster += laenge * viertelDauer();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("metronom").addEventListener("click", () => metronomSetzen(!metronomAn));
});
