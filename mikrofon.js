"use strict";

// ---------- Tonerkennung ----------
// Findet heraus, welcher einzelne Klavierton gerade angeschlagen wurde. Der Ton selbst
// wird nur im Gerät ausgewertet, nichts wird aufgenommen oder verschickt.
const FENSTER = 4096; // so viele Messwerte werden auf einmal untersucht
const MESSABSTAND = 0.03; // Sekunden zwischen zwei Messungen

// Tonhöhe als (gebrochene) Tonnummer. Gesucht wird die Verschiebung, bei der das Signal
// sich selbst am ähnlichsten ist, also die Länge einer Schwingung (McLeod-Verfahren).
function tonhoeheMessen(daten, rate) {
  const n = daten.length;
  const laengste = Math.min(n - 512, Math.ceil(rate / 26));
  const aehnlich = new Float32Array(laengste + 1);
  let energie = 0;
  for (let i = 0; i < n; i++) energie += 2 * daten[i] * daten[i];
  for (let v = 0; v <= laengste; v++) {
    let summe = 0;
    for (let i = 0, ende = n - v; i < ende; i++) summe += daten[i] * daten[i + v];
    aehnlich[v] = energie > 1e-9 ? (2 * summe) / energie : 0;
    energie -= daten[v] * daten[v] + daten[n - 1 - v] * daten[n - 1 - v];
  }

  // Höchster Punkt jedes Hügels nach dem ersten Nulldurchgang
  const gipfel = [];
  let v = 1;
  while (v <= laengste && aehnlich[v] > 0) v++;
  while (v < laengste) {
    while (v < laengste && aehnlich[v] <= 0) v++;
    let beste = v;
    while (v < laengste && aehnlich[v] > 0) {
      if (aehnlich[v] > aehnlich[beste]) beste = v;
      v++;
    }
    if (beste < laengste && aehnlich[beste] >= aehnlich[beste - 1] && aehnlich[beste] >= aehnlich[beste + 1]) gipfel.push(gipfelGenau(aehnlich, beste));
  }
  if (!gipfel.length) return null;

  const hoechster = Math.max(...gipfel.map((g) => g.wert));
  const erster = gipfel.find((g) => g.wert >= hoechster * 0.9);
  // Bei hohen Tönen ist eine Schwingung nur wenige Messwerte lang: über mehrere mitteln
  let laenge = erster.ort;
  for (let k = 2; k <= 8 && laenge * k < 400; k++) {
    const naechster = gipfel.find((g) => Math.abs(g.ort - laenge * k) < laenge * 0.2);
    if (!naechster) break;
    laenge = naechster.ort / k;
  }
  return { ton: 69 + 12 * Math.log2(rate / laenge / 440), klarheit: erster.wert };
}

// Findet den Gipfel auch zwischen zwei Messwerten
function gipfelGenau(werte, i) {
  if (i < 60) { // bei hohen Tönen genauer, weil die Hügel dort sehr schmal sind
    let bester = { ort: i, wert: werte[i] };
    for (let ort = i - 0.95; ort < i + 1; ort += 0.05) {
      let wert = 0;
      for (let k = i - 12; k <= i + 12; k++) {
        const x = Math.PI * (ort - k);
        const gewicht = Math.abs(x) < 1e-6 ? 1 : (Math.sin(x) / x) * (0.5 + 0.5 * Math.cos(x / 14));
        wert += werte[Math.abs(k)] * gewicht;
      }
      if (wert > bester.wert) bester = { ort, wert };
    }
    return bester;
  }
  const [a, b, c] = [werte[i - 1], werte[i], werte[i + 1]];
  const nenner = a - 2 * b + c;
  const versatz = nenner ? (a - c) / (2 * nenner) : 0;
  return { ort: i + versatz, wert: b - ((a - c) * versatz) / 4 };
}

// Hohe Töne sind kurz und leise, das Klopfen der Taste und Raumgeräusche überdecken sie.
// Deshalb wird bei Bedarf alles Tiefe herausgefiltert und noch einmal gemessen.
const AB_HOHEM_TON = 80;
function tonMessen(daten, rate) {
  const normal = tonhoeheMessen(daten, rate);
  if (normal && normal.klarheit >= 0.8) return normal;
  let gefiltert = daten;
  const a = Math.exp((-2 * Math.PI * 800) / rate);
  for (let runde = 0; runde < 3; runde++) {
    const neu = new Float32Array(daten.length);
    for (let i = 1; i < daten.length; i++) neu[i] = a * (neu[i - 1] + gefiltert[i] - gefiltert[i - 1]);
    gefiltert = neu;
  }
  const hoch = tonhoeheMessen(gefiltert.subarray(256), rate);
  return hoch && hoch.klarheit >= 0.7 && hoch.ton >= AB_HOHEM_TON ? hoch : null;
}

// Klingen zwei Töne zusammen, kann ein viel tieferer Ton vorgetäuscht werden, der gar nicht
// gespielt wurde. Ein echter Ton hat einen Grundton oder viele aufeinanderfolgende Obertöne.
function istEchterTon(daten, rate, ton) {
  const grund = 440 * 2 ** ((ton - 69) / 12);
  const staerken = [];
  for (let k = 1; k <= 8 && grund * k < rate / 2.2; k++) {
    const schritt = (2 * Math.PI * grund * k) / rate;
    let re = 0;
    let im = 0;
    for (let i = 0; i < daten.length; i++) {
      const fenster = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / daten.length);
      re += daten[i] * fenster * Math.cos(schritt * i);
      im += daten[i] * fenster * Math.sin(schritt * i);
    }
    staerken.push(Math.hypot(re, im));
  }
  const groesste = Math.max(...staerken);
  if (staerken[0] >= groesste * 0.25) return true;
  return staerken.slice(0, 6).filter((s) => s > groesste * 0.05).length >= 4;
}

// Meldet jeden Anschlag höchstens einmal. Damit Sprache und Geräusche nicht als Töne gelten,
// muss sich der Klang wie eine Klaviersaite verhalten: schlagartig beginnen, danach eine
// völlig ruhige Tonhöhe halten und dabei nicht lauter werden.
const STRENGE = {
  sprung: 1.6, // so viel lauter als kurz davor muss ein Anschlag sein
  beginn: 0.2, // spätestens nach so vielen Sekunden muss die Tonhöhe feststehen
  schwankung: 0.08, // erlaubte Schwankung in Halbtönen
  klarheit: 0.85,
  anstieg: 1.15, // so viel lauter darf der Ton nach dem Anschlag noch werden
  dauerErwartet: 5, // so viele Messungen muss der gesuchte Ton stabil sein
  dauerAnders: 9, // bei anderen Tönen länger, damit kein Geräusch als Fehler zählt
};

class Anschlagerkennung {
  // erwartet(ton) sagt, ob gerade nach diesem Ton gefragt ist
  constructor(rate, erwartet = () => false) {
    this.rate = rate;
    this.erwartet = erwartet;
    this.pegel = []; // Lautstärke der letzten Messungen
    this.ruhe = 0.001; // geschätztes Grundrauschen
    this.anschlag = -1; // Zeitpunkt des Anschlags, der gerade geprüft wird
    this.reihe = []; // Tonhöhen seit dem Anschlag
    this.letzter = null;
    this.letzteSpitze = 0;
    this.vorAnschlag = 0;
    this.spitze = 0;
  }

  verwerfen() {
    this.anschlag = -1;
    this.reihe = [];
    return null;
  }

  // Liefert die Tonnummer eines neu erkannten Tons, sonst null
  verarbeiten(daten, zeit) {
    let summe = 0;
    for (let i = daten.length - 2048; i < daten.length; i++) summe += daten[i] ** 2;
    const pegel = Math.sqrt(summe / 2048);
    this.ruhe = Math.max(0.0004, Math.min(pegel, this.ruhe * 1.01 + 1e-6));
    const vorher = this.pegel.length ? Math.min(...this.pegel) : pegel;
    this.pegel.push(pegel);
    if (this.pegel.length > 6) this.pegel.shift();
    this.laut = pegel;

    const hoerbar = pegel > Math.max(0.002, this.ruhe * 3);
    if (hoerbar && pegel > vorher * STRENGE.sprung && (this.anschlag < 0 || zeit - this.anschlag > 0.2)) {
      this.anschlag = zeit;
      this.vorAnschlag = vorher;
      this.spitze = pegel;
      this.reihe = [];
    }
    if (this.anschlag < 0) return null; // ohne Anschlag gibt es keinen neuen Ton
    const seit = zeit - this.anschlag;
    if (seit < 0.1) this.spitze = Math.max(this.spitze, pegel);
    else if (pegel > this.spitze * STRENGE.anstieg) return this.verwerfen();
    if (pegel < this.ruhe * 1.3) return this.verwerfen();
    if (seit < 0.05) return null; // bis der Anschlag das ganze Messfenster füllt

    const messung = tonMessen(daten, this.rate);
    const hoch = messung && messung.ton >= AB_HOHEM_TON;
    const brauchbar = messung && messung.ton > 20.5 && messung.ton < 109
      && messung.klarheit >= (hoch ? 0.7 : STRENGE.klarheit);
    const mitte = this.reihe[0];
    if (!brauchbar || (mitte !== undefined && Math.abs(messung.ton - mitte) > 0.5)) {
      if (seit > STRENGE.beginn) return this.verwerfen();
      this.reihe = [];
      if (!brauchbar) return null;
    }
    this.reihe.push(messung.ton);

    const ton = Math.round(messung.ton);
    let noetig = this.erwartet(ton) ? STRENGE.dauerErwartet : STRENGE.dauerAnders;
    if (ton >= 88) noetig = Math.ceil(noetig * 0.6); // sehr hohe Töne verklingen schnell
    if (this.reihe.length < noetig) return null;
    const letzte = this.reihe.slice(-noetig);
    if (Math.max(...letzte) - Math.min(...letzte) > STRENGE.schwankung) {
      return seit > STRENGE.beginn + noetig * MESSABSTAND ? this.verwerfen() : null;
    }
    if (!istEchterTon(daten, this.rate, messung.ton)) return this.verwerfen();
    // Klaviertöne schwanken beim Ausklingen. Derselbe Ton zählt nur bei klarem neuem Anschlag.
    if (ton === this.letzter
      && (this.spitze < this.vorAnschlag * 2 || this.spitze < this.letzteSpitze * 0.35)) return this.verwerfen();

    this.verwerfen();
    this.letzter = ton;
    this.letzteSpitze = this.spitze;
    this.pegel = [pegel];
    return ton;
  }
}

// ---------- Mikrofon ----------
// zustand: "aus", "startet", "an", "verboten" oder "fehlt"
const mikrofon = { zustand: "aus", strom: null, kontext: null, takt: 0, wach: null, quelle: null, messer: null };

// Solange das Metronom läuft, bleibt alles über 5000 Hz draußen. Darunter ändert sich fast nichts
let mikrofonGefiltert = false;
function mikrofonFiltern(an) {
  mikrofonGefiltert = an;
  const { kontext, quelle, messer } = mikrofon;
  if (!quelle) return;
  quelle.disconnect();
  let letzter = quelle;
  for (const guete of an ? [0.506, 0.561, 0.707, 1.101, 3.196] : []) {
    const filter = kontext.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 5000;
    filter.Q.value = 20 * Math.log10(guete); // die Güte wird hier in Dezibel angegeben
    letzter = letzter.connect(filter);
  }
  letzter.connect(messer);
}

// hoerer: { fenster, bauen(rate), ergebnis(wert) }. bauen liefert eine Erkennung mit der
// Funktion verarbeiten(daten, zeit), ergebnis bekommt alles, was sie meldet.
async function mikrofonStarten(hoerer, beiZustand, beiPegel) {
  mikrofonStoppen();
  const setzen = (zustand) => { mikrofon.zustand = zustand; beiZustand(zustand); };
  const Kontext = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !Kontext) return setzen("fehlt");
  setzen("startet");

  // Safari braucht für das Mikrofon eine andere Einstellung als fürs reine Abspielen
  if (navigator.audioSession) navigator.audioSession.type = "play-and-record";
  const kontext = new Kontext();
  mikrofon.kontext = kontext;
  tonAlt = true;
  try {
    // Die üblichen Verbesserungen für Sprache würden Klaviertöne verfälschen
    const strom = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (mikrofon.kontext !== kontext) { // inzwischen wieder verlassen
      strom.getTracks().forEach((spur) => spur.stop());
      return;
    }
    mikrofon.strom = strom;
    await kontext.resume();
    if (mikrofon.kontext !== kontext) return;
    const messer = kontext.createAnalyser();
    messer.fftSize = hoerer.fenster;
    Object.assign(mikrofon, { quelle: kontext.createMediaStreamSource(strom), messer });
    mikrofonFiltern(mikrofonGefiltert);
    const daten = new Float32Array(hoerer.fenster);
    const erkennung = hoerer.bauen(kontext.sampleRate);
    mikrofon.takt = setInterval(() => {
      if (kontext.state !== "running") { kontext.resume().catch(() => {}); return; }
      messer.getFloatTimeDomainData(daten);
      const wert = erkennung.verarbeiten(daten, kontext.currentTime);
      beiPegel(erkennung.laut);
      if (wert !== null) hoerer.ergebnis(wert);
    }, MESSABSTAND * 1000);
    // Fällt das Mikrofon weg (z. B. durch einen Anruf), kann man es neu einschalten
    strom.getTracks().forEach((spur) => {
      spur.onended = () => { mikrofonStoppen(); setzen("aus"); };
    });
    setzen("an");
    wachBleiben(kontext);
  } catch (fehler) {
    if (mikrofon.kontext !== kontext) return;
    mikrofonStoppen();
    setzen(fehler.name === "NotAllowedError" ? "verboten" : "fehlt");
  }
}

// Am Klavier berührt man das Display lange nicht, es soll trotzdem anbleiben
async function wachBleiben(kontext) {
  try {
    const wach = await navigator.wakeLock?.request("screen");
    if (mikrofon.kontext === kontext) mikrofon.wach = wach;
    else wach?.release();
  } catch { /* nicht überall möglich */ }
}

function mikrofonStoppen() {
  clearInterval(mikrofon.takt);
  mikrofon.strom?.getTracks().forEach((spur) => { spur.onended = null; spur.stop(); });
  mikrofon.kontext?.close().catch(() => {});
  mikrofon.wach?.release().catch(() => {});
  if (mikrofon.kontext && navigator.audioSession) navigator.audioSession.type = "playback";
  Object.assign(mikrofon, { zustand: "aus", strom: null, kontext: null, takt: 0, wach: null, quelle: null, messer: null });
}
