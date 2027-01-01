"use strict";

// ---------- Notenwerte ----------
const WERTE = [8, 4, 2, 1, 0.5, 0.25, 0.125, 0.0625, 0.03125];
const gleich = (a, b) => Math.abs(a - b) < FAST;

// Zu einer Dauer die passende Notenform. genau: false, wenn eine Note allein nicht reicht
function notenwert(dauer) {
  for (const wert of WERTE) {
    if (gleich(dauer, wert)) return { wert, punkte: 0, tupel: 0 };
    if (gleich(dauer, wert * 1.5)) return { wert, punkte: 1, tupel: 0 };
    if (gleich(dauer, wert * 1.75)) return { wert, punkte: 2, tupel: 0 };
    if (gleich(dauer, wert / 1.5)) return { wert, punkte: 0, tupel: 3 };
  }
  return null;
}
const notenwertUngefaehr = (dauer) => notenwert(dauer) || { wert: WERTE.find((w) => w <= dauer + FAST) || 0.03125, punkte: 0, tupel: 0 };

// Teilt eine Zeitspanne im Takt in schreibbare Stücke: [{ ab, dauer, wert, punkte, tupel }]
function zerlegen(ab, dauer, alsPause = false) {
  const teile = [];
  const amPlatz = (w) => Math.abs(ab / w - Math.round(ab / w)) < FAST; // Pausen beginnen nur dort, wo man sie erwartet
  while (dauer > 0.02) {
    const ganz = notenwert(dauer);
    let stueck = ganz && (!alsPause || (!ganz.punkte && (ganz.tupel || amPlatz(ganz.wert)))) ? dauer : null;
    if (!stueck && alsPause) stueck = WERTE.find((w) => w <= dauer + FAST && amPlatz(w));
    if (!stueck) stueck = WERTE.flatMap((w) => [w * 1.5, w]).find((w) => w <= dauer + FAST) || dauer;
    teile.push({ ab: runden(ab), dauer: runden(stueck), ...notenwertUngefaehr(stueck) });
    ab += stueck;
    dauer = runden(dauer - stueck);
  }
  return teile;
}

// Zählzeit: im 6/8-Takt punktierte Viertel, sonst Viertel
const zaehlzeit = (takt) => (takt.nenner >= 8 && takt.zaehler % 3 === 0 ? 1.5 : 1);

// Macht aus Anschlägen { beginn, ende, toene } fertige Klänge, über Taktstriche gebunden
function stimmeSchreiben(anschlaege, takte, hand, schluesselBei) {
  const klaenge = [];
  let nr = 0;
  for (const a of anschlaege) {
    while (nr + 1 < takte.length && takte[nr + 1].beginn <= a.beginn + FAST) nr++;
    let gebunden = false;
    for (let t = nr; t < takte.length && takte[t].beginn < a.ende - FAST; t++) {
      const takt = takte[t];
      const ab = Math.max(a.beginn, takt.beginn);
      const bis = Math.min(a.ende, runden(takt.beginn + takt.dauer));
      for (const teil of zerlegen(ab - takt.beginn, runden(bis - ab))) {
        const beginn = runden(takt.beginn + teil.ab);
        klaenge.push({
          hand, stimme: 0, geteilt: false, takt: t, beginn, dauer: teil.dauer, wert: teil.wert, punkte: teil.punkte, tupel: teil.tupel,
          schluessel: schluesselBei(beginn), toene: a.toene.map(({ midi, stufe, unsicher }) => ({ midi, stufe, gebunden, ...(unsicher && { unsicher }) })),
        });
        gebunden = true;
      }
    }
  }
  return klaenge;
}

// Alle Töne mit ihrer wirklichen Länge, gebundene zusammengefasst
function toeneSammeln(klaenge) {
  const toene = [];
  const offen = new Map();
  for (const k of klaenge) {
    const ende = runden(k.beginn + k.dauer);
    for (const { midi, stufe, gebunden, finger } of k.toene) {
      const davor = gebunden && offen.get(`${k.hand}${midi}/${k.beginn}`);
      const ton = davor || { hand: k.hand, midi, stufe, stimme: k.stimme, geteilt: k.geteilt, beginn: k.beginn, ende, ...(finger && { finger }) };
      if (davor) davor.ende = ende;
      else toene.push(ton);
      offen.set(`${k.hand}${midi}/${ende}`, ton);
    }
  }
  return toene;
}

// ---------- Töne und ihre Schreibweise ----------
const stammVon = (stufe) => ((stufe % 7) + 7) % 7;
const versetzung = ({ midi, stufe }) => midi - (MITTLERES_C + Math.floor(stufe / 7) * 12 + HALBTOENE[stammVon(stufe)]);
const QUINTENSTAMM = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E H

// Was am Zeilenanfang für diese Stufe gilt: 1 = Kreuz, -1 = B, 0 = nichts
function vorzeichenBei(stufe, v) {
  const platz = QUINTENSTAMM.indexOf(stammVon(stufe));
  return v > 0 ? (platz < v ? 1 : 0) : 6 - platz < -v ? -1 : 0;
}

// Platz auf der Quintenreihe ... B F C G D A E H Fis ... (C = 0). Daraus folgt die Schreibweise.
const quinteVon = (ton) => QUINTENSTAMM.indexOf(stammVon(ton.stufe)) - 1 + 7 * versetzung(ton);
function tonAusQuinte(midi, quinte) {
  const stamm = QUINTENSTAMM[(((quinte + 1) % 7) + 7) % 7];
  const richtung = Math.floor((quinte + 1) / 7);
  return { midi, stufe: Math.round((midi - richtung - HALBTOENE[stamm] - MITTLERES_C) / 12) * 7 + stamm };
}

// Schreibt einen Ton so, wie es zur Tonart passt, z. B. Fis statt Ges
function tonSchreiben(midi, v) {
  let quinte = v - 3;
  while ((((quinte * 7 - midi) % 12) + 12) % 12) quinte++;
  return tonAusQuinte(midi, quinte);
}

// Durchschnitt, null bei leerer Liste
const mittelwert = (werte) => (werte.length ? werte.reduce((a, b) => a + b, 0) / werte.length : 0);
