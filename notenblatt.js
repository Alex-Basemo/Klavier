"use strict";

// ---------- Notenblatt eines Liedes ----------
// Alle Noten stehen auf einem langen Band, das beim Spielen nach links rückt. Schlüssel und
// Vorzeichen stehen links fest davor und ändern sich mit, wenn sie im Lied wechseln.
let schluesselBreite = 42;
let jetztX = 88;  // hier stehen immer die Noten, die gerade dran sind
let spalten = []; // alle Zeitpunkte mit Noten oder Pausen: { zeit, takt, x, ... }
let blatt = null; // Maße des gezeichneten Blatts
let blattHoehe = { oben: 0, unten: 0 };

const notenschluessel = (art) => (art === "F" ? BASSSCHLUESSEL : VIOLINSCHLUESSEL);
const schluesselZeichnen = (art, x, y, mass = 1) => `<g transform="translate(${x} ${y + 22}) scale(${mass})" fill="none" stroke="${DUNKEL}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${notenschluessel(art).bild}</g>`;

// Vorzeichen vor einer Note. art: 1 Kreuz, -1 B, 0 Auflösung, 2 Doppelkreuz, -2 Doppel-B
function versetzungZeichnen(x, y, art) {
  if (art === 0) return `<path d="M${x - 2.6} ${y - 9}V${y + 4}l5.200-1.800M${x + 2.6} ${y + 9}V${y - 4}l-5.200 1.800" fill="none" stroke="currentColor" stroke-width="1.300"/>`;
  if (art === 2) return `<path d="M${x - 3} ${y - 3}l6 6M${x - 3} ${y + 3}l6-6" stroke="currentColor" stroke-width="2"/>`;
  if (art === -2) return vorzeichenZeichnen(x - 2.5, y, false, "currentColor") + vorzeichenZeichnen(x + 3, y, false, "currentColor");
  return vorzeichenZeichnen(x, y, art > 0, "currentColor");
}

// Vorzeichen einer Tonart nebeneinander. art 0 zeichnet Auflösungszeichen an deren Stellen
function tonartZeichen(v, schluessel, x, versatz, aufloesen = false) {
  const tiefer = schluessel === "F" ? 10 : 0;
  return (v > 0 ? KREUZE : BS).slice(0, Math.abs(v)).map((stufe, i) =>
    versetzungZeichnen(x + i * 8.5, LINIE_Y + versatz - (stufe - 2) * 5 + tiefer, aufloesen ? 0 : Math.sign(v))).join("");
}

// Welche Noten brauchen ein Vorzeichen? Es gilt jeweils bis zum Taktende.
function versetzungenFinden(klaenge) {
  const gilt = new Map();
  for (const k of klaenge) {
    for (const t of k.toene) {
      const ort = `${k.hand}${k.takt}/${t.stufe}`;
      const richtung = versetzung(t);
      const bisher = gilt.get(ort) ?? vorzeichenBei(t.stufe, stueck.takte[k.takt].v);
      t.zeichen = null;
      if (t.gebunden || richtung === bisher) continue;
      t.zeichen = richtung;
      gilt.set(ort, richtung);
    }
  }
}

// Pausen stehen dort, wo eine Hand gar nichts zu tun hat. ohnePause: Hier hat der Nutzer das
// Zeichen gelöscht, [[Takt, 1 für links, von, bis]]. Der Platz bleibt frei, gezeichnet wird nichts
function pausenFinden(klaenge, hand) {
  const eigene = klaenge.filter((k) => k.hand === hand);
  const ohne = (stueck.vorlage?.ohnePause || []).filter((o) => o[1] === (hand === "links" ? 1 : 0));
  const pausen = [];
  let nr = 0;
  stueck.takte.forEach((t, takt) => {
    let bis = 0;
    const luecke = (ab, ende, stumm = false) => {
      if (ende - ab < 0.1) return;
      const weg = !stumm && ohne.find(([nr, , von, bis]) => nr === takt && von < ende - FAST && bis > ab + FAST);
      if (weg) {
        luecke(ab, weg[2]);
        luecke(Math.max(ab, weg[2]), Math.min(ende, weg[3]), true);
        luecke(weg[3], ende);
      } else if (gleich(ende - ab, t.dauer)) pausen.push({ hand, takt, beginn: t.beginn, dauer: t.dauer, wert: 4, punkte: 0, ganz: true, stumm });
      else for (const p of zerlegen(ab, runden(ende - ab), true)) pausen.push({ hand, takt, beginn: runden(t.beginn + p.ab), dauer: p.dauer, wert: p.wert, punkte: p.punkte, stumm });
    };
    for (; nr < eigene.length && eigene[nr].takt === takt; nr++) {
      const ab = eigene[nr].beginn - t.beginn;
      luecke(bis, ab);
      bis = Math.max(bis, runden(ab + eigene[nr].dauer));
    }
    luecke(bis, t.dauer);
  });
  return pausen;
}

function pauseZeichnen({ wert, punkte }, x, versatz) {
  const y = LINIE_Y + versatz;
  let svg;
  if (wert >= 4) svg = `<rect x="${x - 6}" y="${y - 30}" width="12" height="5" fill="currentColor"/>`;
  else if (wert === 2) svg = `<rect x="${x - 6}" y="${y - 25}" width="12" height="5" fill="currentColor"/>`;
  else if (wert === 1) svg = `<path d="M${x - 2} ${y - 34}l5 8c-4 4-4 6 1 11c-6-2-8 2-3 7" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linejoin="round"/>`;
  else {
    const fahnen = Math.max(1, Math.round(Math.log2(0.5 / wert)) + 1);
    svg = `<path d="M${x + 4} ${y - 27}L${x} ${y - 10 + (fahnen - 1) * 8}" stroke="currentColor" stroke-width="1.300"/>`;
    for (let i = 0; i < fahnen; i++) {
      const [fx, fy] = [x + 4 - i * 2.2, y - 27 + i * 8];
      svg += `<circle cx="${fx - 7}" cy="${fy + 1}" r="2" fill="currentColor"/><path d="M${fx - 7} ${fy + 2.5}q4 2 7-2.500" fill="none" stroke="currentColor" stroke-width="1.300"/>`;
    }
  }
  if (punkte) svg += `<circle cx="${x + 10}" cy="${y - 25}" r="1.700" fill="currentColor"/>`;
  return svg;
}

// Achtel und kürzere Noten derselben Zählzeit bekommen einen gemeinsamen Balken
function balkenGruppen(klaenge) {
  const gruppen = [];
  const letzte = new Map();
  for (const k of klaenge) {
    const stimme = `${k.hand}${k.stimme}`;
    const takt = stueck.takte[k.takt];
    const schlag = Math.floor((k.beginn - takt.beginn) / zaehlzeit(takt) + FAST);
    const g = letzte.get(stimme);
    if (k.wert > 0.5) { letzte.delete(stimme); continue; }
    if (g && g.takt === k.takt && g.schlag === schlag && gleich(g.ende, k.beginn) && g.schluessel === k.schluessel) {
      g.klaenge.push(k);
      g.ende = runden(k.beginn + k.dauer);
    } else {
      const neu = { takt: k.takt, schlag, ende: runden(k.beginn + k.dauer), schluessel: k.schluessel, klaenge: [k] };
      letzte.set(stimme, neu);
      gruppen.push(neu);
    }
  }
  return gruppen.filter((g) => g.klaenge.length > 1).map((g) => g.klaenge);
}

// Triolen und Ähnliches: Welche Noten gehören unter eine gemeinsame Zahl?
function tupelGruppen(klaenge) {
  const gruppen = [];
  const offen = new Map();
  for (const k of klaenge) {
    const stimme = `${k.hand}${k.stimme}`;
    let g = offen.get(stimme);
    if (!k.tupel || (g && (g.zahl !== k.tupel || !gleich(g.ende, k.beginn)))) offen.delete(stimme);
    if (!k.tupel) continue;
    g = offen.get(stimme);
    if (!g) offen.set(stimme, (g = { zahl: k.tupel, klaenge: [], dauer: 0, ende: 0 }));
    g.klaenge.push(k);
    g.dauer += k.dauer;
    g.ende = runden(k.beginn + k.dauer);
    const teiler = g.zahl === 3 ? 0.5 : 1;
    if (g.klaenge.length > 1 && gleich(g.dauer / teiler, Math.round(g.dauer / teiler))) {
      gruppen.push(g);
      offen.delete(stimme);
    }
  }
  return gruppen;
}

// Notenköpfe, Hilfslinien, Punkte und Vorzeichen eines Klangs. k.y rechnet Stufen in Höhen um
function koepfeZeichnen(k) {
  const { unterste } = notenschluessel(k.schluessel);
  const stufen = k.toene.map((t) => t.stufe);
  const [tief, hoch] = [stufen[0], stufen[stufen.length - 1]];
  let svg = "";
  for (let s = unterste - 2; s >= tief; s -= 2) svg += linieZeichnen(k.x - 11, k.x + 11, k.y(s));
  for (let s = unterste + 10; s <= hoch; s += 2) svg += linieZeichnen(k.x - 11, k.x + 11, k.y(s));

  // Direkt benachbarte Töne passen nicht übereinander: Einer rückt auf die andere Seite des Halses
  const seite = k.halsHoch ? 11 : -11;
  const reihe = k.halsHoch ? k.toene : [...k.toene].reverse();
  reihe.forEach((t, i) => {
    const davor = reihe[i - 1];
    t.x = k.x + (davor && Math.abs(davor.stufe - t.stufe) <= 1 && davor.x === k.x ? seite : 0);
  });
  const leer = k.wert >= 2; // Halbe und Ganze sind innen hohl
  const rechts = Math.max(...k.toene.map((t) => t.x));
  for (const t of k.toene) {
    const y = k.y(t.stufe);
    svg += `<ellipse cx="${t.x}" cy="${y}" rx="${leer ? 5.6 : 6.2}" ry="${leer ? 3.5 : 4.3}" transform="rotate(-20 ${t.x} ${y})"
      fill="${leer ? "none" : "currentColor"}" stroke="currentColor" stroke-width="${leer ? 1.8 : 0}"/>`;
    // Punkt: um die Hälfte länger. Auf einer Linie rückt er in den Zwischenraum darüber.
    for (let i = 0; i < k.punkte; i++) {
      svg += `<circle cx="${rechts + 11 + i * 4.5}" cy="${y - ((t.stufe - unterste) % 2 === 0 ? 5 : 0)}" r="1.700" fill="currentColor"/>`;
    }
    if (t.zeichen !== null) svg += versetzungZeichnen(k.spalteX - 14 - t.zeichenPlatz * 8, y, t.zeichen);
  }
  return svg;
}

function halsZeichnen(k) {
  if (k.wert >= 4) return "";
  const fuss = k.y(k.toene[k.halsHoch ? 0 : k.toene.length - 1].stufe);
  let svg = `<line x1="${k.hx}" x2="${k.hx}" y1="${fuss}" y2="${k.ende}" stroke="currentColor" stroke-width="1.300"/>`;
  if (k.wert <= 0.5 && !k.balken) {
    const r = k.halsHoch ? 1 : -1;
    for (let i = 0; i < fahnenZahl(k); i++) {
      svg += `<path d="M${k.hx} ${k.ende + i * 7 * r}c1 ${7 * r} 9 ${8 * r} 6 ${19 * r}" fill="none" stroke="currentColor" stroke-width="2"/>`;
    }
  }
  return svg;
}

const fahnenZahl = (k) => Math.max(1, Math.round(Math.log2(0.5 / k.wert)) + 1);

// Legt die Halsrichtung und die Spitzen fest, bei Balken gemeinsam für die ganze Gruppe
function haelseLegen(klaenge, gruppen) {
  const richtung = (liste) => {
    if (liste[0].geteilt) return liste[0].stimme === 0;
    const { unterste } = notenschluessel(liste[0].schluessel);
    return mittelwert(liste.map((k) => (k.toene[0].stufe + k.toene[k.toene.length - 1].stufe) / 2)) < unterste + 4;
  };
  const spitze = (k) => k.y(k.toene[k.halsHoch ? k.toene.length - 1 : 0].stufe) + (k.halsHoch ? -32 : 32) + (k.wert < 0.25 ? (k.halsHoch ? -7 : 7) : 0);
  for (const k of klaenge) { k.balken = null; k.halsHoch = richtung([k]); }
  for (const g of gruppen) { const hoch = richtung(g); for (const k of g) { k.balken = g; k.halsHoch = hoch; } }
  for (const k of klaenge) k.ende = spitze(k);
}

function balkenLegen(gruppen) {
  for (const g of gruppen) {
    const [a, b] = [g[0], g[g.length - 1]];
    const steigung = Math.max(-9, Math.min(9, b.ende - a.ende)) / (b.hx - a.hx);
    const r = a.halsHoch ? 1 : -1;
    // Der Balken rückt so weit weg, dass kein Hals zu kurz wird
    const abstand = Math.min(...g.map((k) => (k.ende - (a.ende + steigung * (k.hx - a.hx))) * r));
    for (const k of g) k.ende = a.ende + steigung * (k.hx - a.hx) + (abstand + 4) * r;
  }
}

function balkenZeichnen(g) {
  const r = g[0].halsHoch ? 1 : -1;
  const [a, b] = [g[0], g[g.length - 1]];
  const hoehe = (x) => a.ende + ((b.ende - a.ende) * (x - a.hx)) / (b.hx - a.hx);
  const strich = (x1, x2, lage) => {
    const o = lage * 6 * r;
    return `<path d="M${x1} ${hoehe(x1) + o}L${x2} ${hoehe(x2) + o}v${4 * r}L${x1} ${hoehe(x1) + o + 4 * r}z" fill="currentColor"/>`;
  };
  let svg = strich(a.hx - 0.6, b.hx + 0.6, 0);
  for (let lage = 1; lage < 5; lage++) {
    for (let i = 0; i < g.length; i++) {
      if (fahnenZahl(g[i]) <= lage) continue;
      let j = i;
      while (j + 1 < g.length && fahnenZahl(g[j + 1]) > lage) j++;
      if (j > i) svg += strich(g[i].hx - 0.6, g[j].hx + 0.6, lage);
      else svg += i ? strich(g[i].hx - 8, g[i].hx + 0.6, lage) : strich(g[i].hx - 0.6, g[i].hx + 8, lage);
      i = j;
    }
  }
  return svg;
}

// Gleich viel Zeit ist überall gleich breit, beim Spielen wie beim Anhören. So läuft das Blatt
// immer gleich schnell. Wird es für sehr kurze Noten oder einen Tonartwechsel eng, rutscht das
// Folgende etwas nach rechts und holt den Abstand gleich danach wieder auf.
function spaltenLegen(klaenge, pausen, haende) {
  const zeiten = new Map();
  for (const teil of [...klaenge, ...pausen]) {
    const s = zeiten.get(teil.beginn) || { zeit: teil.beginn, takt: teil.takt, klaenge: [], wechsel: [] };
    if (teil.toene) s.klaenge.push(teil);
    zeiten.set(teil.beginn, s);
  }
  spalten = [...zeiten.values()].sort((a, b) => a.zeit - b.zeit);
  const schluessel = {};
  spalten.forEach((s, i) => {
    const davor = spalten[i - 1];
    s.dauer = (spalten[i + 1]?.zeit ?? blatt.ende) - s.zeit;
    s.neuerTakt = Boolean(davor && davor.takt !== s.takt);
    // Vorzeichen, die sich zu nahe kommen, stehen nebeneinander
    let plaetze = 0;
    let eng = s.neuerTakt; // sonst brauchen Vorzeichen nur Platz, wenn davor auf gleicher Höhe eine Note steht
    for (const hand of haende) {
      const belegt = [];
      const toene = s.klaenge.filter((k) => k.hand === hand).flatMap((k) => k.toene).filter((t) => t.zeichen !== null).sort((a, b) => b.stufe - a.stufe);
      for (const t of toene) {
        let platz = 0;
        while (belegt.some((b) => b.platz === platz && b.stufe - t.stufe < 6)) platz++;
        belegt.push({ platz, stufe: t.stufe });
        t.zeichenPlatz = platz;
        plaetze = Math.max(plaetze, platz + 1);
        eng ||= Boolean(davor?.klaenge.some((k) => k.hand === hand && k.toene.some((v) => Math.abs(v.stufe - t.stufe) < 4)));
      }
      const neu = s.klaenge.find((k) => k.hand === hand)?.schluessel;
      if (neu && schluessel[hand] && schluessel[hand] !== neu) s.wechsel.push({ hand, art: neu });
      if (neu) schluessel[hand] = neu;
    }
    const zeichen = plaetze && eng ? 4 + plaetze * 8 : 0;
    s.vorn = zeichen; // alles, was zwischen Taktstrich und Note steht
    if (!i) return;
    const [alt, jetzt] = [stueck.takte[davor.takt], stueck.takte[s.takt]];
    if (alt.zaehler !== jetzt.zaehler || alt.nenner !== jetzt.nenner) {
      s.taktart = -zeichen - 18;
      s.vorn += 22;
    }
    if (alt.v !== jetzt.v) {
      s.vorn += Math.abs(jetzt.v || alt.v) * 8.5 + 6;
      s.tonart = { x: -s.vorn - 4, alt: alt.v, neu: jetzt.v };
    }
    davor.doppelt = davor.klaenge.some((k) => k.x2) ? 12 : 0;
    davor.noetig = (s.neuerTakt ? 18 : 15) + davor.doppelt + s.vorn + (s.wechsel.length ? 24 : 0);
  });
  const mass = blatt.mass = spaltenMass();
  let verzug = 0; // so weit steht eine Note rechts von ihrem eigentlichen Platz
  let x = 0;
  spalten.forEach((s, i) => {
    const davor = spalten[i - 1];
    if (i) {
      const weg = Math.max(davor.noetig, davor.dauer * mass - verzug);
      verzug = Math.min(20, verzug + weg - davor.dauer * mass); // mehr wird nicht aufgeholt, sonst klebt alles aneinander
      x += weg;
    }
    s.x = x;
    if (!i) s.taktart = schluesselBreite + 14 - jetztX;
    else if (s.taktart !== undefined) s.taktart += x;
    if (s.tonart) s.tonart.x += x;
    const links = x - s.vorn;
    if (s.neuerTakt) s.strich = Math.max(links - 18, Math.min(links - 9, (davor.x + davor.doppelt + links) / 2));
  });
  return x + Math.max(24, spalten[spalten.length - 1].dauer * mass - verzug);
}

// So breit ist ein Viertel in diesem Lied: schmal bei ruhigen Liedern, breiter bei vielen kurzen Noten.
// Es zählen immer beide Hände, damit beim Umschalten der Hand möglichst alles an seinem Platz bleibt.
function spaltenMass() {
  const zeiten = [...new Set(stueckKlaenge.map((k) => k.beginn))].sort((a, b) => a - b);
  const gutZuLesen = zeiten.map((zeit, i) => {
    const dauer = (zeiten[i + 1] ?? blatt.ende) - zeit;
    return { dauer, platz: Math.max(17, Math.min(50, 2 + 60 * dauer)) };
  });
  const mitVorzeichen = spalten.slice(0, -1).map((s) => ({ dauer: s.dauer, platz: s.noetig }));
  const reicht = (teile, mass) => {
    let [verzug, eng] = [0, 0];
    for (const { dauer, platz } of teile) {
      verzug = Math.min(20, Math.max(0, verzug + platz - dauer * mass));
      if (verzug > 6) eng += dauer;
    }
    return eng < 0.03 * blatt.ende;
  };
  let mass = 50;
  while (mass < 150 && !(reicht(gutZuLesen, mass) && reicht(mitVorzeichen, mass))) mass += 4;
  return mass;
}

// ---------- Tonnamen über den Noten ----------
let notennamenAn = false;
const NAMENHOEHE = 11.5;
const mitNamen = () => notennamenAn && Boolean(modus?.startsWith("stueck-")); // nicht in der Vorschau beim Mitlesen

// Alles, was eine Hand gleichzeitig anschlägt, bekommt einen gemeinsamen Stapel, der höchste Ton
// oben. Weiter gehaltene Töne haben keinen Namen, sie werden ja nicht neu gespielt.
function namenSammeln(klaenge) {
  const stapel = new Map();
  for (const k of klaenge) {
    const ort = `${k.hand}${k.beginn}`;
    if (!stapel.has(ort)) stapel.set(ort, { klaenge: [], toene: new Map() });
    const s = stapel.get(ort);
    s.klaenge.push(k);
    for (const t of k.toene) if (!t.gebunden && !s.toene.get(t.midi)?.finger) s.toene.set(t.midi, t);
  }
  return [...stapel.values()].filter((s) => s.toene.size)
    .map((s) => ({ klaenge: s.klaenge, toene: [...s.toene.values()].sort((a, b) => a.midi - b.midi) }));
}

const obersteStelle = (k) => Math.min(k.y(k.toene[k.toene.length - 1].stufe) - 6, k.ende - (k.tupel && k.halsHoch ? 13 : 0));
const untersteStelle = (k) => Math.max(k.y(k.toene[0].stufe) + 6, k.ende + (k.tupel && !k.halsHoch ? 13 : 0));

// ---------- Fingersätze ----------
// Stehen sie in der Datei, sind sie immer zu sehen: rechts über den Noten, links darunter
const FINGERHOEHE = 10;
const fingerVon = (toene) => toene.filter((t) => t.finger);

// Höhe, Zeilenabstand und Platz für den Schlüssel gelten für alle Versionen und beide Hände
// gemeinsam. So bleibt beim Umschalten alles gleich groß und am selben Platz.
function blattMasse() {
  const fassungen = Object.values(stueck.fassungen);
  const haende = ["rechts", "links"].filter((hand) => fassungen.some((f) => f.klaenge.some((k) => k.hand === hand)));
  const { takte } = stueck;
  let [oben, unten, abstand, vorzeichen] = [22, LINIE_Y, 84, 0];
  for (const f of fassungen) {
    stueck.takte = f.takte;
    for (const k of f.klaenge) k.y = (stufe) => LINIE_Y - (stufe - notenschluessel(k.schluessel).unterste) * 5;
    haelseLegen(f.klaenge, balkenGruppen(f.klaenge));
    const rand = f.takte.map(() => ({ rechts: LINIE_Y, links: 22 }));
    for (const k of f.klaenge) {
      const hoehen = [k.y(k.toene[0].stufe) + 5, k.y(k.toene[k.toene.length - 1].stufe) - 5, k.ende];
      if (k.hand === haende[0]) oben = Math.min(oben, ...hoehen);
      if (k.hand === haende[haende.length - 1]) unten = Math.max(unten, ...hoehen);
      const r = rand[k.takt];
      if (k.hand === "rechts") r.rechts = Math.max(r.rechts, ...hoehen);
      else r.links = Math.min(r.links, ...hoehen);
    }
    for (const { klaenge, toene } of namenSammeln(f.klaenge)) {
      const [k] = klaenge;
      const finger = fingerVon(toene).length * FINGERHOEHE;
      const namen = mitNamen() ? toene.length * NAMENHOEHE : 0;
      const darueber = namen + (k.hand === "rechts" ? finger : 0);
      if (darueber) {
        const hoch = Math.min(22, ...klaenge.map(obersteStelle)) - 6 - darueber;
        if (k.hand === haende[0]) oben = Math.min(oben, hoch);
        if (k.hand === "links") rand[k.takt].links = Math.min(rand[k.takt].links, hoch);
      }
      if (k.hand === "links" && finger) unten = Math.max(unten, Math.max(LINIE_Y, ...klaenge.map(untersteStelle)) + 5 + finger);
    }
    for (const r of rand) abstand = Math.max(abstand, r.rechts - r.links + 4);
    for (const t of f.takte) vorzeichen = Math.max(vorzeichen, Math.abs(t.v));
  }
  stueck.takte = takte;
  const versatz = { rechts: 0, links: haende.length === 2 ? abstand : 0 };
  const letzter = versatz[haende[haende.length - 1]];
  const kopf = Math.min(-8, oben - 6);
  return {
    versatz, kopf,
    hoehe: Math.max(LINIE_Y + letzter + (haende.length === 2 ? 16 : 30), unten + letzter + 6) - kopf,
    jetztX: 42 + vorzeichen * 8.5 + 46, // nach dem Schlüssel noch Platz für Taktangabe und Vorzeichen
  };
}

// laenge: nur für die Vorschau. Dann ist das Bild so breit und zeigt den Anfang am Stück
function notenblattZeichnen(bild = $("system"), laenge = 0) {
  const haende = stueckHand === "beide" ? ["rechts", "links"] : [stueckHand];
  const klaenge = stueckKlaenge.filter((k) => haende.includes(k.hand));
  const pausen = haende.flatMap((hand) => pausenFinden(klaenge, hand));
  const gruppen = balkenGruppen(klaenge);
  const stelle = bereichWahl ? zeitImBand(ansicht) : null; // das Blatt bleibt dort stehen
  blatt = { haende, ende: liedEnde() };

  // Zwei Stimmen einer Hand, deren Köpfe sich überdecken würden
  const erste = new Map();
  for (const k of klaenge) {
    const ort = `${k.hand}${k.beginn}`;
    const andere = erste.get(ort);
    k.x2 = Boolean(andere && k.stimme && andere.toene.some((a) => k.toene.some((b) =>
      Math.abs(a.stufe - b.stufe) === 1 || (a.stufe === b.stufe && (a.wert >= 2) !== (k.wert >= 2)))));
    if (!andere) erste.set(ort, k);
  }

  const { versatz, kopf, hoehe, jetztX: platz } = stueck.masse ||= blattMasse();
  jetztX = platz;
  for (const k of klaenge) {
    const { unterste } = notenschluessel(k.schluessel);
    k.y = (stufe) => LINIE_Y + versatz[k.hand] - (stufe - unterste) * 5;
  }
  haelseLegen(klaenge, gruppen);
  const ersteLinie = 22 + versatz[haende[0]];
  const letzteLinie = LINIE_Y + versatz[haende[haende.length - 1]];

  const ersteLinieVon = (k) => 22 + versatz[k.hand];

  versetzungenFinden(klaenge);
  schluesselBreite = 42 + Math.max(...stueck.takte.map((t) => Math.abs(t.v))) * 8.5;
  const breiteBand = spaltenLegen(klaenge, pausen, haende);
  const breite = laenge ? Math.min(laenge, jetztX + breiteBand + 8) : blattBreite(hoehe);

  const spalteBei = new Map(spalten.map((s) => [s.zeit, s]));
  for (const k of klaenge) {
    k.spalteX = spalteBei.get(k.beginn).x;
    k.x = k.spalteX + (k.x2 ? 12 : 0);
    k.hx = k.x + (k.halsHoch ? 5.6 : -5.6);
  }
  balkenLegen(gruppen);
  for (const s of schritte) s.x = spalteBei.get(s.beginn).x;

  // Jeder Schritt ist eine Gruppe, die sich färben lässt. Was dazwischen steht, etwa Pausen
  // und gebundene Noten, gehört zum Schritt davor.
  const inhalt = schritte.map(() => "");
  const neutral = stueck.takte.map(() => "");
  let nr = -1;
  const schrittVor = (zeit) => {
    if (nr >= 0 && schritte[nr].beginn > zeit + FAST) nr = -1;
    while (nr + 1 < schritte.length && schritte[nr + 1].beginn <= zeit + FAST) nr++;
    return nr;
  };
  const dazu = (teil, svg) => {
    const ziel = schrittVor(teil.beginn);
    if (ziel < 0) neutral[teil.takt] += svg;
    else inhalt[ziel] += svg;
  };
  const namenOben = new Map(); // so weit hinauf reichen die Namen, das Fragezeichen kommt darüber
  for (const { klaenge: gleichzeitig, toene } of namenSammeln(klaenge)) {
    const [k] = gleichzeitig;
    const finger = fingerVon(toene);
    const rechts = k.hand === "rechts";
    let y = Math.min(ersteLinieVon(k), ...gleichzeitig.map(obersteStelle)) - 5;
    if (finger.length) {
      const tiefster = Math.max(LINIE_Y + versatz[k.hand], ...gleichzeitig.map(untersteStelle)) + 2 + finger.length * FINGERHOEHE;
      dazu(k, finger.map((t, i) => `<text class="finger" x="${k.spalteX}" y="${(rechts ? y : tiefster) - i * FINGERHOEHE}" text-anchor="middle" font-size="10.500" font-weight="600" fill="currentColor">${t.finger}</text>`).join(""));
      if (rechts) y -= finger.length * FINGERHOEHE;
    }
    const namen = mitNamen() && !laenge ? toene : [];
    dazu(k, namen.map((t, i) => `<text class="tonname" x="${k.spalteX}" y="${y - i * NAMENHOEHE}" text-anchor="middle" font-size="11.500" font-weight="700" fill="currentColor">${tonNamen([t])}</text>`).join(""));
    if (namen.length || (rechts && finger.length)) for (const g of gleichzeitig) namenOben.set(g, y - namen.length * NAMENHOEHE + 4);
  }
  const enden = new Map();
  for (const [i, k] of klaenge.entries()) {
    dazu(k, `<g class="klang ${k.hand}" data-klang="${i}">${koepfeZeichnen(k)}${halsZeichnen(k)}</g>`);
    if (k.toene.some((t) => t.unsicher && !t.gebunden)) {
      const y = Math.min(ersteLinieVon(k), k.y(k.toene[k.toene.length - 1].stufe) - 6, k.ende, namenOben.get(k) ?? Infinity) - 4;
      dazu(k, `<text x="${k.x}" y="${y}" text-anchor="middle" font-size="13" font-weight="700" fill="#b86e00">?</text>`);
    }
    for (const t of k.toene) {
      const davor = t.gebunden && enden.get(`${k.hand}${t.midi}/${k.beginn}`);
      if (davor) {
        const unter = k.halsHoch ? 1 : -1;
        const y = k.y(t.stufe) + 7 * unter;
        const [von, bis] = [davor.x + 4, k.x - 4];
        dazu(k, `<path d="M${von} ${y}Q${(von + bis) / 2} ${y + 9 * unter} ${bis} ${y}Q${(von + bis) / 2} ${y + 6.5 * unter} ${von} ${y}" fill="currentColor"/>`);
      }
      enden.set(`${k.hand}${t.midi}/${runden(k.beginn + k.dauer)}`, k);
    }
  }
  for (const g of gruppen) dazu(g[g.length - 1], balkenZeichnen(g));
  for (const { zahl, klaenge: g } of tupelGruppen(klaenge)) {
    const [a, b] = [g[0], g[g.length - 1]];
    const y = a.halsHoch ? Math.min(...g.map((k) => k.ende)) - 3 : Math.max(...g.map((k) => k.ende)) + 11;
    dazu(b, `<text x="${(a.hx + b.hx) / 2}" y="${y}" text-anchor="middle" font-size="11" font-weight="700" font-style="italic" fill="currentColor">${zahl}</text>`);
  }
  blatt.pausen = pausen.filter((p) => !p.stumm); // zum Antippen in korrektur.js
  for (const p of blatt.pausen) {
    p.x = spalteBei.get(p.beginn).x;
    p.y = LINIE_Y + versatz[p.hand] - (p.wert >= 4 ? 27.5 : p.wert === 2 ? 22.5 : 20); // die Mitte des Zeichens
    dazu(p, pauseZeichnen(p, p.x, versatz[p.hand]));
  }

  // Taktstriche und alles, was im Lied wechselt
  const ziffern = (x, { zaehler, nenner }) => haende.map((hand) => [[zaehler, LINIE_Y - 20], [nenner, LINIE_Y]].map(([zahl, y]) =>
    `<text x="${x}" y="${y + versatz[hand]}" text-anchor="middle" font-size="29" font-weight="700" font-family="'Times New Roman', Times, serif"${zahl > 9 ? ' textLength="16" lengthAdjust="spacingAndGlyphs"' : ""} fill="${DUNKEL}">${zahl}</text>`).join("")).join("");
  spalten.forEach((s) => {
    let svg = "";
    if (s.strich !== undefined) svg += `<line x1="${s.strich}" x2="${s.strich}" y1="${ersteLinie}" y2="${letzteLinie}" stroke="${GRAU}"/>`;
    for (const { hand, art } of s.wechsel) if (s !== spalten[0]) svg += schluesselZeichnen(art, (s.strich ?? s.x - 16 - (s.klaenge.some((k) => k.toene.some((t) => t.zeichen !== null)) ? 12 : 0)) - 24, versatz[hand] + 6, 0.72);
    if (s.tonart) {
      for (const hand of haende) svg += tonartZeichen(s.tonart.neu || s.tonart.alt, schluesselBei(hand, s.zeit), s.tonart.x, versatz[hand], !s.tonart.neu);
    }
    if (s.taktart !== undefined) svg += ziffern(s.taktart, stueck.takte[s.takt]);
    neutral[s.takt] += svg;
  });
  neutral[neutral.length - 1] += `<path d="M${breiteBand - 5} ${ersteLinie}V${letzteLinie}" stroke="${DUNKEL}"/><path d="M${breiteBand} ${ersteLinie}V${letzteLinie}" stroke="${DUNKEL}" stroke-width="3"/>`;

  // Nach Takten gebündelt, damit immer nur die sichtbaren gezeichnet werden müssen
  const jeTakt = stueck.takte.map((_, i) => `<g class="takt" color="${DUNKEL}">${neutral[i]}`);
  schritte.forEach((s, i) => { jeTakt[s.takt] += `<g class="schritt" data-nr="${i}">${inhalt[i]}</g>`; });
  bild.setAttribute("viewBox", `0 ${kopf} ${breite} ${hoehe}`);
  bild.setAttribute("aria-label", `Noten von ${stueck.lied?.titel || stueck.titel}`);
  // Bei nur einer Hand reicht die Markierung nicht über die leere andere Zeile
  const markeOben = haende[0] === "links" ? Math.max(kopf + 2, ersteLinie - 50) : kopf + 2;
  const markeUnten = haende[haende.length - 1] === "rechts" ? Math.min(kopf + hoehe - 2, letzteLinie + 50) : kopf + hoehe - 2;
  bild.innerHTML = `<linearGradient id="verlauf"><stop class="blattgrund"/><stop offset="1" class="blattgrund" stop-opacity="0"/></linearGradient>
    <rect x="${jetztX - 14}" y="${markeOben}" width="28" height="${markeUnten - markeOben}" rx="6" id="marke"/>
    <path id="jetztlinie" d="M${jetztX} ${markeOben}V${markeUnten}"/>
    <g id="linien">${notenlinien(haende, versatz, breite)}</g><g id="laufband"><g id="auswahlband"></g>${jeTakt.map((t) => `${t}</g>`).join("")}<g id="griffe"></g></g>
    <g id="notenkopf"></g><path d="M.5 ${ersteLinie}V${letzteLinie}" stroke="${GRAU}"/>`;
  blattHoehe = { oben: ersteLinie - 8, unten: letzteLinie + 8 };
  Object.assign(blatt, {
    klaenge: klaenge.map((k) => ({ beginn: k.beginn, ende: k.beginn + k.dauer })),
    klangbilder: [], // in derselben Reihenfolge, siehe unten
    breiteBand, versatz, kopf, hoehe, breite, gezeigt: null, kopfzeile: "",
    takte: [...bild.querySelectorAll(".takt")],
    // Wo jeder Takt beginnt
    anfang: taktAnfaenge(),
    schritte: [...bild.querySelectorAll(".schritt")],
  });
  for (const g of bild.querySelectorAll(".klang")) blatt.klangbilder[g.dataset.klang] = g;
  notenFaerben();
  auswahlZeichnen();
  laufbandSetzen(stelle === null ? undefined : stelleImBand(stelle));
  if (!laenge) fallEinrichten();
}

// So breit ist der Ausschnitt, damit er das Bild genau ausfüllt
const blattBreite = (hoehe) => Math.max(155 + jetztX, (hoehe * $("system").clientWidth) / ($("system").clientHeight || 1));

const notenlinien = (haende, versatz, breite) => haende.map((hand) =>
  [0, 1, 2, 3, 4].map((i) => linieZeichnen(0, breite, LINIE_Y + versatz[hand] - i * 10)).join("")).join("");

// Nach dem Drehen oder wenn sich der Platz ändert: Nur der Ausschnitt ist neu, die Noten bleiben
function blattAnpassen() {
  if (!$("system").clientHeight) return;
  const breite = blattBreite(blatt.hoehe);
  if (breite === blatt.breite) return;
  blatt.breite = breite;
  $("system").setAttribute("viewBox", `0 ${blatt.kopf} ${breite} ${blatt.hoehe}`);
  $("linien").innerHTML = notenlinien(blatt.haende, blatt.versatz, breite);
  takteZeigen(ansicht, ansicht);
  auswahlZeichnen(); // die Griffe sollen für den Finger gleich groß bleiben
}

function taktAnfaenge() {
  const liste = [];
  for (const s of spalten) liste[s.takt] ??= s.x;
  for (let i = 0; i < stueck.takte.length; i++) liste[i] ??= liste[i - 1] ?? 0;
  return liste;
}

// Der Schlüssel, der für eine Hand ab einem Zeitpunkt gilt
function schluesselBei(hand, zeit) {
  let art = null;
  for (const k of stueckKlaenge) {
    if (k.hand !== hand) continue;
    if (art && k.beginn > zeit + FAST) break;
    art = k.schluessel;
  }
  return art || (hand === "links" ? "F" : "G");
}

// Schlüssel und Vorzeichen ganz links, passend zu der Stelle, die gerade zu sehen ist
function notenkopfZeichnen(x) {
  let spalte = spalten[0];
  for (const s of spalten) { if (s.x > x + 1) break; spalte = s; }
  const { v } = stueck.takte[spalte.takt];
  const arten = blatt.haende.map((hand) => spalte[`schluessel-${hand}`] ||= schluesselBei(hand, spalte.zeit));
  const kennung = `${v}${arten}`;
  if (kennung === blatt.kopfzeile) return;
  blatt.kopfzeile = kennung;
  let svg = `<rect x="-40" y="${blatt.kopf - 10}" width="${schluesselBreite + 40}" height="${blatt.hoehe + 20}" class="blattgrund"/>
    <rect x="${schluesselBreite - 0.5}" y="${blatt.kopf - 10}" width="6.500" height="${blatt.hoehe + 20}" fill="url(#verlauf)"/>`; // Noten laufen weich aus statt abgeschnitten
  blatt.haende.forEach((hand, i) => {
    for (let l = 0; l < 5; l++) svg += linieZeichnen(0, schluesselBreite + 6, LINIE_Y + blatt.versatz[hand] - l * 10);
    svg += schluesselZeichnen(arten[i], 8, blatt.versatz[hand]) + tonartZeichen(v, arten[i], 43, blatt.versatz[hand]);
  });
  $("notenkopf").innerHTML = `<g color="${DUNKEL}">${svg}</g>`;
}

function notenFaerben() {
  const { erster, letzter } = grenzen();
  blatt.schritte.forEach((g, i) => {
    g.setAttribute("class", `schritt ${schritte[i].art || ""}${i < erster || i > letzter ? " draussen" : ""}`);
  });
  fallFolgen();
}

function laufbandSetzen(x = schritte[schrittNr].x) {
  takteZeigen(Math.min(x, ansicht), Math.max(x, ansicht));
  ansicht = x;
  $("laufband").style.transform = `translateX(${jetztX - x}px)`;
  notenkopfZeichnen(x);
  $("system").classList.toggle("daneben", Boolean(schritte[schrittNr].fehler)); // rot, bis es stimmt
  fallFolgen();
}

// Lange Lieder: Nur die Takte in der Nähe werden gezeichnet, sonst ruckelt es
function takteZeigen(von, bis) {
  if (bis - von > 4 * blatt.breite) von = bis = null;
  const sichtbar = (i) => von === null
    || (blatt.anfang[i] < bis + blatt.breite + 60 && (blatt.anfang[i + 1] ?? Infinity) > von - blatt.breite);
  blatt.takte.forEach((g, i) => {
    const da = sichtbar(i);
    if (g.da === da) return;
    g.da = da;
    g.style.display = da ? "" : "none";
  });
}

// Der ausgewählte Bereich mit einem Griff an jedem Ende
function auswahlZeichnen() {
  if (korrektur) return korrekturMarkieren();
  $("bereich-an").setAttribute("aria-pressed", wiederholung !== null && !stelleLaeuft());
  if (!wiederholung) {
    $("auswahlband").innerHTML = $("griffe").innerHTML = "";
    return;
  }
  const { erster, letzter } = grenzen();
  const { oben, unten } = blattHoehe;
  const links = schritte[erster].x - 13;
  const rechts = schritte[letzter].x + 13;
  $("auswahlband").innerHTML = `<rect x="${links}" y="${oben}" width="${rechts - links}" height="${unten - oben}" fill="#1a6fc9" opacity=".12"/>`;
  // Die unsichtbaren Flächen sind größer als die Griffe, damit man sie mit dem Finger trifft
  const breite = 46 * einheitJePixel();
  const mitte = (oben + unten) / 2;
  const griff = (ende, x, r) => `<g class="griff" data-ende="${ende}">
    <rect x="${r < 0 ? x + 9 - breite : x - 9}" y="${blatt.kopf}" width="${breite}" height="${blatt.hoehe}" fill="transparent"/>
    <path d="M${x} ${oben}V${unten}" stroke="#1a6fc9" stroke-width="2.500"/>
    <circle cx="${x}" cy="${mitte}" r="8" fill="#1a6fc9"/>
    <path d="M${x - 1.5 * r} ${mitte - 3}l${3 * r} 3l${-3 * r} 3" fill="none" stroke="#fff" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  $("griffe").innerHTML = griff("von", links, -1) + griff("bis", rechts, 1);
}

