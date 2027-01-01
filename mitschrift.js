"use strict";

// ---------- Aus Gehörtem und Gesehenem wird ein Lied ----------
// Schritt 1: Bild und Ton zusammenführen -> Töne { midi, von, bis, hand, sicher } in Sekunden
// Schritt 2: Schläge finden und die Töne darauf einrasten -> Zeiten in Vierteln
// Schritt 3: Takt, Tonart und Hände bestimmen und Noten schreiben

// ---------- 1. Bild und Ton ----------
// Fallen im Video Balken auf die Tastatur, sind sie am genauesten: Dann zählen nur sie, und der Ton
// prüft, ob sie passen. Sonst ist der Ton die Grundlage. Wo die Tasten zu sehen sind, sagt das Bild,
// welche gedrückt werden, und der Ton bestätigt das und liefert den genauen Zeitpunkt.
function zusammenfuehren(gehoert, gesehen) {
  const ohren = gehoerteToene(gehoert);
  const ausBalken = balkenPruefen(ohren, gesehen, gehoert);
  if (ausBalken) return ausBalken;
  const augen = gesehen ? geseheneToene(gesehen) : [];
  const nurTon = () => ({ toene: haendeRaten(ohren.map((t) => ({ ...t }))), quelle: "ton" });
  if (augen.length < 8) return nurTon();

  const beste = versatzFinden(ohren, augen, gesehen.genau);
  // Leuchtet im Bild etwas anderes, als zu hören ist, zählt nur der Ton
  if (!beste.passt) return nurTon();
  const { versatz } = beste;

  // Zeiten, in denen die Tastatur zu sehen war
  const sichtbar = [];
  for (let i = 0; i < gesehen.zahl; i++) {
    if (!gesehen.da[i]) continue;
    const zeit = gesehen.zeiten[i] + versatz;
    const letzte = sichtbar[sichtbar.length - 1];
    if (letzte && zeit - letzte.bis < 0.5) letzte.bis = zeit;
    else sichtbar.push({ von: zeit, bis: zeit });
  }
  const [tief, hoch] = [gesehen.tasten[0].ton, gesehen.tasten[gesehen.tasten.length - 1].ton].map((t) => t + beste.oktave);
  const zuSehen = (t) => t.midi >= tief && t.midi <= hoch && sichtbar.some((s) => t.von > s.von + 0.05 && t.von < s.bis - 0.05);

  const benutzt = new Set();
  const toene = [];
  for (const a of augen) {
    const t = { midi: a.midi + beste.oktave, von: a.von + versatz, bis: a.bis + versatz, farbe: a.farbe, sicher: true };
    if (t.midi < 21 || t.midi > 108) continue;
    const passend = ohren.filter((o) => o.midi === t.midi && o.von > t.von - 0.12 && o.von < t.bis - 0.04 && !benutzt.has(o));
    const anfang = passend.filter((o) => Math.abs(o.von - t.von) < 0.12).sort((x, y) => Math.abs(x.von - t.von) - Math.abs(y.von - t.von))[0];
    if (anfang) {
      benutzt.add(anfang);
      t.von = anfang.von;
    } else {
      if (a.offen) { // Beim Einblenden schon gedrückt: Der Anschlag war vorher zu hören
        const vorher = ohren.find((o) => o.midi === t.midi && o.von < t.von && o.bis > t.von - 0.1);
        if (vorher) { vorher.bis = Math.max(vorher.bis, t.bis); continue; }
      }
      const spitze = anschlagBei(gehoert, t.midi, t.von);
      if (spitze.kraft >= 0.2) t.von = spitze.zeit;
      else t.sicher = klangBei(gehoert, t.midi, t.von) >= 0.25;
    }
    // Leuchtet die Taste durch, obwohl sie noch einmal angeschlagen wird, hört man es
    const nochmal = passend.filter((o) => o !== anfang && o.sicher && o.von > t.von + 0.1);
    let laufend = t;
    toene.push(t);
    for (const o of nochmal) {
      benutzt.add(o);
      const neu = { ...t, von: o.von, bis: laufend.bis };
      laufend.bis = o.von;
      toene.push(neu);
      laufend = neu;
    }
  }
  for (const o of ohren) if (!benutzt.has(o) && !zuSehen(o)) toene.push({ ...o });
  toene.sort((a, b) => a.von - b.von || a.midi - b.midi);
  return { toene: haendeNachFarbe(toene) || haendeRaten(toene), quelle: "beides" };
}

// Bild und Ton laufen nicht ganz gleichzeitig ein. Außerdem ist bei kürzeren Tastaturen die
// Oktave geraten. Gesucht ist die Verschiebung, bei der am meisten zusammenpasst.
// Ergebnis: { oktave, versatz, passt }. passt: false, wenn zu wenig übereinstimmt
// luecken: Fehlt ein Teil vom Ton, ist das kein Grund, dem Bild nicht zu glauben
function versatzFinden(ohren, augen, genau, luecken = false) {
  const nachTon = new Map();
  for (const t of ohren) nachTon.set(t.midi, [...(nachTon.get(t.midi) || []), t.von]);
  const FACH = 0.03;
  const ganze = augen.filter((a) => !a.offen);
  let beste = null;
  for (const oktave of genau ? [0] : [0, 12, -12, 24, -24]) {
    const faecher = new Map();
    for (const a of ganze) {
      for (const von of nachTon.get(a.midi + oktave) || []) {
        const d = von - a.von;
        if (Math.abs(d) < 1) faecher.set(Math.round(d / FACH), (faecher.get(Math.round(d / FACH)) || 0) + 1);
      }
    }
    for (const [f, n] of faecher) {
      const treffer = n + (faecher.get(f - 1) || 0) + (faecher.get(f + 1) || 0);
      const wert = treffer - 0.01 * Math.abs(f);
      if (!beste || wert > beste.wert) beste = { wert, treffer, oktave, versatz: f * FACH };
    }
  }
  if (!beste) return { oktave: 0, versatz: 0, passt: false };
  const passt = beste.treffer >= 0.4 * (luecken ? Math.max(8, Math.min(ganze.length, ohren.length)) : ganze.length);
  const abweichung = ganze.flatMap((a) => (nachTon.get(a.midi + beste.oktave) || []).map((von) => von - a.von - beste.versatz))
    .filter((d) => Math.abs(d) < 0.07).sort((a, b) => a - b);
  return { oktave: beste.oktave, versatz: beste.versatz + (abweichung[abweichung.length >> 1] || 0), passt };
}

// Die Balken gelten, wenn sie zum Ton passen oder ganz eindeutig sind. Der Ton füllt nur auf, was davor und danach kam
function balkenPruefen(ohren, gesehen, gehoert) {
  const teile = [];
  const balken = (gesehen?.balken || []).filter((b) => b.toene.length >= 8);
  const tasten = balken.length ? geseheneToene(gesehen) : [];
  for (const b of balken) {
    b.toene = mitTastenAbgleichen(b, tasten);
    const v = versatzFinden(ohren, b.toene, gesehen.genau, true);
    if (!v.passt) {
      if (b.guete < 0.3 || b.toene.length < 30) continue;
      v.versatz = 0; // Der Ton ist zu schlecht zum Vergleichen, die Balken sind aber eindeutig
    }
    teile.push({
      von: b.von + v.versatz, bis: b.bis + v.versatz,
      toene: b.toene.map((t) => ({ ...t, midi: t.midi + v.oktave, von: t.von + v.versatz, bis: t.bis + v.versatz, sicher: true })),
    });
  }
  if (!teile.length) return null;
  // Zum Schluss wird das Bild oft unscharf ausgeblendet: Was danach blass erscheint, muss genau zu hören sein
  const klar = teile.flatMap((t) => t.toene).filter((t) => !t.blass);
  const schluss = Math.max(...klar.map((t) => t.von));
  const zuHoeren = (t) => (t.von > schluss ? ohren.some((o) => o.midi === t.midi && Math.abs(o.von - t.von) < 0.08)
    : klangBei(gehoert, t.midi, t.von) >= 0.15);
  const toene = teile.flatMap((t) => t.toene).filter((t) => t.midi >= 21 && t.midi <= 108)
    .filter((t) => !t.blass || zuHoeren(t));
  for (const o of ohren) {
    if (teile.some((t) => o.von > t.von - 0.1 && o.von < t.bis + 0.1)) continue;
    if (toene.some((t) => t.midi === o.midi && Math.abs(t.von - o.von) < 0.15)) continue;
    toene.push({ ...o });
  }
  toene.sort((a, b) => a.von - b.von || a.midi - b.midi);
  return { toene: haendeNachFarbe(toene) || haendeRaten(toene), quelle: "balken" };
}

// Liegen Balken von Nachbartasten übereinander, sind sie schwer zu trennen. Leuchten im Video auch
// die Tasten auf, entscheiden sie. Tun sie das nicht zuverlässig, bleiben die Balken, wie sie sind
function mitTastenAbgleichen({ toene, von, bis }, tasten) {
  const nah = (t, liste) => liste.find((x) => x.midi === t.midi && Math.abs(x.von - t.von) < 0.15);
  const inZeit = tasten.filter((t) => !t.offen && t.von > von && t.von < bis);
  const paare = toene.map((t) => [t, nah(t, inZeit)]).filter(([, x]) => x);
  if (paare.length < 0.9 * toene.length || paare.length < 0.8 * inZeit.length) return toene;
  const spaeter = paare.map(([t, x]) => x.von - t.von).sort((a, b) => a - b)[paare.length >> 1];
  const erste = Math.min(...inZeit.map((t) => t.von));
  const letzte = Math.max(...inZeit.map((t) => t.bis));
  const bleibt = toene.filter((t) => t.von < erste - 0.2 || t.von > letzte || nah(t, inZeit)
    || toene.some((x) => x !== t && x.midi === t.midi && Math.abs(x.bis - t.von) < 0.15)); // gleich noch einmal: Die Taste leuchtet durch
  const dazu = inZeit.filter((x) => !toene.some((t) => t.midi === x.midi && x.von > t.von - 0.15 && x.von < t.bis + 0.05));
  return [...bleibt, ...dazu.map((x) => ({ ...x, von: x.von - spaeter, bis: x.bis - spaeter }))].sort((a, b) => a.von - b.von || a.midi - b.midi);
}

function zeileBei({ zahl, zeiten }, zeit) {
  let [a, b] = [0, zahl - 1];
  while (a < b) { const m = (a + b) >> 1; if (zeiten[m] < zeit) a = m + 1; else b = m; }
  return a;
}
function anschlagBei(gehoert, midi, zeit) {
  const mitte = zeileBei(gehoert, zeit);
  let beste = { kraft: 0, zeit };
  for (let z = Math.max(0, mitte - 7); z <= Math.min(gehoert.zahl - 1, mitte + 7); z++) {
    const kraft = gehoert.anschlag[z * TASTEN + midi - 21];
    if (kraft > beste.kraft) beste = { kraft, zeit: gehoert.zeiten[z] };
  }
  return beste;
}
function klangBei(gehoert, midi, zeit) {
  const ab = zeileBei(gehoert, zeit);
  let hoechster = 0;
  for (let z = ab; z < Math.min(gehoert.zahl, ab + 14); z++) hoechster = Math.max(hoechster, gehoert.klang[z * TASTEN + midi - 21]);
  return hoechster;
}

// Mit Pedal klingt ein Ton weiter, obwohl die Taste längst losgelassen ist. Im Bild sieht man das nicht,
// im Ton schon: t.klingt ist der Zeitpunkt, bis zu dem er zu hören ist. Danach richtet sich der Notenwert
function nachklangMessen(toene, gehoert) {
  const { zahl, zeiten, klang } = gehoert;
  const RUHE = 8; // so viele Zeilen still, dann ist der Ton zu Ende (knapp 0,1 Sekunden)
  const AUSKLANG = 0.25; // so lange ist ein Ton noch zu hören, nachdem er abgedämpft wurde
  const naechster = new Map(); // wann wird dieselbe Taste wieder angeschlagen?
  for (const t of [...toene].sort((a, b) => b.von - a.von)) {
    const ende = naechster.get(t.midi) ?? Infinity;
    naechster.set(t.midi, t.von);
    const staerke = klangBei(gehoert, t.midi, t.von);
    if (staerke < 0.35) continue; // kaum zu hören, da zählt nur das Bild
    const grenze = Math.max(0.25, 0.4 * staerke);
    let still = 0;
    let letzte = t.von;
    for (let z = zeileBei(gehoert, t.von + 0.05); z < zahl && zeiten[z] < ende && still < RUHE; z++) {
      if (klang[z * TASTEN + t.midi - 21] >= grenze) { still = 0; letzte = zeiten[z]; } else still++;
    }
    if (letzte - AUSKLANG > t.bis + 0.15) t.klingt = letzte - AUSKLANG;
  }
  return toene;
}

// ---------- Selbstprüfung ----------
// Strophen und Begleitmuster kommen meist mehrmals vor. Die gleichen Stellen stimmen darüber ab,
// ob ein unsicherer Ton echt ist und ob einer überhört wurde. Danach zählt, ob ein Ton zum Akkord
// und zur Tonart passt. Töne, die im Bild zu sehen waren, bleiben immer unverändert.
function selbstPruefen(toene, quelle, gehoert) {
  if (toene.length < 16) return toene;
  let liste = wiederholungenPruefen(toene, quelle, gehoert);
  liste = harmoniePruefen(liste);
  return liste.sort((a, b) => a.von - b.von || a.midi - b.midi);
}

function wiederholungenPruefen(toene, quelle, gehoert) {
  const { griffe, schlaege } = schlaegeAuswerten(toene);
  // Je Schlag: Platz und Tonhöhe -> Ton
  const zahl = Math.ceil(griffe[griffe.length - 1].platz) + 1;
  const inhalt = Array.from({ length: zahl }, () => new Map());
  for (const g of griffe) {
    const s = Math.floor(g.platz + FAST);
    for (const t of g.toene) inhalt[s].set(`${Math.round((g.platz - s) * 24)}/${t.midi}`, t);
  }
  // Ähnlichkeit zweier Schläge, zusammen mit den Schlägen davor und danach
  const RUND = 4;
  const gemeinsam = (a, b) => { let n = 0; for (const k of inhalt[a].keys()) if (inhalt[b].has(k)) n++; return n; };
  const gleiche = inhalt.map(() => []);
  for (let d = 2; d < zahl; d++) {
    const n = zahl - d;
    const [schnitt, summe] = [new Float32Array(n + 1), new Float32Array(n + 1)];
    for (let s = 0; s < n; s++) {
      schnitt[s + 1] = schnitt[s] + gemeinsam(s, s + d);
      summe[s + 1] = summe[s] + (inhalt[s].size + inhalt[s + d].size) / 2;
    }
    for (let s = 0; s < n; s++) {
      const [von, bis] = [Math.max(0, s - RUND), Math.min(n, s + RUND + 1)];
      const menge = summe[bis] - summe[von];
      if (bis - von < RUND + 1 || menge < 8) continue;
      const wert = (schnitt[bis] - schnitt[von]) / menge;
      if (wert < 0.55) continue;
      gleiche[s].push({ s: s + d, wert });
      gleiche[s + d].push({ s, wert });
    }
  }

  const weg = new Set();
  const neu = [];
  // Derselbe Hörfehler kann in jeder Strophe vorkommen: Bestätigen dürfen nur sicher gehörte Töne
  const klar = new Set(toene.filter((t) => t.sicher));
  inhalt.forEach((hier, s) => {
    const andere = gleiche[s].sort((a, b) => b.wert - a.wert).slice(0, 7).map((x) => inhalt[x.s]);
    if (!andere.length) return;
    for (const [k, t] of hier) {
      if (t.farbe) continue;
      const dafuer = andere.filter((m) => m.has(k)).length / andere.length;
      const klare = andere.filter((m) => klar.has(m.get(k))).length / andere.length;
      if (!t.sicher && klare >= 0.5) t.sicher = true;
      else if (!t.sicher && andere.length >= 2 && dafuer <= 0.34) weg.add(t);
      else if (t.sicher && andere.length >= 3 && dafuer === 0) t.sicher = false; // vielleicht Absicht: nur markieren
    }
    if (quelle !== "ton" || andere.length < 2) return;
    for (const k of new Set(andere.flatMap((m) => [...m.keys()]))) {
      if (hier.has(k)) continue;
      const vorbilder = andere.filter((m) => m.has(k)).map((m) => m.get(k));
      if (vorbilder.length < 2 || vorbilder.length < 0.7 * andere.length) continue;
      const [platz, midi] = k.split("/").map(Number);
      const zeit = schlaege[s] + (platz / 24) * (schlaege[s + 1] - schlaege[s]);
      if (!(zeit > 0)) continue;
      if (toene.some((t) => t.midi === midi && Math.abs(t.von - zeit) < 0.1)) continue; // nur anders eingerastet
      const { kraft, zeit: genau } = anschlagBei(gehoert, midi, zeit);
      if (kraft < 0.15 || klangBei(gehoert, midi, genau) < 0.2) continue; // davon war nichts zu hören
      const dauer = mittelwert(vorbilder.map((t) => t.bis - t.von));
      neu.push({ midi, von: genau, bis: genau + dauer, kraft, sicher: kraft >= 0.3 || vorbilder.length >= 3, hand: vorbilder[0].hand });
    }
  });
  const liste = [...toene.filter((t) => !weg.has(t)), ...neu];
  return neu.length || weg.size ? haendeNeu(liste, quelle) : liste;
}

// Ohne Farben hängt die Verteilung auf die Hände vom ganzen Griff ab
const haendeNeu = (liste, quelle) => (quelle === "ton" ? haendeRaten(liste.sort((a, b) => a.von - b.von || a.midi - b.midi)) : liste);

// Ein unsicherer Ton, der weder zum Akkord noch zur Tonart passt, ist fast immer falsch gehört
function harmoniePruefen(toene) {
  const sichere = toene.filter((t) => t.sicher);
  if (sichere.length < 12) return toene;
  const v = tonartFinden(sichere);
  const leiter = new Set([0, 2, 4, 5, 7, 9, 11].map((x) => (x + v * 7 + 120) % 12));
  return toene.filter((t) => {
    if (t.sicher || t.farbe) return true;
    const menge = Array(12).fill(0);
    for (const x of sichere) {
      const ueber = Math.min(x.bis, t.von + 0.9) - Math.max(x.von, t.von - 0.5);
      if (ueber > 0) menge[x.midi % 12] += Math.min(1, ueber);
    }
    let akkord = null;
    for (let ton = 0; ton < 12; ton++) {
      for (const terz of [3, 4]) {
        const klang = [ton, (ton + terz) % 12, (ton + 7) % 12];
        const wert = klang.reduce((s, x) => s + menge[x], 0);
        if (!akkord || wert > akkord.wert) akkord = { wert, klang };
      }
    }
    return leiter.has(t.midi % 12) || akkord.klang.includes(t.midi % 12);
  });
}

// ---------- Hände ----------
// Zwei Farben im Video stehen für zwei Hände: die mit den tieferen Tönen ist links
function haendeNachFarbe(toene) {
  const winkel = ([r, g, b]) => {
    const [x, y] = [r - 0.5 * (g + b), 0.866 * (g - b)];
    return { w: Math.atan2(y, x), staerke: Math.hypot(x, y) };
  };
  const bunt = toene.filter((t) => t.farbe).map((t) => ({ t, ...winkel(t.farbe) }));
  if (bunt.length < 12) return null;
  const abstand = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  let mitten = [bunt[0].w, bunt.reduce((x, y) => (abstand(y.w, bunt[0].w) > abstand(x.w, bunt[0].w) ? y : x)).w];
  for (let i = 0; i < 12; i++) {
    mitten = mitten.map((m, nr) => {
      const eigene = bunt.filter((x) => (abstand(x.w, mitten[0]) <= abstand(x.w, mitten[1]) ? 0 : 1) === nr);
      if (!eigene.length) return m;
      return Math.atan2(eigene.reduce((s, x) => s + Math.sin(x.w), 0), eigene.reduce((s, x) => s + Math.cos(x.w), 0));
    });
  }
  if (abstand(mitten[0], mitten[1]) < 0.4) return null; // nur eine Farbe
  const gruppen = [[], []];
  for (const x of bunt) gruppen[abstand(x.w, mitten[0]) <= abstand(x.w, mitten[1]) ? 0 : 1].push(x);
  if (Math.min(...gruppen.map((g) => g.length)) < 0.05 * bunt.length) return null;
  // Bunt nach Tonhöhe oder wie ein Regenbogen: Dann haben die Farben nichts mit den Händen zu tun
  if (gruppen.some((g, i) => g.filter((x) => abstand(x.w, mitten[i]) > 0.45).length > 0.15 * g.length)) return null;
  const hoehe = gruppen.map((g) => mittelwert(g.map((x) => x.t.midi)));
  if (Math.abs(hoehe[0] - hoehe[1]) < 3) return null;
  const links = hoehe[0] < hoehe[1] ? 0 : 1;
  gruppen.forEach((g, i) => g.forEach((x) => { x.t.hand = i === links ? "links" : "rechts"; }));
  const ohne = toene.filter((t) => !t.hand);
  if (ohne.length) {
    const geraten = haendeRaten(toene.map((t) => ({ ...t })));
    toene.forEach((t, i) => { t.hand ||= geraten[i].hand; });
  }
  return toene;
}

// Ohne Farben: Je Griff wird die Trennstelle gesucht, bei der beide Hände wenig wandern
// und nicht zu weit greifen müssen
function haendeRaten(toene) {
  const griffe = griffeSammeln(toene);
  let wege = [{ kosten: 0, links: 48, rechts: 67, davor: null, teil: 0 }];
  for (const g of griffe) {
    const hoehen = g.toene.map((t) => t.midi).sort((a, b) => a - b);
    // Was noch gehalten wird, belegt die Hand mit
    const neue = [];
    for (let teil = 0; teil <= hoehen.length; teil++) {
      const [l, r] = [hoehen.slice(0, teil), hoehen.slice(teil)];
      const griff = (h) => (h.length ? Math.max(0, h[h.length - 1] - h[0] - 12) * 1.2 + Math.max(0, h.length - 5) * 6 : 0);
      const [ml, mr] = [l.length ? mittelwert(l) : null, r.length ? mittelwert(r) : null];
      const fest = griff(l) + griff(r)
        + (ml === null ? 0 : Math.max(0, ml - 60) * 0.35) + (mr === null ? 0 : Math.max(0, 57 - mr) * 0.35);
      let bester = null;
      for (const w of wege) {
        const kosten = w.kosten + fest
          + (ml === null ? 0 : Math.min(12, Math.abs(ml - w.links)) * 0.3)
          + (mr === null ? 0 : Math.min(12, Math.abs(mr - w.rechts)) * 0.3);
        if (!bester || kosten < bester.kosten) bester = { kosten, davor: w };
      }
      neue.push({ ...bester, teil, links: ml ?? bester.davor.links, rechts: mr ?? bester.davor.rechts });
    }
    wege = neue;
  }
  let w = wege.reduce((a, b) => (b.kosten < a.kosten ? b : a));
  for (let i = griffe.length - 1; i >= 0; i--, w = w.davor) {
    [...griffe[i].toene].sort((a, b) => a.midi - b.midi).forEach((t, nr) => { t.hand = nr < w.teil ? "links" : "rechts"; });
  }
  return toene;
}

// Töne, die fast gleichzeitig beginnen, gehören zu einem Griff
function griffeSammeln(toene, nah = 0.045) {
  const griffe = [];
  for (const t of [...toene].sort((a, b) => a.von - b.von)) {
    const g = griffe[griffe.length - 1];
    if (g && t.von - g.erste < nah) g.toene.push(t);
    else griffe.push({ erste: t.von, toene: [t] });
  }
  for (const g of griffe) g.zeit = mittelwert(g.toene.map((t) => t.von));
  return griffe;
}

// ---------- 2. Schläge ----------
// Ergebnis: { schlaege: [Sekunden], dauer }, Abstand der Schläge im Schnitt
function schlaegeFinden(griffe) {
  const RASTER = 0.01;
  const start = griffe[0].zeit - 1;
  const n = Math.ceil((griffe[griffe.length - 1].zeit + 1.5 - start) / RASTER);
  const kurve = new Float32Array(n);
  for (const g of griffe) {
    const tiefster = Math.min(...g.toene.map((t) => t.midi));
    const staerke = Math.sqrt(g.toene.length) + (tiefster < 55 ? 0.5 : 0) + 0.4 * Math.min(1.5, Math.max(...g.toene.map((t) => t.bis - t.von)));
    const mitte = (g.zeit - start) / RASTER;
    for (let i = Math.floor(mitte - 7); i <= mitte + 7; i++) if (i >= 0 && i < n) kurve[i] += staerke * Math.exp(-((i - mitte) ** 2) / 8);
  }
  // Welche Abstände wiederholen sich? Übliche Tempi zählen etwas mehr
  const wert = (p) => {
    let summe = 0;
    for (const [m, gewicht] of [[1, 1], [2, 0.7], [4, 0.5]]) {
      const d = Math.round((p * m) / RASTER);
      let s = 0;
      for (let i = d; i < n; i++) s += kurve[i] * kurve[i - d];
      summe += (gewicht * s) / Math.max(1, n - d);
    }
    return summe * Math.exp(-0.5 * (Math.log2(p / 0.62) / 0.75) ** 2);
  };
  const abstaende = [];
  for (let p = 0.3; p <= 1.35; p *= 1.01) abstaende.push({ p, wert: wert(p) });
  const gipfel = abstaende.filter((a, i) => a.wert >= (abstaende[i - 1]?.wert ?? 0) && a.wert > (abstaende[i + 1]?.wert ?? 0))
    .sort((a, b) => b.wert - a.wert).slice(0, 5);
  if (!gipfel.length) gipfel.push({ p: 0.6, wert: 1 });
  const versuche = gipfel.map(({ p, wert: w }) => {
    const schlaege = schlaegeLegen(kurve, p, RASTER, start);
    const e = einrasten(griffe, schlaege);
    // Gut ist ein Raster, auf das fast alles genau und mit einfachen Notenwerten passt
    return { ...e, note: e.kosten + 0.9 * Math.log2(p / 0.62) ** 2 - (0.6 * w) / gipfel[0].wert };
  });
  return versuche.reduce((a, b) => (b.note < a.note ? b : a));
}

// Sucht die Reihe von Schlägen, die am besten auf den Anschlägen liegt und gleichmäßig läuft
function schlaegeLegen(kurve, p, raster, start) {
  const n = kurve.length;
  const d = p / raster;
  const hoechste = Math.max(...kurve);
  const summe = new Float32Array(n);
  const davor = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let bester = 0;
    for (let j = Math.max(0, Math.ceil(i - 1.5 * d)); j <= i - 0.65 * d; j++) {
      const s = summe[j] - 6 * Math.log2((i - j) / d) ** 2;
      if (s > bester) { bester = s; davor[i] = j; }
    }
    summe[i] = bester + kurve[i] / hoechste;
  }
  let i = n - 1;
  for (let j = Math.max(0, Math.floor(n - 1.5 * d)); j < n; j++) if (summe[j] > summe[i]) i = j;
  const schlaege = [];
  for (; i >= 0; i = davor[i]) schlaege.unshift(start + i * raster);
  return schlaege;
}

// Erlaubte Unterteilungen eines Schlags und wie ungern sie genommen werden
const TEILUNGEN = [[1, 0], [2, 0.5], [4, 1.4], [3, 2], [6, 4.5], [8, 5]];

// Rastet jeden Griff auf eine Unterteilung ein (g.platz in Schlägen) und glättet die Schläge
function einrasten(griffe, schlaege) {
  let liste = [...schlaege];
  let kosten = 0;
  let arten = [];
  for (let runde = 0; runde < 3; runde++) {
    const dauer = mittelwert(liste.slice(1).map((s, i) => s - liste[i])) || 0.6;
    while (liste[0] > griffe[0].zeit - 0.02) liste.unshift(liste[0] - dauer);
    while (liste[liste.length - 1] < griffe[griffe.length - 1].zeit + dauer) liste.push(liste[liste.length - 1] + dauer);
    let nr = 0;
    const jeSchlag = new Map();
    for (const g of griffe) {
      while (nr + 2 < liste.length && liste[nr + 1] <= g.zeit) nr++;
      const teil = (g.zeit - liste[nr]) / (liste[nr + 1] - liste[nr]);
      const [s, t] = teil > 0.92 ? [nr + 1, teil - 1] : [nr, teil];
      jeSchlag.set(s, [...(jeSchlag.get(s) || []), { g, teil: t }]);
    }
    kosten = 0;
    arten = [];
    const genauigkeit = 0.022 / dauer; // so genau spielt ein Mensch, in Schlägen
    for (const [s, teile] of jeSchlag) {
      let beste = null;
      for (const [n, abzug] of TEILUNGEN) {
        let k = abzug;
        const plaetze = teile.map(({ teil }) => Math.max(0, Math.round(teil * n)));
        teile.forEach(({ teil }, i) => { k += Math.min(12, 0.5 * ((teil - plaetze[i] / n) / genauigkeit) ** 2); });
        for (let i = 1; i < plaetze.length; i++) {
          if (plaetze[i] !== plaetze[i - 1]) continue;
          // Zwei Griffe auf einem Platz sind falsch, außer sie sind ein leicht versetzt gespielter Akkord
          const [a, b] = [teile[i - 1].g, teile[i].g];
          k += b.zeit - a.zeit < 0.08 && !b.toene.some((t) => a.toene.some((x) => x.midi === t.midi)) ? 0.3 : 6;
        }
        if (!beste || k < beste.k) beste = { k, n, plaetze };
      }
      kosten += beste.k;
      arten.push(beste.n);
      teile.forEach(({ g }, i) => { g.platz = runden(s + beste.plaetze[i] / beste.n); g.teilung = beste.n; });
    }
    // Schläge aus den eingerasteten Griffen in der Nähe neu berechnen: So werden sie genauer
    liste = liste.map((alt, s) => {
      let [n, sx, sy, sxx, sxy] = [0, 0, 0, 0, 0];
      for (const g of griffe) {
        const x = g.platz - s;
        if (Math.abs(x) > 5) continue;
        const w = Math.exp(-(x * x) / 6);
        n += w; sx += w * x; sy += w * g.zeit; sxx += w * x * x; sxy += w * x * g.zeit;
      }
      const nenner = n * sxx - sx * sx;
      return nenner > 0.5 ? (sy * sxx - sx * sxy) / nenner : alt;
    });
    for (let i = 1; i < liste.length; i++) if (liste[i] < liste[i - 1] + 0.12) liste[i] = liste[i - 1] + dauer;
  }
  const abstaende = liste.slice(1).map((s, i) => s - liste[i]).sort((a, b) => a - b);
  return { schlaege: liste, dauer: abstaende[abstaende.length >> 1], kosten: kosten / griffe.length, arten, plaetze: griffe.map((g) => [g.platz, g.teilung]) };
}

// ---------- 3. Noten ----------
const TAKTARTEN = { "4/4": [4, 4, 4], "3/4": [3, 3, 4], "2/4": [2, 2, 4], "6/8": [2, 6, 8] }; // Schläge, Zähler, Nenner

// Alles, was unabhängig von Taktart und Titel ist. Das dauert am längsten
function schlaegeAuswerten(toene, faktor = 1) {
  const griffe = griffeSammeln(toene);
  let e = schlaegeFinden(griffe);
  if (faktor !== 1) {
    const s = e.schlaege;
    const neu = faktor > 1 ? s.flatMap((x, i) => (i + 1 < s.length ? [x, (x + s[i + 1]) / 2] : [x])) : s.filter((_, i) => i % 2 === 0);
    e = einrasten(griffe, neu);
  } else {
    griffe.forEach((g, i) => { [g.platz, g.teilung] = e.plaetze[i]; });
  }
  // Werden die Schläge fast immer gedrittelt, ist es ein 6/8-Takt
  const geteilt = e.arten.filter((n) => n > 1);
  const dreier = geteilt.length > 6 && geteilt.filter((n) => n % 3 === 0).length > 0.7 * geteilt.length;
  return { griffe, ...e, dreier };
}

// Auf welchem Schlag beginnen die Takte? Dort liegen gern Bass, lange Töne und neue Akkorde
// gewaehlt: vom Nutzer gewählte Taktart, dann wird nur noch der Anfang gesucht
function taktFinden({ griffe, dreier }, gewaehlt = null) {
  const letzter = Math.ceil(griffe[griffe.length - 1].platz) + 1;
  const betont = new Float32Array(letzter);
  const klaenge = Array.from({ length: letzter }, () => new Set());
  let bassMittel = mittelwert(griffe.map((g) => Math.min(...g.toene.map((t) => t.midi))));
  for (const g of griffe) {
    const s = Math.floor(g.platz + FAST);
    for (const t of g.toene) klaenge[s].add(t.midi % 12);
    if (!gleich(g.platz, s)) continue;
    const tiefster = Math.min(...g.toene.map((t) => t.midi));
    betont[s] += 0.5 * Math.sqrt(g.toene.length) + Math.max(0, Math.min(1.5, (bassMittel - tiefster) / 8)) + 0.5 * Math.min(2, Math.max(...g.toene.map((t) => t.bis - t.von)));
  }
  for (let s = 1; s < letzter; s++) {
    const neu = [...klaenge[s]].filter((x) => !klaenge[s - 1].has(x)).length;
    if (klaenge[s].size && klaenge[s - 1].size) betont[s] += (0.8 * neu) / klaenge[s].size;
  }
  let beste = null;
  for (const [art, vorzug] of gewaehlt ? [[gewaehlt, 1]] : dreier ? [["6/8", 1]] : [["4/4", 1.12], ["3/4", 1]]) {
    const [schlaege] = TAKTARTEN[art];
    for (let ab = 0; ab < schlaege; ab++) {
      const [drauf, daneben] = [[], []];
      betont.forEach((b, s) => (s % schlaege === ab ? drauf : daneben).push(b));
      const anfang = Math.floor(griffe[0].platz + FAST) % schlaege === ab ? 0.25 : 0; // die meisten Stücke beginnen auf der Eins
      const wert = (mittelwert(drauf) - mittelwert(daneben)) * vorzug * Math.sqrt(schlaege - 1) + anfang;
      if (!beste || wert > beste.wert) beste = { wert, art, ab };
    }
  }
  return beste;
}

// Tonart nach Krumhansl: Welche Töne kommen wie lange vor?
function tonartFinden(toene) {
  const dur = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const moll = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const menge = Array(12).fill(0);
  for (const t of toene) menge[t.midi % 12] += Math.min(1.5, t.bis - t.von) + 0.1;
  const aehnlich = (profil, ton) => {
    const [mp, mm] = [mittelwert(profil), mittelwert(menge)];
    let [a, b, c] = [0, 0, 0];
    for (let i = 0; i < 12; i++) {
      const [x, y] = [profil[i] - mp, menge[(i + ton) % 12] - mm];
      a += x * y; b += x * x; c += y * y;
    }
    return a / Math.sqrt(b * c || 1);
  };
  let beste = null;
  for (let ton = 0; ton < 12; ton++) {
    for (const [profil, durTon] of [[dur, ton], [moll, (ton + 3) % 12]]) {
      const v = ((durTon * 7 + 5) % 12) - 5; // -5 bis 6
      const wert = aehnlich(profil, ton) - 0.004 * Math.abs(v);
      if (!beste || wert > beste.wert) beste = { wert, v };
    }
  }
  return beste.v;
}

// einstellung: { art, ab } wie von taktFinden, ab = Schlag, auf dem ein Takt beginnt
function liedSchreiben(auswertung, { art, ab }, titel) {
  const { griffe, dauer } = auswertung;
  const [schlaege, zaehler, nenner] = TAKTARTEN[art];
  const viertel = nenner === 8 ? 1.5 : 1; // so viele Viertel dauert ein Schlag
  const erster = Math.floor(griffe[0].platz + FAST);
  // Der erste Takt beginnt höchstens einen Takt vor dem ersten Ton
  const null0 = erster - ((((erster - ab) % schlaege) + schlaege) % schlaege);
  const alle = griffe.flatMap((g) => g.toene);
  const v = tonartFinden(alle);

  const spuren = { rechts: [], links: [] };
  for (const g of griffe) {
    for (const hand of ["rechts", "links"]) {
      const toene = g.toene.filter((t) => t.hand === hand);
      if (!toene.length) continue;
      const beginn = runden((g.platz - null0) * viertel);
      const davor = spuren[hand][spuren[hand].length - 1];
      // Etwas gebrochen gespielte Akkorde landen auf demselben Platz und gehören zusammen
      if (davor && gleich(davor.beginn, beginn)) davor.gespielt.push(...toene);
      else spuren[hand].push({ beginn, teilung: g.teilung, gespielt: toene });
    }
  }
  for (const a of Object.values(spuren).flat()) {
    // Beim Nachklang zählt die Mitte des Akkords: Einzelne Töne täuschen, etwa durch Obertöne
    const klingt = a.gespielt.map((t) => (t.klingt ?? t.bis) - t.von).sort((x, y) => x - y);
    a.sekunden = Math.max(klingt[(klingt.length - 1) >> 1], ...a.gespielt.map((t) => t.bis - t.von));
    const nach = new Map(a.gespielt.map((t) => [t.midi, t])); // doppelte Töne nur einmal
    a.toene = [...nach.values()].sort((x, y) => x.midi - y.midi).map((t) => ({ ...tonSchreiben(t.midi, v), ...(t.sicher ? {} : { unsicher: true }) }));
  }
  const schluss = Math.max(...Object.values(spuren).flatMap((l) => l.slice(-1).map((a) => a.beginn)));
  for (const liste of Object.values(spuren)) {
    liste.forEach((a, i) => {
      const naechster = liste[i + 1]?.beginn ?? Infinity;
      const gespielt = (a.sekunden / dauer) * viertel;
      const luecke = naechster - a.beginn;
      // Meist wird eine Taste kurz vor der nächsten losgelassen: Das ist keine Pause
      const schritt = a.teilung % 3 === 0 && viertel === 1 ? 1 / 3 : 0.5;
      let laenge = Math.max(schritt === 0.5 && a.teilung >= 4 ? 0.25 : schritt, Math.round(gespielt / schritt) * schritt);
      if (laenge >= luecke * 0.6 || luecke - laenge <= 0.5 + FAST) laenge = luecke;
      if (laenge === Infinity || laenge > 8) laenge = Math.min(8, Math.max(1, Math.round(gespielt)));
      a.ende = runden(a.beginn + Math.min(laenge, luecke));
    });
  }
  const taktDauer = schlaege * viertel;
  const zahl = Math.floor(schluss / taktDauer + FAST) + 1;
  const takte = Array.from({ length: zahl }, (_, i) => ({ beginn: runden(i * taktDauer), dauer: taktDauer, v, zaehler, nenner }));
  const klaenge = ["rechts", "links"].flatMap((hand) => {
    // Liegt eine Hand länger in fremder Lage, wechselt der Schlüssel, sonst gäbe es viele Hilfslinien
    let schluessel = hand === "links" ? "F" : "G";
    const jeTakt = takte.map((t) => {
      const hoehen = spuren[hand].filter((a) => a.beginn >= t.beginn - FAST && a.beginn < t.beginn + t.dauer - FAST).flatMap((a) => a.toene.map((x) => x.midi));
      if (hoehen.length) {
        const m = mittelwert(hoehen);
        if (schluessel === "F" && m > 64) schluessel = "G";
        else if (schluessel === "G" && m < 55) schluessel = "F";
      }
      return schluessel;
    });
    return stimmeSchreiben(spuren[hand], takte, hand, (zeit) => jeTakt[Math.min(zahl - 1, Math.floor(zeit / taktDauer + FAST))]);
  }).sort((a, b) => a.beginn - b.beginn || (a.hand < b.hand ? 1 : -1));
  return { titel, von: "", tempo: Math.round((60 / dauer) * viertel), takte, klaenge, pedal: [] };
}
