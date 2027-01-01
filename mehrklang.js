"use strict";

// ---------- Mehrere Töne gleichzeitig erkennen ----------
// Jeder Klavierton besteht aus einem Grundton und Obertönen an bekannten Stellen. Die App
// weiß, welche Töne gefragt sind, und prüft: Klingen sie alle, und klingt nichts Fremdes mit?
const KLANGFENSTER = 8192; // etwa 0,17 Sekunden

// Einmal ausgerechnet, denn das wird 30-mal je Sekunde gebraucht
const FENSTERFORM = Float32Array.from({ length: KLANGFENSTER }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / KLANGFENSTER));
const COS = Float32Array.from({ length: KLANGFENSTER / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / KLANGFENSTER));
const SIN = Float32Array.from({ length: KLANGFENSTER / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / KLANGFENSTER));

// Schnelle Fourier-Transformation: zerlegt den Klang in seine Frequenzen
function frequenzenMessen(daten) {
  const n = KLANGFENSTER;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    re[j] = daten[i] * FENSTERFORM[i];
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j |= bit;
  }
  for (let laenge = 2; laenge <= n; laenge <<= 1) {
    const halb = laenge >> 1;
    const sprung = n / laenge;
    for (let start = 0; start < n; start += laenge) {
      for (let i = start, k = 0; i < start + halb; i++, k += sprung) {
        const c = COS[k];
        const s = SIN[k];
        const xr = re[i + halb] * c - im[i + halb] * s;
        const xi = re[i + halb] * s + im[i + halb] * c;
        re[i + halb] = re[i] - xr;
        im[i + halb] = im[i] - xi;
        re[i] += xr;
        im[i] += xi;
      }
    }
  }
  const staerke = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) staerke[i] = Math.hypot(re[i], im[i]) / n;
  return staerke;
}

// Grundrauschen im Raum. Es steigt nur langsam und nie bis zur Lautstärke des Spiels, sonst
// gälte nach langem Spielen ohne Pause das Klavier selbst als Rauschen.
function ruheSchaetzen(pruefung, pegel) {
  pruefung.lautestes = Math.max(pegel, (pruefung.lautestes || 0) * 0.998);
  return Math.max(0.0004, Math.min(pegel, pruefung.ruhe * 1.004 + 1e-6, pruefung.lautestes * 0.05));
}

// Stärke einer einzelnen Frequenz in den letzten 4096 Werten (0,09 Sekunden). Das ist ungenau
// in der Tonhöhe, zeigt aber sehr schnell, wenn ein klingender Ton neu angeschlagen wird.
const KURZ = 4096;
function kurzMessen(daten, hertz, rate) {
  const c = 2 * Math.cos((2 * Math.PI * hertz) / rate);
  const start = daten.length - KURZ;
  let a = 0;
  let b = 0;
  for (let i = 0; i < KURZ; i++) {
    const neu = daten[start + i] * FENSTERFORM[i * (KLANGFENSTER / KURZ)] + c * a - b;
    b = a;
    a = neu;
  }
  return Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / KURZ;
}

// Vergleicht für eine Frequenz die zweite Hälfte des Messfensters mit der ersten.
// mal: so viel stärker wurde sie, phase: um so viel ist die Schwingung weitergelaufen
function haelftenVergleichen(daten, hertz, rate) {
  const w = (2 * Math.PI * hertz) / rate;
  const c = 2 * Math.cos(w);
  const teil = (start) => {
    let a = 0;
    let b = 0;
    for (let i = 0; i < KURZ; i++) {
      const neu = daten[start + i] * FENSTERFORM[i * (KLANGFENSTER / KURZ)] + c * a - b;
      b = a;
      a = neu;
    }
    return { re: a - b * Math.cos(w), im: b * Math.sin(w) };
  };
  const [frueh, spaet] = [teil(daten.length - 2 * KURZ), teil(daten.length - KURZ)];
  const [vorher, jetzt] = [Math.hypot(frueh.re, frueh.im) / KURZ, Math.hypot(spaet.re, spaet.im) / KURZ];
  return { vorher, jetzt, mal: jetzt / (vorher + 1e-9), phase: Math.atan2(spaet.im, spaet.re) - Math.atan2(frueh.im, frueh.re) };
}
const drehung = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// Frequenz des k-ten Teiltons; bei echten Saiten liegen die oberen etwas zu hoch
const teilton = (ton, k) =>
  k * 440 * 2 ** ((ton - 69) / 12) * Math.sqrt(1 + 0.0003 * 2 ** ((ton - 60) / 10) * k * k);
const cents = (a, b) => Math.abs(1200 * Math.log2(a / b));

class Mehrklang {
  constructor(rate) {
    this.schritt = rate / KLANGFENSTER; // Abstand zweier Frequenzwerte in Hertz
    this.anzahl = Math.ceil(4500 / this.schritt);
    // Kaum ein Klavier ist genau gestimmt: Abweichung in Cent, wird beim Spielen gelernt
    this.stimmung = 0;
    this.zeiger = [0, 0];
    this.letzte = null; // vorige Messung, siehe ruhigZaehlen()
    this.ruhig = 0;
  }

  // Alle deutlichen Spitzen im Klang als { hertz, hoehe, alt }, die höchste hat 1.
  // vorher: Klang vor dem Anschlag. alt heißt: Diese Spitze klang schon vorher ähnlich stark
  spitzen(staerke, vorher = null) {
    const x = new Float32Array(this.anzahl + 1);
    for (let i = 0; i <= this.anzahl; i++) x[i] = Math.sqrt(staerke[i]);
    const liste = [];
    for (let i = Math.ceil(90 / this.schritt); i < this.anzahl; i++) {
      if (x[i] < x[i - 1] || x[i] <= x[i + 1]) continue;
      const [a, b, c] = [x[i - 1], x[i], x[i + 1]];
      if (b < 1.9 * this.grund(x, i)) continue; // geht im Rauschen unter
      const versatz = (a - c) / (2 * (a - 2 * b + c)) || 0;
      const frueher = vorher ? Math.sqrt(Math.max(vorher[i - 1], vorher[i], vorher[i + 1])) : 0;
      liste.push({ hertz: (i + versatz) * this.schritt, hoehe: b, alt: frueher > 0.6 * b });
    }
    const hoechste = Math.max(...liste.map((s) => s.hoehe), 1e-9);
    liste.forEach((s) => { s.hoehe /= hoechste; });
    const deutlich = liste.filter((s) => s.hoehe > 0.05);
    // Was schwächer ist, wäre an dieser Stelle nicht zu hören
    deutlich.boden = (hertz) => (1.9 * this.grund(x, Math.min(this.anzahl, Math.round(hertz / this.schritt)))) / hoechste;
    return deutlich;
  }

  // Mittlere Stärke rund um eine Stelle, also das Rauschen zwischen den Tönen
  grund(x, i) {
    const block = i >> 5;
    if (this.grundVon !== x) { this.grundVon = x; this.gruende = []; }
    return this.gruende[block] ??= (() => {
      const mitte = (block << 5) + 16;
      const werte = x.slice(Math.max(0, mitte - 48), mitte + 48).sort();
      return werte[werte.length >> 1];
    })();
  }

  // Wie weit liegen die Töne neben der üblichen Stimmung? Gilt bis knapp einen Viertelton
  stimmungLernen(spitzen) {
    let x = 0;
    let y = 0;
    for (const s of spitzen) {
      if (s.hertz < 180 || s.hertz > 1100 || s.hoehe < 0.3) continue;
      const winkel = 2 * Math.PI * 12 * Math.log2(s.hertz / 440);
      x += s.hoehe * Math.cos(winkel);
      y += s.hoehe * Math.sin(winkel);
    }
    this.zeiger = [this.zeiger[0] * 0.97 + x, this.zeiger[1] * 0.97 + y];
    this.stimmung = (100 * Math.atan2(this.zeiger[1], this.zeiger[0])) / (2 * Math.PI);
  }

  stimmfaktor() {
    return 2 ** (this.stimmung / 1200);
  }

  gestimmt(spitzen) {
    const faktor = this.stimmfaktor();
    const neu = spitzen.map((s) => ({ ...s, hertz: s.hertz / faktor }));
    neu.boden = spitzen.boden;
    return neu;
  }

  // So oft in Folge blieben die Tonhöhen gleich. Beim Klavier stehen sie still, beim Sprechen
  // gleiten sie.
  ruhigZaehlen(spitzen) {
    const stark = [...spitzen].sort((a, b) => b.hoehe - a.hoehe).slice(0, 4);
    const gleich = this.letzte && stark.length >= 2
      && spitzen.filter((s) => s.hoehe > 0.3).length <= 25 // Rauschen hat viel mehr Spitzen
      && stark.slice(0, 3).every((s) => this.letzte.some((l) => cents(l.hertz, s.hertz) < 8));
    this.ruhig = gleich ? this.ruhig + 1 : 0;
    this.letzte = spitzen;
    return this.ruhig;
  }

  // Klingt deutlich ein Ton, dessen Name (egal in welcher Oktave) nicht gefragt ist?
  // grosszuegig: Was ein Oberton der gefragten Töne sein kann, gilt nicht als fremd
  fremderTon(spitzen, toene, grosszuegig = false) {
    const namen = new Set(toene.map((ton) => ton % 12));
    return spitzen.some((s) => {
      if (s.alt || s.hoehe < 0.35 || s.hertz < 120) return false;
      const ton = 69 + 12 * Math.log2(s.hertz / 440);
      if (namen.has(((Math.round(ton) % 12) + 12) % 12)) return false;
      if (Math.abs(ton - Math.round(ton)) > 0.4) return false;
      if (grosszuegig && toene.some((t) => {
        for (let k = 2; k <= 14; k++) if (cents(s.hertz, teilton(t, k)) < 40) return true;
        return false;
      })) return false;
      // Es könnte auch nur ein Oberton eines tieferen Tons sein
      return ![3, 5, 6, 7].some((k) => spitzen.some((t) => t.hoehe > 0.25 && cents(t.hertz * k, s.hertz) < 45));
    });
  }

  // Vergleicht den Klang mit den gefragten Tönen.
  // belege: je Ton 0 bis 1, wie sicher er klingt; fremd: Anteil, den sie nicht erklären
  pruefen(spitzen, toene) {
    const belege = toene.map((ton) => {
      let gefunden = 0;
      let moeglich = 0;
      let grundtonFehlt = false;
      for (let k = 1; k <= 8; k++) {
        const hertz = teilton(ton, k);
        if (hertz < 200) continue; // dort sind Nachbartöne kaum zu unterscheiden
        if (hertz > 4300) break;
        const spitze = spitzen.filter((s) => cents(s.hertz, hertz) < (hertz < 400 ? 35 : 25)).reduce((m, s) => Math.max(m, s.hoehe), 0);
        // Der Grundton muss auf jeden Fall zu hören sein, bei tiefen Tönen der zweite Teilton:
        // Handymikrofone nehmen den ersten dort kaum auf
        if ((k === 1 || (k === 2 && teilton(ton, 1) < 200)) && spitze < 0.15) grundtonFehlt = true;
        // Nur Stellen, an denen kein anderer gefragter Ton klingt, beweisen etwas
        const geteilt = toene.some((anderer) => {
          if (anderer === ton) return false;
          // Sehr hohe Töne haben kaum Obertöne: Dort zählt der Grundton, auch wenn ein tiefer
          // Ton an dieser Stelle einen leisen Oberton hat
          const bis = k === 1 && hertz > 1000 ? 3 : 12;
          for (let j = 1; j <= bis; j++) if (Math.abs(teilton(anderer, j) - hertz) < 3 * this.schritt) return true;
          return false;
        });
        if (geteilt) continue;
        if (k > 1 && spitzen.boden(hertz) > 0.25 / k) continue; // dort übertönt das Rauschen alles
        const gewicht = 1 / k;
        moeglich += gewicht;
        gefunden += gewicht * Math.min(1, spitze / (0.35 / k));
      }
      if (grundtonFehlt) return 0;
      // Bleiben nur leise Obertöne zum Vergleichen, ist einer davon Beleg genug
      if (moeglich < 0.5 && gefunden >= 0.3 * moeglich) return null;
      return gefunden / moeglich; // null: nicht von den anderen zu trennen
    });
    let alles = 0;
    let fremd = 0;
    for (const s of spitzen) {
      if (s.hoehe < 0.12) continue;
      alles += s.hoehe;
      let erklaert = false;
      for (const ton of toene) for (let k = 1; k <= 14; k++) if (cents(s.hertz, teilton(ton, k)) < 45) erklaert = true;
      if (!erklaert && !s.alt) fremd += s.hoehe;
    }
    return { belege, fremd: alles ? fremd / alles : 1 };
  }
}

// Hört auf Anschläge und meldet, ob der gefragte Zusammenklang gespielt wurde.
// gesucht() liefert { richtig, andereLage }: Listen von Zusammenklängen (je eine Tonliste).
// Ergebnis: "richtig", "lage" (richtige Töne, andere Lage), "teil" (es fehlt etwas) oder "falsch"
class Klangpruefung {
  constructor(rate, gesucht) {
    this.gesucht = gesucht;
    this.klang = new Mehrklang(rate);
    this.pegel = []; // Lautstärke der letzten Messungen
    this.ruhe = 0.001; // geschätztes Grundrauschen
    this.verlauf = []; // Klang der letzten Messungen, für den Vergleich mit vorher
    this.vorher = null;
    this.ruecksetzen();
  }

  ruecksetzen() {
    this.unstet = false;
    this.vorzeitig = false;
    this.anschlag = -1;
    this.spitze = 0;
    this.treffer = { richtig: 0, lage: 0, teil: 0, falsch: 0 };
    this.ruhig = 0; // so oft in Folge blieben die Tonhöhen gleich
    this.klang.letzte = null;
    return null;
  }

  verarbeiten(daten, zeit) {
    let summe = 0;
    for (let i = daten.length - 2048; i < daten.length; i++) summe += daten[i] ** 2;
    const pegel = Math.sqrt(summe / 2048);
    this.ruhe = ruheSchaetzen(this, pegel);
    // Nach einem Anschlag zählt nur ein kurzer Rückblick, sonst gilt er selbst als der nächste
    const zuletzt = this.anschlag < 0 ? this.pegel : this.pegel.slice(-4);
    const vorher = zuletzt.length ? Math.min(...zuletzt) : pegel;
    this.pegel.push(pegel);
    if (this.pegel.length > 6) this.pegel.shift();
    this.laut = pegel;

    const staerke = frequenzenMessen(daten);
    this.verlauf.push(staerke);
    if (this.verlauf.length > 4) this.verlauf.shift();
    const hoerbar = pegel > Math.max(0.0012, this.ruhe * 2.5);
    // Auch nacheinander angeschlagene Töne zählen: jeder Anschlag beginnt die Prüfung neu
    if (hoerbar && pegel > vorher * 1.25 && (this.anschlag < 0 || zeit - this.anschlag > 0.15)
      && (this.anschlag >= 0 || pegel > vorher * 1.6)) {
      this.ruecksetzen();
      this.anschlag = zeit;
      this.vorher = this.verlauf[0];
    }
    if (this.anschlag < 0) return null;
    const { richtig, andereLage } = this.gesucht();
    // Vor der Aufgabe angeschlagen: Das darf schon richtig sein, aber kein Fehler
    if (!richtig.length) this.vorzeitig = true;
    const seit = zeit - this.anschlag;
    if (seit < 0.12) this.spitze = Math.max(this.spitze, pegel);
    else if (pegel > this.spitze * 1.2) this.unstet = true; // ein Klavierton wird nicht lauter
    if (pegel < this.ruhe * 1.5 || seit > 1.2) return this.ruecksetzen();
    if (seit < 0.1) return null; // bis genug vom Anschlag im Messfenster ist

    const roh = this.klang.spitzen(staerke, this.vorher);
    this.ruhig = this.klang.ruhigZaehlen(roh);
    if (this.ruhig >= 1) this.klang.stimmungLernen(roh);
    const spitzen = this.klang.gestimmt(roh);
    const passt = (toene) => {
      const { belege, fremd } = this.klang.pruefen(spitzen, toene);
      return fremd <= 0.2 && belege.every((b) => b === null || b >= 0.7) && !this.klang.fremderTon(spitzen, toene);
    };
    let art = "";
    if (richtig.some(passt)) art = "richtig";
    else if (andereLage.some(passt)) art = "lage";
    else {
      const fremd = Math.min(1, ...richtig.map((toene) => this.klang.pruefen(spitzen, toene).fremd));
      if (fremd <= 0.18) art = "teil";
      // Nur ein klar falscher Ton zählt als Fehler, sonst lieber nichts melden
      else if (!richtig.length || !this.klang.fremderTon(spitzen, richtig[0])) art = "unklar";
    }
    if (!art) art = "falsch";
    // Eine einzelne unsichere Messung wirft das richtige Ergebnis nicht gleich um
    const richtigBisher = this.treffer.richtig;
    for (const name of Object.keys(this.treffer)) this.treffer[name] = name === art ? this.treffer[name] + 1 : 0;
    if (art !== "richtig") this.treffer.richtig = Math.max(0, richtigBisher - 1);

    let ergebnis = null;
    if (this.treffer.richtig >= 4 && this.ruhig >= 2) ergebnis = "richtig";
    else if (this.treffer.lage >= 6) ergebnis = "lage";
    else if (seit > 0.6 && this.ruhig >= 10) { // Zeit lassen, falls noch Töne dazukommen
      if (this.treffer.teil >= 8) ergebnis = "teil";
      else if (this.treffer.falsch >= 6) ergebnis = "falsch";
    }
    if ((this.vorzeitig || this.unstet) && ergebnis !== "richtig") return null;
    if (ergebnis) {
      this.ruecksetzen();
      this.pegel = [pegel];
    }
    return ergebnis;
  }

}

// ---------- Beim Spielen eines Stücks mithören ----------
// Woran ein neuer Anschlag zu erkennen ist, abgestimmt mit vielen nachgestellten Klängen
const NEU = {
  mal: 1.45, // so viel stärker wird ein Teilton innerhalb eines Zehntels einer Sekunde
  spitze: 1.6, // und mindestens einer so viel
  gesamt: 1.15, // alle zusammen
  phaseMal: 0.8, drehung: 0.6, // oder er bleibt etwa gleich stark, schwingt aber anders weiter
  rest: 0.6, // höchstens so viel darf ungestört weiterklingen
  hoehe: 0.3, // so stark wie beim letzten Mal muss der Ton wenigstens sein
  laut: 0.03, // und im Verhältnis zum ganzen Klang
  ruhig: 1.2, wieder: 1.3, // ab wann der vorige Anschlag vorbei ist
  bis: 5, zahl: 2, tief: 2, // welche Teiltöne taugen: nicht verdeckt, zwei davon, ein tiefer
  eng: 3, dicht: 4, // ab wann ein Griff zu dicht ist, um den Ton einzeln zu messen
};

// Sind die meisten Teiltöne um den Faktor sprung stärker als vorher?
function gestiegen(jetzt, frueher, sprung) {
  const summe = (werte) => werte.reduce((x, y) => x + y, 0);
  const deutlich = Math.max(...jetzt) * 0.05;
  const zaehlt = jetzt.map((wert, i) => [wert, frueher[i]]).filter(([wert]) => wert > deutlich);
  return summe(jetzt) > summe(frueher) * sprung
    && zaehlt.filter(([wert, davor]) => wert > davor * (sprung - 0.1)).length >= zaehlt.length * 0.6;
}
const tiefste = (reihe) => reihe[0].map((_, i) => Math.min(...reihe.map((werte) => werte[i])));

// Achtet auf einen Schritt { toene, klingend, klaenge }. toene müssen neu angeschlagen werden,
// klingend sind gehaltene oder eben gespielte Töne: Sie dürfen, müssen aber nicht klingen.
class SchrittHoerer {
  // zuegig: Bei flüssigem Spiel genügt eine kürzere Bestätigung, Sprache stört dann kaum
  constructor(pruefung, schritt, zuegig = false, auchKlingend = []) {
    this.zuegig = zuegig;
    this.pruefung = pruefung;
    this.klang = pruefung.klang;
    this.schritt = { ...schritt, klingend: [...new Set([...schritt.klingend, ...auchKlingend])] };
    this.treffer = 0;
    this.messungen = 0;
    this.stellen = schritt.toene.map((ton) => this.stellenFinden(ton, this.schritt));
    // Was eben erst gespielt wurde, klingt oft noch nach, auch wenn andere Tasten dazwischen lagen
    const eben = [...pruefung.nachklang.keys()];
    schritt.toene.forEach((ton, i) => {
      const s = this.stellen[i];
      const grund = teilton(ton, 1);
      s.nach = eben.some((t) => t === ton || Array.from({ length: 12 }, (_, k) => teilton(t, k + 1)).some((h) => cents(h, grund) < 40));
      s.frisch = !s.nach; // sonst muss der alte Anschlag erst vorbei sein
      s.neu = false;
      // Obertöne, die sich mit anderen Tönen überdecken, sagen über diesen hier nichts aus
      const alle = [1, 2, 3, 4, 5, 6].map((k) => ({ k, hertz: teilton(ton, k), phase: null })).filter(({ hertz }) => hertz > 90 && hertz < 4300);
      const eigene = (andere) => alle.filter(({ hertz }) => !andere.some((t) => {
        for (let j = 1; j <= NEU.bis; j++) if (Math.abs(teilton(t, j) - hertz) < 3 * this.klang.schritt) return true;
        return false;
      }));
      const uebrige = schritt.toene.filter((t) => t !== ton);
      const klingende = this.schritt.klingend.filter((t) => t !== ton);
      const frei = eigene([...uebrige, ...klingende]);
      // In dichten Griffen ist der Ton gar nicht einzeln zu messen: Dann zählt wie sonst der Anstieg
      if (frei.length < NEU.eng && this.schritt.klingend.length + schritt.toene.length >= NEU.dicht) s.nach = false;
      s.proben = [eigene([...uebrige, ...klingende]), eigene(klingende), eigene(uebrige)].find((l) => l.length >= NEU.zahl && l[0].k <= NEU.tief) || alle;
      // Beim Verklingen schwankt ein Ton und wird kurz wieder lauter, aber nie so laut wie ein neuer
      const damals = pruefung.nachklang.get(ton)?.staerken;
      s.mindestens = damals ? Math.max(...s.proben.map(({ k }) => damals[k - 1])) * NEU.hoehe : 0;
      // Bei schnellem Spiel klingt der Ton oft schon, bevor er dran ist: zurückschauen, aber nur
      // bis der vorige Schritt und der letzte Anschlag derselben Taste vorbei waren
      const ab = Math.max(pruefung.letzterAnschlag, pruefung.nachklang.get(ton)?.zeit ?? -1) + ANSCHLAGDAUER;
      for (const { daten, zeit, lauter } of pruefung.zuvor) {
        if (zeit <= ab) continue;
        if (s.nach && !s.neu) this.neuAnschlagSuchen(s, daten, zeit);
        
      }
    });
  }

  // Klingt der Ton nur nach, oder wurde er wirklich neu angeschlagen? Beim Anschlag wird er
  // schlagartig stärker oder die Schwingung setzt neu an, und zwar beim Grundton und den meisten
  // Obertönen zugleich. Klopfen trifft nur einzelne, das Nachregeln der Lautstärke im Handy ist langsam.
  neuAnschlagSuchen(s, daten, zeit) {
    const faktor = this.klang.stimmfaktor();
    const werte = s.proben.map((p) => ({ p, ...haelftenVergleichen(daten, p.hertz * faktor, this.pruefung.rate) }));
    const staerkster = Math.max(...werte.map((w) => Math.max(w.jetzt, w.vorher)));
    const mal = werte.reduce((x, w) => x + w.jetzt, 0) / (werte.reduce((x, w) => x + w.vorher, 0) + 1e-9);
    if (!s.frisch) {
      s.tief = Math.min(s.tief ?? mal, mal);
      // Ruhig geworden, oder es steigt schon wieder: Das ist der nächste Anschlag
      if (mal >= NEU.ruhig && mal < s.tief * NEU.wieder) return;
      s.frisch = true;
    }
    const neu = (w) => w.mal > NEU.mal || (w.p.phase !== null && w.mal > NEU.phaseMal && drehung(w.phase, w.p.phase) > NEU.drehung);
    // Das Neue muss stärker sein als das, was ungestört weiterklingt. Geräusche heben nur leise
    // Obertöne an. Eine höhere Oktave trifft nur jeden zweiten, die Quinte darüber jeden dritten.
    const ueberwiegt = (liste) => {
      let [altes, neues] = [0, 0];
      for (const w of liste) if (neu(w)) neues += w.jetzt; else altes += w.vorher;
      return neues > 0 && altes <= neues * NEU.rest;
    };
    if (mal > NEU.gesamt && Math.max(...werte.map((w) => w.jetzt)) > s.mindestens && staerkster > this.pruefung.laut * NEU.laut
      && werte.some((w) => w.mal > NEU.spitze && w.jetzt > staerkster * 0.1)
      && [1, 2, 3].map((n) => werte.filter((w) => n === 1 || w.p.k % n)).every((l) => !l.length || ueberwiegt(l))) {
      s.neu = true;
      s.seit = zeit;
    }
    // Solange der Ton ruhig klingt, merken, wie schnell er schwingt
    for (const w of werte) if (w.mal < 1.1 && w.mal > 0.5) w.p.phase = w.phase;
  }

  vergessen() {
    this.treffer = 0;
    this.stellen.forEach((s) => { s.da = false; s.neu = false; s.seit = null; });
  }

  // Liefert true, sobald der Schritt sicher gespielt wurde
  hoeren({ staerke, daten, spitzen, letzte, lauter }) {
    this.anschlaegeSuchen(staerke, daten, lauter);
    const { toene } = this.schritt;
    this.passt = this.klingt(spitzen, toene);
    // Erst ab dem Anschlag zählen, denn verwandte Töne können schon vorher klingen
    if (!this.angeschlagen(this.schritt)) this.treffer = 0;
    else if (this.passt && letzte && this.stehen(spitzen, letzte, toene)) this.treffer++;
    else this.treffer = Math.max(0, this.treffer - 1);
    return this.treffer >= (this.zuegig ? 2 : 3);
  }

  // sicher: Jeder Ton muss sich eindeutig von den mitklingenden trennen lassen
  klingt(spitzen, gefragt, sicher = false) {
    const alle = [...new Set([...gefragt, ...this.schritt.klingend])];
    const { belege } = this.klang.pruefen(spitzen, alle);
    if (!belege.slice(0, gefragt.length).every((b) => (b === null ? !sicher : b >= 0.6))) return false;
    // Wer zügig spielt, schlägt den nächsten Schritt schon an: Auch der ist nicht fremd
    const bekannt = sicher ? alle : [...new Set([...alle, ...(this.schritt.naechster?.toene || [])])];
    return this.klang.pruefen(spitzen, bekannt).fremd <= 0.3 && !this.klang.fremderTon(spitzen, bekannt, true);
  }

  // An welchen Teiltönen erkennt man, dass genau dieser Ton neu angeschlagen wurde?
  stellenFinden(ton, { toene, klingend }) {
    const eigene = [1, 2, 3, 4, 5, 6].map((k) => teilton(ton, k)).filter((h) => h > 90 && h < 4300);
    // bis: Obertöne anderer Töne stören nur bis zu dieser Nummer, die höheren sind viel leiser
    const frei = (andere, bis = () => 12) => eigene.filter((hertz) => !andere.some((a) => {
      for (let j = 1; j <= bis(hertz); j++) if (Math.abs(teilton(a, j) - hertz) < 3 * this.klang.schritt) return true;
      return false;
    }));
    const uebrige = toene.filter((t) => t !== ton);
    let hertz = klingend.includes(ton) ? [] : frei([...uebrige, ...klingend]);
    // Hohe Melodie über tiefem Bass: Der Grundton ist dort oft auch ein Oberton des Basses, aber
    // viel stärker als dieser. Sonst blieben nur sehr leise Stellen als Beweis.
    const nurLeise = () => !klingend.includes(ton) && Math.min(...hertz) > 1.5 * eigene[0];
    const locker = (h) => 3 * Math.round(h / eigene[0]) - 1;
    if (nurLeise()) hertz = frei([...uebrige, ...klingend], locker);
    // Im Oktavgriff verdeckt der untere Ton den oberen: Dann zählt der gemeinsame Anstieg
    if (nurLeise() && uebrige.some((t) => (ton - t) % 12 === 0)) hertz = frei(klingend, locker);
    if (!hertz.length && !klingend.includes(ton)) hertz = frei(klingend);
    // Nur sehr hohe Obertöne wären zu schwach als Beweis
    if (Math.min(...hertz) > 4.5 * eigene[0]) hertz = [];
    // Derselbe Ton (oder seine Oktave) klingt noch: Dann zählt nur ein frischer Anstieg
    const wiederholt = !hertz.length;
    // Teilt der Ton nur Obertöne mit anderen, wird er beim Anschlag trotzdem deutlich stärker
    const verwandt = wiederholt && !klingend.some((t) => (t - ton) % 12 === 0);
    return { hertz: wiederholt ? eigene : hertz, wiederholt, verwandt, reihe: [], da: false };
  }

  // Wird ein Ton, der noch klingt, innerhalb weniger Messungen wieder lauter?
  anstiegSuchen(s, daten, lauter, zeit) {
    s.reihe.push(s.hertz.map((h) => kurzMessen(daten, h * this.klang.stimmfaktor(), this.pruefung.rate)));
    if (s.reihe.length > 6) s.reihe.shift();
    if (s.da || !lauter || !gestiegen(s.reihe[s.reihe.length - 1], tiefste(s.reihe), 1.4)) return;
    s.da = true;
    s.seit ??= zeit;
  }

  // Ein echter Anschlag hebt die meisten Teiltöne an. Schwebungen zwischen gehaltenen Tönen
  // lassen dagegen nur einzelne an- und abschwellen.
  anschlaegeSuchen(staerke, daten, lauter) {
    const { verlauf } = this.pruefung;
    let staerkste = 0;
    for (let i = 0; i < this.klang.anzahl; i++) staerkste = Math.max(staerkste, staerke[i]);
    const faktor = this.klang.stimmfaktor();
    const beiHertz = (klang, hertz) => {
      const i = Math.round((hertz * faktor) / this.klang.schritt);
      return Math.max(klang[i - 1], klang[i], klang[i + 1]);
    };
    this.messungen++;
    for (const s of this.stellen) {
      if (s.nach && !s.neu) this.neuAnschlagSuchen(s, daten, this.pruefung.jetzt);
      if (s.wiederholt) this.anstiegSuchen(s, daten, lauter, this.pruefung.jetzt);
      if (s.da) continue;
      if (!s.da && (!s.wiederholt || (s.verwandt && lauter))) {
        const jetzt = s.hertz.map((h) => beiHertz(staerke, h));
        // Bei verwandten Tönen zählt der Vergleich erst ab diesem Schritt
        const reihe = (s.verwandt ? verlauf.slice(-this.messungen) : verlauf)
          .map((alt) => s.hertz.map((h) => beiHertz(alt, h)));
        s.da = Math.max(...jetzt) > staerkste * 0.06 && gestiegen(jetzt, tiefste(reihe), 1.6);
        if (s.da) s.seit ??= this.pruefung.jetzt;
      }
    }
  }

  // Jede Hand muss neu gespielt haben. Bei Akkorden reichen zwei von drei deutlichen Anschlägen,
  // denn ob alle Töne klingen, wird ohnehin geprüft.
  angeschlagen({ toene, klaenge }) {
    // Wurde ein Ton sicher neu angeschlagen, genügt bei den anderen ein Anstieg
    const sicher = this.stellen.some((s) => (s.nach ? s.neu : s.da));
    const gilt = (s) => (s.nach ? s.neu || (sicher && s.da) : s.da);
    return klaenge.every((klang) => {
      const da = klang.toene.filter((t) => gilt(this.stellen[toene.indexOf(t.midi)])).length;
      return da >= Math.ceil(klang.toene.length * 0.6);
    });
  }

  // Stehen die gefragten Töne still? Beim Sprechen gleiten sie
  stehen(spitzen, letzte, toene) {
    const ruhig = (ton, k) => {
      const nah = (liste) => liste.find((s) => cents(s.hertz, teilton(ton, k)) < 40);
      const [a, b] = [nah(spitzen), nah(letzte)];
      return a && b && cents(a.hertz, b.hertz) < (this.zuegig ? 12 : toene.length === 1 ? 5 : 8);
    };
    // Von ganz tiefen Tönen sind erst die höheren Obertöne zu messen
    return toene.every((ton) => ruhig(ton, 1) || ruhig(ton, 2) || (ton < 33 && (ruhig(ton, 3) || ruhig(ton, 4))));
  }
}

// Ab wann eine Hand sicher mitklingt und bis wann sie wohl fehlt, siehe mitklangMessen in piano.js
const HAND_SICHER = 4;
const HAND_FEHLT = 1;

// gesucht() liefert den Schritt, der dran ist, oder null. schritt.naechster ist der danach.
// Ergebnis: "richtig", "oktave" (richtig, aber andere Oktave), "falsch" oder "nachgeholt":
// Bei zügigem Spiel wurden ueberhoert Schritte überhört, die beiden danach waren aber sicher zu hören.
// "hand": Eine der beiden Hände fehlt wohl. Das geht nur mit einem registrierten Piano.
const RUECKBLICK = 10; // Messungen, zusammen 0,3 Sekunden
const WEITER_VORN = 6; // höchstens so viele Schritte dürfen beim Weiterspielen überhört werden
const ANSCHLAGDAUER = 0.13; // so lange wird ein eben bemerkter Anschlag in der Messung noch stärker
const NACHKLANG = 6; // so viele Sekunden kann ein Ton nachklingen, mit Pedal auch lange
class Mitspielpruefung {
  constructor(rate, gesucht, pianos = []) {
    this.wahl = new PianoWahl(pianos); // aus piano.js
    this.rate = rate;
    this.gesucht = gesucht;
    this.klang = new Mehrklang(rate);
    this.verlauf = []; // Klang der letzten Messungen
    this.pegel = [];
    this.ruhe = 0.001;
    this.ruhig = 0;
    this.schritt = null;
    this.letzte = null; // Spitzen der vorigen Messung
    this.anschlag = -1;
    this.jetzt = 0;
    this.letzterAnschlag = -1; // wann der letzte gewertete Schritt angeschlagen wurde
    this.zuvor = []; // die letzten Messfenster: { daten, zeit }
    this.nachklang = new Map(); // zuletzt gespielte Töne -> wann
    this.gespielt = []; // die letzten gehörten Schritte: { schritt, zeit }
    this.voraus = null;
  }

  neuerSchritt(schritt) {
    this.zweifelSeit = null;
    this.nachgefragt = false;
    this.schritt = schritt;
    this.anschlag = -1;
    this.gemeldet = false;
    // Beginnt man von vorne, ist das bisherige Tempo nichts mehr wert
    if (this.gespielt.length && this.gespielt[this.gespielt.length - 1].schritt.naechster !== schritt) this.gespielt = [];
    this.hoerer = schritt && new SchrittHoerer(this, schritt, this.tempo() !== null);
    this.vorausschauen();
  }

  // Sekunden je Viertel, wenn gerade zügig gespielt wird, sonst null
  tempo() {
    if (this.gespielt.length < 4) return null;
    const [erster, letzter] = [this.gespielt[this.gespielt.length - 4], this.gespielt[this.gespielt.length - 1]];
    const dauer = letzter.zeit - erster.zeit;
    const jeViertel = dauer / (letzter.schritt.beginn - erster.schritt.beginn);
    return dauer / 3 <= 0.55 || jeViertel <= 0.52 ? jeViertel : null;
  }

  // Wie schnell und wohin geht es gerade? Einzelne zu spät erkannte Schritte stören dabei nicht.
  // Ergebnis: { tempo: Sekunden je Viertel, wann(schritt), spaet(schritt) } oder null
  spielfluss() {
    const alle = this.gespielt;
    if (alle.length < 4) return null;
    const mitte = (liste) => liste.sort((a, b) => a - b)[liste.length >> 1];
    const tempo = mitte(alle.slice(1).map((g, i) => (g.zeit - alle[i].zeit) / (g.schritt.beginn - alle[i].schritt.beginn)));
    const beginn = mitte(alle.map((g) => g.zeit - g.schritt.beginn * tempo));
    const { schritt, zeit } = alle[alle.length - 1];
    const wann = (s) => beginn + s.beginn * tempo;
    return { tempo, letzter: schritt, wann, spaet: (s) => Math.max(wann(s), zeit + (s.beginn - schritt.beginn) * tempo) };
  }

  // Bereitet vor, dass der Schritt überhört wird: Dann müssen die beiden danach kommen
  // davor: der vorige Versuch. Klappte er nicht, wird noch etwas weiter vorn gesucht
  vorausschauen(davor = null) {
    this.voraus = null;
    const fluss = davor ? davor.fluss : this.spielfluss();
    if (!fluss || !this.schritt) return;
    // Kommt dasselbe mehrmals, ist beim Hören immer der jetzige Schritt gemeint. Erst der nächste
    // andere verrät, dass etwas überhört wurde
    let eins = davor ? davor.eins.naechster : this.schritt.naechster;
    let anzahl = davor ? davor.anzahl + 1 : 1;
    while (eins && anzahl < WEITER_VORN && eins.toene.every((ton) => this.schritt.toene.includes(ton))) {
      eins = eins.naechster;
      anzahl++;
    }
    if (anzahl > WEITER_VORN || !eins?.naechster || eins.toene.every((ton) => this.schritt.toene.includes(ton))) return;
    this.voraus = {
      hoerer: new SchrittHoerer(this, eins, true, fluss.letzter.toene),
      eins,
      fluss,
      anzahl, // so viele Schritte wurden dann überhört
      gehoert: false,
      // Viel zu früh hieße: Es wurde etwas ausgelassen oder falsch gespielt
      ab: fluss.wann(eins) - 0.3 * (eins.beginn - fluss.letzter.beginn) * fluss.tempo,
      bis: [fluss.spaet(eins) + 0.35, fluss.spaet(eins.naechster) + 0.4],
    };
  }

  // Liefert true, wenn beide folgenden Schritte rechtzeitig zu hören waren
  vorausHoeren(messung, zeit) {
    const v = this.voraus;
    if (zeit > v.bis[v.gehoert ? 1 : 0]) {
      if (v.gehoert) this.gespielt = this.gespielt.filter((g) => g.schritt !== v.eins);
      this.vorausschauen(v);
      return false;
    }
    if (!v.hoerer.hoeren(messung)) return false;
    if (v.gehoert) {
      this.ueberhoert = v.anzahl;
      this.merken(v.eins.naechster, zeit, v.hoerer);
      return true;
    }
    if (zeit < v.ab) { this.vorausschauen(v); return false; }
    v.gehoert = true;
    this.merken(v.eins, zeit, v.hoerer);
    v.hoerer = new SchrittHoerer(this, v.eins.naechster, true);
    return false;
  }

  // Wie deutlich klingt bei einem Schritt für beide Hände die undeutlichere mit?
  // null: Das ist hier nicht zu entscheiden
  schwaechereHand({ klaenge, toene, klingend }) {
    const piano = this.wahl.aktiv;
    if (!piano || klaenge.length < 2) return null;
    const bilder = this.verlauf.slice(-3);
    const haende = klaenge.map((klang) => {
      const eigene = klang.toene.map((t) => t.midi);
      const andere = [...new Set([...toene, ...klingend])].filter((t) => !eigene.includes(t));
      const werte = eigene.map((ton) => {
        const einzeln = bilder.map((b) => mitklangMessen(this.klang, b, piano, ton, andere)).filter((w) => w !== null);
        return einzeln.length ? einzeln.reduce((x, y) => x + y, 0) / einzeln.length : null;
      }).filter((w) => w !== null);
      return werte.length ? Math.max(...werte) : Infinity;
    });
    return Math.min(...haende);
  }

  // Kurz nach dem Anschlag ist der Klang noch undeutlich. Im Zweifel wird darum einen
  // Augenblick länger zugehört, bevor es heißt, dass eine Hand fehlt.
  handPruefen(schritt, zeit, still) {
    const wert = still ? null : this.schwaechereHand(schritt);
    if (wert === null || wert > HAND_SICHER) return "richtig";
    if (this.zweifelSeit === null) {
      this.zweifelSeit = zeit;
      this.zweifel = [];
    }
    this.zweifel.push(wert);
    if (zeit - this.zweifelSeit < 0.2) return null;
    this.zweifelSeit = null;
    if (this.zweifel.reduce((x, y) => x + y, 0) / this.zweifel.length > HAND_FEHLT) return "richtig";
    this.nachgefragt = true; // nur einmal je Schritt, damit man bei einem Irrtum nicht hängen bleibt
    this.gemeldet = true;
    this.hoerer = new SchrittHoerer(this, schritt, false, schritt.toene);
    return "hand";
  }

  // Der Schritt ist geschafft
  abschliessen(schritt, staerke, zeit) {
    this.wahl.vergleichen(this.klang, staerke, schritt.toene, schritt.klingend);
    // Der folgende Schritt war dann wohl doch noch nicht zu hören
    if (this.voraus?.gehoert) this.gespielt = this.gespielt.filter((g) => g.schritt !== this.voraus.eins);
    this.merken(schritt, zeit, this.hoerer);
    return "richtig";
  }

  // So stark klingen gerade die einzelnen Teiltöne eines Tons
  teiltonStaerken(ton) {
    return [1, 2, 3, 4, 5, 6].map((k) => kurzMessen(this.daten, teilton(ton, k) * this.klang.stimmfaktor(), this.rate));
  }

  // hoerer: hat den Schritt gehört und weiß, wann jeder Ton angeschlagen wurde
  merken(schritt, zeit, hoerer) {
    const seit = schritt.toene.map((_, i) => (hoerer.stellen[i].nach && !hoerer.stellen[i].neu ? zeit : hoerer.stellen[i].seit ?? zeit));
    schritt.toene.forEach((ton, i) => this.nachklang.set(ton, { zeit: seit[i], staerken: this.teiltonStaerken(ton) }));
    this.letzterAnschlag = Math.min(...seit);
    for (const [ton, war] of this.nachklang) if (zeit - war.zeit > NACHKLANG) this.nachklang.delete(ton);
    this.gespielt.push({ schritt, zeit });
    if (this.gespielt.length > 8) this.gespielt.shift();
  }

  verarbeiten(daten, zeit) {
    let summe = 0;
    for (let i = daten.length - 2048; i < daten.length; i++) summe += daten[i] ** 2;
    const pegel = Math.sqrt(summe / 2048);
    this.ruhe = ruheSchaetzen(this, pegel);
    this.laut = pegel;
    this.daten = daten;
    this.jetzt = zeit;
    const vorher = this.pegel.length ? Math.min(...this.pegel) : pegel;
    this.pegel.push(pegel);
    if (this.pegel.length > 4) this.pegel.shift();

    const staerke = frequenzenMessen(daten);
    this.verlauf.push(staerke);
    if (this.verlauf.length > 9) this.verlauf.shift();
    const schritt = this.gesucht();
    if (schritt !== this.schritt) this.neuerSchritt(schritt);
    const lauter = pegel > vorher * 1.08;
    this.zuvor.push({ daten: daten.slice(), zeit, lauter }); // eine Kopie, das Mikrofon füllt daten immer neu
    if (this.zuvor.length > RUECKBLICK) this.zuvor.shift();
    const still = pegel < Math.max(0.0012, this.ruhe * 2);
    if (schritt && this.zweifelSeit !== null) {
      const hand = this.handPruefen(schritt, zeit, still);
      return hand === "richtig" ? this.abschliessen(schritt, staerke, zeit) : hand;
    }
    if (!schritt || still) {
      this.anschlag = -1;
      this.hoerer?.vergessen();
      this.voraus?.hoerer.vergessen();
      return null;
    }
    if (pegel > vorher * 1.4 && (this.anschlag < 0 || zeit - this.anschlag > 0.15)) {
      this.anschlag = zeit;
      this.vorher = this.verlauf[Math.max(0, this.verlauf.length - 4)];
      this.falsch = 0;
      this.oktave = 0;
      this.gemeldet = false;
    }

    const roh = this.klang.spitzen(staerke, this.anschlag < 0 ? this.verlauf[0] : this.vorher);
    this.ruhig = this.klang.ruhigZaehlen(roh);
    if (this.ruhig >= 1) this.klang.stimmungLernen(roh);
    const spitzen = this.klang.gestimmt(roh);
    const messung = { staerke, daten, spitzen, letzte: this.letzte, lauter };
    this.letzte = spitzen;

    if (this.voraus && this.vorausHoeren(messung, zeit)) return "nachgeholt";
    if (this.hoerer.hoeren(messung)) {
      // Klang inzwischen schon der nächste, gehört dieser Ton vielleicht zum übernächsten Schritt
      const { toene } = schritt;
      const doppelt = this.voraus?.gehoert && toene.some((t) => this.voraus.eins.naechster.toene.includes(t));
      if (doppelt) return null;
      if (this.nachgefragt || this.tempo() !== null) return this.abschliessen(schritt, staerke, zeit);
      const hand = this.handPruefen(schritt, zeit, false);
      return hand === "richtig" ? this.abschliessen(schritt, staerke, zeit) : hand;
    }

    // Fehler nur melden, wenn der Klang nach einem deutlichen Anschlag ruhig steht
    if (this.anschlag < 0 || this.gemeldet || zeit - this.anschlag < 0.2 || this.voraus?.gehoert) return null;
    if (zeit - this.anschlag > 1.2) { this.anschlag = -1; return null; }
    const { toene, klingend } = schritt;
    const { passt } = this.hoerer;
    const verschoben = !passt && [-24, -12, 12, 24].some((d) => this.hoerer.klingt(spitzen, toene.map((t) => t + d), true));
    this.oktave = verschoben ? this.oktave + 1 : 0;
    const fremd = !passt && !verschoben && this.klang.fremderTon(spitzen, [...toene, ...klingend], true);
    this.falsch = fremd ? this.falsch + 1 : 0;
    if (zeit - this.anschlag < 0.45 || this.ruhig < 8) return null;
    const ergebnis = this.oktave >= 6 ? "oktave" : this.falsch >= 6 ? "falsch" : null;
    if (ergebnis) this.gemeldet = true;
    return ergebnis;
  }
}
