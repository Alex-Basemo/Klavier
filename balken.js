"use strict";

// ---------- Fallende Balken im Video ----------
// In vielen Klaviervideos fällt für jeden Ton ein Balken auf die Tastatur. Daran ist alles
// abzulesen: Taste, Anfang und Länge. Je Bild wird die Fläche über der Tastatur verkleinert
// gespeichert, BALKEN_FELDER Felder je weißer Taste breit und BALKEN_REIHEN Reihen hoch.
//
// Alle Balken fallen gleich schnell. Ist das Tempo bekannt, lässt sich jede Reihe so verschieben,
// dass derselbe Balken überall gleichzeitig ankommt. Der mittlere Wert aller Reihen zeigt dann nur
// noch die Balken: Funken, Rauch und Schriften liegen nicht in allen Reihen passend.
const BALKEN_REIHEN = 24;
const BALKEN_FELDER = 5;

// flaeche: { bilder: [je Bild R, G, B aller Felder], zeiten, reihen, felder, weg }
// weg: Abstand von der untersten Reihe bis zur Tastatur, in Reihen
// tasten: [{ ton, x, schwarz }], x ist die Mitte in Feldern; w: Felder je weißer Taste
// Ergebnis: { toene: [{ midi, von, bis, farbe, schwarz }], guete, von, bis } oder null.
// guete: 1, wenn alles genau gleichmäßig fällt
function balkenLesen(flaeche, tasten, w) {
  const f = { ...flaeche, zahl: flaeche.bilder.length };
  if (f.zahl < 60) return null;
  const hell = balkenHervorheben(f);
  // Wird nicht nur das Video geteilt, gehören die obersten Reihen vielleicht zur Seite darum herum
  f.erste = ersteReihe(hell, f);
  const { dauer, guete } = falltempoFinden(hell, f);
  if (guete < 0.12) return null; // hier fällt nichts gleichmäßig
  const spur = reihenVereinen(hell, f, dauer);
  const toene = balkenTrennen(spur, f, tasten, w);
  const jeReihe = dauer / (f.reihen - 1);
  for (const t of toene) t.farbe = balkenFarbe(f, tasten.find((x) => x.ton === t.midi).x, t, jeReihe);
  const ankunft = f.weg * jeReihe;
  for (const t of toene) { t.von += ankunft; t.bis += ankunft; }
  return { toene, guete, von: f.zeiten[0] + ankunft, bis: f.zeiten[f.zahl - 1] + ankunft };
}

// Wie stark weicht jedes Feld von seinem üblichen Hintergrund ab?
function balkenHervorheben({ zahl, reihen, felder, bilder }) {
  const n = reihen * felder;
  const grund = new Uint8Array(n * 3);
  const probe = [];
  for (let i = 0; i < 60; i++) probe.push(Math.floor(((i + 0.5) * zahl) / 60));
  const werte = new Uint8Array(probe.length);
  for (let i = 0; i < n * 3; i++) {
    probe.forEach((b, j) => { werte[j] = bilder[b][i]; });
    grund[i] = werte.sort()[probe.length >> 1];
  }
  hintergrundBerichtigen(grund, bilder, probe, reihen, felder);
  const hell = new Uint8Array(zahl * n);
  for (let b = 0; b < zahl; b++) {
    const bild = bilder[b];
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      hell[b * n + i] = Math.max(Math.abs(bild[o] - grund[o]), Math.abs(bild[o + 1] - grund[o + 1]), Math.abs(bild[o + 2] - grund[o + 2]));
    }
  }
  return hell;
}

// Liegt auf einer Taste die meiste Zeit ein Balken, etwa bei langen Basstönen, ist das Übliche dort
// nicht der Hintergrund, sondern der Balken. Im Zweifel entscheiden die Felder daneben
function hintergrundBerichtigen(grund, bilder, probe, reihen, felder) {
  const abstand = (a, i, b, j) => Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
  const mitte = (farben) => [0, 1, 2].map((c) => farben.map((f) => f[c]).sort((a, b) => a - b)[farben.length >> 1]);
  for (let r = 0; r < reihen; r++) {
    const fest = []; // hier ist fast immer dasselbe zu sehen
    const wechselnd = [];
    for (let x = 0; x < felder; x++) {
      const i = (r * felder + x) * 3;
      const andere = probe.filter((b) => abstand(bilder[b], i, grund, i) > 30).length;
      if (andere < 0.15 * probe.length) fest.push(x); else wechselnd.push(x);
    }
    if (fest.length < 0.3 * felder) continue;
    for (const x of wechselnd) {
      const i = (r * felder + x) * 3;
      const nachbarn = [...fest].sort((a, b) => Math.abs(a - x) - Math.abs(b - x)).slice(0, 7);
      const ueblich = mitte(nachbarn.map((n) => grund.subarray((r * felder + n) * 3, (r * felder + n) * 3 + 3)));
      const weg = abstand(grund, i, ueblich, 0);
      const leer = probe.filter((b) => abstand(bilder[b], i, ueblich, 0) < 0.35 * weg); // sieht dann aus wie daneben
      if (weg > 15 && leer.length >= 0.15 * probe.length) grund.set(mitte(leer.map((b) => bilder[b].subarray(i, i + 3))), i);
    }
  }
}

// Von unten nach oben, solange sich in den Reihen ähnlich viel bewegt
function ersteReihe(hell, { zahl, reihen, felder }) {
  const n = reihen * felder;
  const bewegt = new Float64Array(reihen);
  for (let b = 3; b < zahl; b += 3) {
    for (let r = 0; r < reihen; r++) {
      for (let x = 0; x < felder; x += 2) bewegt[r] += Math.abs(hell[(b * reihen + r) * felder + x] - hell[(b - 3) * n + r * felder + x]);
    }
  }
  const ueblich = [...bewegt.subarray(reihen >> 1)].sort((a, b) => a - b)[reihen >> 2];
  let r = reihen >> 1;
  while (r > 0 && bewegt[r - 1] > 0.25 * ueblich) r--;
  return r;
}

// Wie lange braucht ein Balken von der obersten bis zur untersten Reihe? Beim richtigen Wert
// treffen seine Kanten aus allen Reihen zusammen.
function falltempoFinden(hell, { zahl, reihen, felder, zeiten, erste }) {
  const n = reihen * felder;
  // Die Bilder kommen beim Mitlesen ungleichmäßig an, und vor dem Start steht das Video still.
  // Deshalb wird auf gleiche Zeitschritte umgerechnet, dort, wo am meisten Bilder ankamen
  const takt = 1 / 30;
  const fenster = Math.min(45, zeiten[zahl - 1] - zeiten[0]);
  let [ab, meiste] = [0, 0];
  for (let a = 0, z = 0; a < zahl && zeiten[a] + fenster <= zeiten[zahl - 1] + 0.001; a += 15) {
    while (z < zahl && zeiten[z] <= zeiten[a] + fenster) z++;
    if (z - a > meiste * 1.02) [ab, meiste] = [a, z - a];
  }
  const laenge = Math.floor(fenster / takt);
  const kanten = new Float32Array(laenge * n); // Helligkeitssprung von Schritt zu Schritt
  const vorher = new Float32Array(n);
  for (let b = 0, z = ab; b < laenge; b++) {
    const zeit = zeiten[ab] + b * takt;
    while (z + 2 < zahl && zeiten[z + 1] <= zeit) z++;
    const teil = Math.max(0, Math.min(1, (zeit - zeiten[z]) / (zeiten[z + 1] - zeiten[z])));
    for (let i = 0; i < n; i++) {
      const v = hell[z * n + i] + teil * (hell[(z + 1) * n + i] - hell[z * n + i]);
      if (b) kanten[b * n + i] = v - vorher[i];
      vorher[i] = v;
    }
  }
  const guete = (dauer, schrittweite) => {
    const weg = Array.from({ length: reihen }, (_, r) => Math.round(((reihen - 1 - r) * dauer) / (reihen - 1) / takt));
    const groesster = Math.max(...weg.map(Math.abs));
    let [gemeinsam, einzeln] = [0, 0];
    for (let b = groesster; b < laenge - groesster; b++) {
      for (let x = 1; x < felder; x += schrittweite) {
        let summe = 0;
        for (let r = erste; r < reihen; r++) {
          const v = kanten[((b - weg[r]) * reihen + r) * felder + x];
          summe += v;
          einzeln += v * v;
        }
        gemeinsam += summe * summe;
      }
    }
    return einzeln ? gemeinsam / einzeln / (reihen - erste) : 0; // 1: alle Reihen gleich, fast 0: Zufall
  };
  const versuche = [];
  for (let d = 0.35; d < 9; d *= 1.035) versuche.push({ dauer: d, guete: guete(d, 3) });
  let beste = versuche.reduce((a, b) => (b.guete > a.guete ? b : a));
  for (const f of [0.02, 0.008, 0.003]) {
    for (let i = -3; i <= 3; i++) {
      const dauer = beste.dauer * (1 + i * f);
      const g = guete(dauer, 2);
      if (i === -3) beste = { dauer: beste.dauer, guete: guete(beste.dauer, 2) };
      if (g > beste.guete) beste = { dauer, guete: g };
    }
  }
  return beste;
}

// Verschiebt alle Reihen auf die Ankunft unten und nimmt je Feld und Zeitpunkt den mittleren Wert
function reihenVereinen(hell, { zahl, reihen, felder, zeiten, erste }, dauer) {
  const n = reihen * felder;
  const spur = new Uint8Array(zahl * felder);
  const werte = new Uint8Array(reihen);
  const stelle = new Int32Array(reihen); // laufende Nummer des Bildes je Reihe
  const lage = new Float32Array(reihen);
  for (let b = 0; b < zahl; b++) {
    const gueltig = [];
    for (let r = erste; r < reihen; r++) {
      const zeit = zeiten[b] - ((reihen - 1 - r) * dauer) / (reihen - 1);
      if (zeit < zeiten[0]) continue;
      while (stelle[r] + 2 < zahl && zeiten[stelle[r] + 1] <= zeit) stelle[r]++;
      lage[r] = Math.max(0, Math.min(1, (zeit - zeiten[stelle[r]]) / (zeiten[stelle[r] + 1] - zeiten[stelle[r]])));
      gueltig.push(r);
    }
    for (let x = 0; x < felder; x++) {
      let m = 0;
      for (const r of gueltig) {
        const i = (stelle[r] * reihen + r) * felder + x;
        werte[m++] = hell[i] + lage[r] * (hell[i + n] - hell[i]);
      }
      const sortiert = werte.subarray(0, m).sort();
      spur[b * felder + x] = sortiert[Math.floor(m * 0.4)];
    }
  }
  return spur;
}

// Aus dem Bild aller Balken werden einzelne Töne. In jeder Zeile werden helle Stücke gesucht und
// nach Lage und Breite den Tasten zugeordnet
function balkenTrennen(spur, { zahl, felder, zeiten }, tasten, w) {
  const stark = [];
  for (let i = 0; i < spur.length; i += 7) if (spur[i] > 25) stark.push(spur[i]);
  if (stark.length < 20) return [];
  const voll = stark.sort((a, b) => a - b)[Math.floor(stark.length * 0.7)];
  const grenze = Math.max(20, 0.35 * voll);
  const zeilen = Array.from({ length: zahl }, (_, b) => helleStuecke(spur.subarray(b * felder, (b + 1) * felder), grenze, w));
  const { versatz, weiss, schwarz } = balkenmasse(zeilen.flat(), tasten, w);

  const lagen = tasten.map((t) => ({ t, x: t.x + versatz, halb: t.schwarz ? schwarz : weiss }));
  const werte = new Map(tasten.map((t) => [t.ton, new Float32Array(zahl)]));
  zeilen.forEach((stuecke, b) => {
    for (const s of stuecke) {
      for (const { t, x } of tastenZuordnen(s, lagen, w)) {
        const [von, bis] = [Math.max(0, Math.round(x - 0.2 * w)), Math.min(felder, Math.round(x + 0.2 * w))];
        werte.get(t.ton)[b] = feldMittel(spur, b * felder + von, b * felder + bis);
      }
    }
  });

  const toene = [];
  for (const t of tasten) {
    const wert = werte.get(t.ton);
    for (let b = 1; b + 1 < zahl; b++) if (!wert[b] && wert[b - 1] && wert[b + 1]) wert[b] = Math.min(wert[b - 1], wert[b + 1]); // ein Bild unklar
    for (let b = 0; b < zahl; b++) {
      if (!wert[b]) continue;
      let ende = b;
      while (ende + 1 < zahl && wert[ende + 1]) ende++;
      for (const [von, bis] of einschnitte(wert, b, ende)) {
        const [a, z] = [kante(wert, zeiten, von, bis, 1), kante(wert, zeiten, bis, von, -1)];
        if (z - a >= 0.035) toene.push({ midi: t.ton, von: a, bis: z, schwarz: t.schwarz, blass: Math.max(...wert.subarray(von, bis + 1)) < 0.6 * voll });
      }
      b = ende;
    }
  }
  return toene.sort((a, b) => a.von - b.von || a.midi - b.midi);
}

// Helle Stücke einer Zeile: [{ von, bis }] in Feldern, die Kanten liegen bei halber Helligkeit.
// Wird es zwischen zwei Balken etwas dunkler, sind es zwei Stücke
function helleStuecke(zeile, grenze, w) {
  const stuecke = [];
  const kanteBei = (hell, dunkel, wert) => {
    if (zeile[dunkel] === undefined) return hell < dunkel ? hell + 1 : hell;
    const teil = Math.max(0, Math.min(1, (zeile[hell] - wert) / (zeile[hell] - zeile[dunkel] || 1)));
    return hell + 0.5 + (dunkel - hell) * teil;
  };
  const teilen = (a, b) => {
    for (let i = a + 1; i < b; i++) {
      if (zeile[i] > zeile[i - 1] || zeile[i] > zeile[i + 1]) continue;
      const hoehe = Math.min(Math.max(...zeile.subarray(a, i)), Math.max(...zeile.subarray(i + 1, b + 1)));
      if (zeile[i] < 0.72 * hoehe) { teilen(a, i); teilen(i, b); return; }
    }
    const halb = Math.max(grenze, Math.max(...zeile.subarray(a, b + 1)) / 2);
    while (a < b && zeile[a] < halb) a++;
    while (b > a && zeile[b] < halb) b--;
    const s = { von: kanteBei(a, a - 1, halb), bis: kanteBei(b, b + 1, halb) };
    if (s.bis - s.von > 0.3 * w) stuecke.push(s);
  };
  for (let x = 0; x < zeile.length; x++) {
    if (zeile[x] <= grenze) continue;
    let ende = x;
    while (ende + 1 < zeile.length && zeile[ende + 1] > grenze) ende++;
    if (ende - x < 7 * w) teilen(x, ende); // breiter ist kein Balken, sondern eine Überblendung
    x = ende;
  }
  return stuecke;
}

// Wie breit sind die Balken in diesem Video, und liegen sie genau über den Tasten?
function balkenmasse(stuecke, tasten, w) {
  const einzelne = stuecke.filter((s) => s.bis - s.von < 1.3 * w).map((s) => ({ x: (s.von + s.bis) / 2, halb: (s.bis - s.von) / 2 }));
  const probe = einzelne.filter((_, i) => i % Math.ceil(einzelne.length / 1500) === 0);
  const naechste = (x) => tasten.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
  let beste = { versatz: 0, kosten: Infinity };
  for (let v = -0.24; v <= 0.241; v += 0.02) {
    const kosten = probe.reduce((s, p) => s + Math.min(0.2 * w, Math.abs(naechste(p.x - v * w).x + v * w - p.x)), 0) + 0.02 * probe.length * w * Math.abs(v);
    if (kosten < beste.kosten) beste = { versatz: v * w, kosten };
  }
  const halbe = { true: [], false: [] };
  for (const p of probe) halbe[naechste(p.x - beste.versatz).schwarz].push(p.halb);
  const mitte = (liste, sonst) => (liste.length > 20 ? liste.sort((a, b) => a - b)[liste.length >> 1] : sonst);
  const weiss = mitte(halbe.false, 0.46 * w);
  return { versatz: beste.versatz, weiss, schwarz: mitte(halbe.true, Math.min(weiss, 0.3 * w)) };
}

// Welche Tasten ergeben zusammen genau dieses Stück? Meist ist es eine, bei Nachbartönen sind es mehrere
function tastenZuordnen({ von, bis }, lagen, w) {
  const moeglich = lagen.filter((l) => l.x - l.halb > von - 0.4 * w && l.x + l.halb < bis + 0.4 * w);
  let beste = { kosten: 0.8 * w, wahl: [] };
  const suchen = (ab, wahl, rechts, kosten) => {
    if (wahl.length) {
      const gesamt = kosten + Math.abs(bis - rechts);
      if (gesamt < beste.kosten) beste = { kosten: gesamt, wahl };
    }
    for (let i = ab; i < moeglich.length; i++) {
      const l = moeglich[i];
      const links = l.x - l.halb;
      const luecke = wahl.length ? Math.max(0, links - rechts) + 0.15 * w : Math.abs(links - von);
      if (kosten + luecke < beste.kosten) suchen(i + 1, [...wahl, l], Math.max(rechts, l.x + l.halb), kosten + luecke);
    }
  };
  suchen(0, [], -Infinity, 0);
  return beste.wahl;
}

function feldMittel(werte, von, bis) {
  let summe = 0;
  for (let i = von; i < bis; i++) summe += werte[i];
  return summe / Math.max(1, bis - von);
}

// Zwei Balken derselben Taste dicht hintereinander: Dazwischen wird es kurz dunkler
function einschnitte(wert, von, bis) {
  for (let i = von + 1; i < bis; i++) {
    if (wert[i] > wert[i - 1] || wert[i] > wert[i + 1]) continue;
    const vorher = Math.max(...wert.subarray(Math.max(von, i - 4), i));
    const nachher = Math.max(...wert.subarray(i + 1, Math.min(bis, i + 4) + 1));
    if (wert[i] < 0.75 * Math.min(vorher, nachher)) return [[von, i], ...einschnitte(wert, i, bis)];
  }
  return [[von, bis]];
}

// Genau dort, wo die Helligkeit die Hälfte erreicht, auch zwischen zwei Bildern
function kante(wert, zeiten, ab, bis, richtung) {
  const hoechster = Math.max(...wert.subarray(Math.min(ab, bis), Math.max(ab, bis) + 1));
  let i = ab;
  while (i !== bis && wert[i] < hoechster / 2) i += richtung;
  const davor = i - richtung;
  if (davor < 0 || davor >= wert.length) return zeiten[i];
  const teil = Math.max(0, Math.min(1, (wert[i] - hoechster / 2) / (wert[i] - wert[davor] || 1)));
  return zeiten[i] + teil * (zeiten[davor] - zeiten[i]);
}

// Immer aus denselben Reihen: Manche Balken ändern beim Fallen ihre Farbe
function balkenFarbe({ bilder, zahl, zeiten, reihen, felder, erste }, x, { von, bis }, jeReihe) {
  const summe = [0, 0, 0];
  let n = 0;
  for (const teil of [0.3, 0.5, 0.7]) {
    const r = Math.round(erste + teil * (reihen - 1 - erste));
    for (const anteil of [0.3, 0.5, 0.7]) {
      const zeit = von + anteil * (bis - von) - (reihen - 1 - r) * jeReihe;
      let [a, z] = [0, zahl - 1];
      while (a < z) { const m = (a + z) >> 1; if (zeiten[m] < zeit) a = m + 1; else z = m; }
      if (zeit < zeiten[0]) continue;
      const o = (r * felder + Math.max(0, Math.min(felder - 1, Math.floor(x)))) * 3;
      for (let c = 0; c < 3; c++) summe[c] += bilder[a][o + c];
      n++;
    }
  }
  return summe.map((s) => s / Math.max(1, n));
}
