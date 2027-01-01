"use strict";

// ---------- Noten ----------
// Deutsche Namen: Der Ton vor dem hohen C heißt H.
const OKTAVE = [
  { name: "C" }, { name: "Cis/Des", schwarz: true },
  { name: "D" }, { name: "Dis/Es", schwarz: true },
  { name: "E" },
  { name: "F" }, { name: "Fis/Ges", schwarz: true },
  { name: "G" }, { name: "Gis/As", schwarz: true },
  { name: "A" }, { name: "Ais/B", schwarz: true },
  { name: "H" },
];
const MITTLERES_C = 60; // Tonnummer (MIDI); eine Oktave höher = +12
const TASTEN_PRO_OKTAVE = 13;

// Liefert die Noten ab einem Ton, z. B. notenAb(48, 13) für eine Oktave tiefer.
// stufe = Position im Notensystem, gezählt in Schritten ab dem mittleren C.
function notenAb(start, anzahl) {
  return Array.from({ length: anzahl }, (_, i) => {
    const midi = start + i;
    const weisseDavor = OKTAVE.slice(0, midi % 12 + 1).filter((n) => !n.schwarz).length - 1;
    const note = { ...OKTAVE[midi % 12], midi };
    note.stufe = Math.floor((midi - MITTLERES_C) / 12) * 7 + weisseDavor;
    // Bei genau einer Oktave kommt der erste Ton zweimal vor: links tief, rechts hoch
    if (anzahl === TASTEN_PRO_OKTAVE && i === 0) note.lang = `tiefes\u00a0${note.name}`;
    if (anzahl === TASTEN_PRO_OKTAVE && i === 12) note.lang = `hohes\u00a0${note.name}`;
    return note;
  });
}

// Oktaven zum Notenlesen, zwei je Hand. Noch tiefere und höhere bräuchten viele Hilfslinien
// oder Zusatzzeichen wie 8va und sind bewusst nicht dabei.
const OKTAVEN = [{ start: 36 }, { start: 48 }, { start: 60 }, { start: 72 }];

let NOTEN = [];        // Noten der sichtbaren Tasten
let UEBUNGSNOTEN = []; // davon die weißen
let aktuelleOktave = null;
const langerName = (note) => note.lang || note.name;

const $ = (id) => document.getElementById(id);

// ---------- Speicher (bleibt nach dem Schließen erhalten) ----------
function laden(schluessel, ersatz) {
  try {
    return JSON.parse(localStorage.getItem("klavier." + schluessel)) ?? ersatz;
  } catch {
    return ersatz;
  }
}
function speichern(schluessel, wert) {
  try {
    localStorage.setItem("klavier." + schluessel, JSON.stringify(wert));
    imOrdnerAblegen(schluessel);
  } catch { /* ohne Speicher läuft die App trotzdem */ }
}

// ---------- Ton ----------
let audio = null;
let ausgang = null;

let tonAlt = false; // Seit der Ausgang besteht, lief das Mikrofon. Am iPhone bleibt er dann oft stumm

// Safari erlaubt Ton erst nach einer Berührung und hält ihn z. B. nach Anrufen an.
function tonAktivieren() {
  if (audio && tonAlt && !mikrofon.kontext) {
    taktgeberStoppen();
    audio.close().catch(() => {});
    audio = null;
  }
  if (!audio) {
    const Kontext = window.AudioContext || window.webkitAudioContext;
    if (!Kontext) return;
    // Ton auch bei eingeschaltetem Stummmodus (ab iOS 16.4)
    if (navigator.audioSession && !mikrofon.kontext) navigator.audioSession.type = "playback";
    tonAlt = Boolean(mikrofon.kontext);
    audio = new Kontext();
    ausgang = audio.createDynamicsCompressor();
    ausgang.connect(audio.destination);
  }
  if (audio.state !== "running") audio.resume().catch(() => {});
}

// Wartet, bis wirklich Ton läuft. War eben noch das Mikrofon an, braucht das iPhone einen Moment
// zum Umschalten und danach einen Anstoß. Ergebnis: ob es geklappt hat
async function tonBereit(nachMikrofon) {
  const warten = (ms) => new Promise((fertig) => setTimeout(fertig, ms));
  const kontext = audio;
  if (!kontext) return false;
  if (nachMikrofon && navigator.audioSession) {
    await warten(250);
    await Promise.race([kontext.suspend().catch(() => {}), warten(300)]);
    kontext.resume().catch(() => {});
  }
  const davor = kontext.currentTime;
  for (let i = 0; i < 40; i++) {
    if (kontext.state === "running" && kontext.currentTime > davor) return true;
    if (kontext.state !== "running") kontext.resume().catch(() => {});
    await warten(50);
  }
  tonAlt = true; // beim nächsten Antippen mit einem neuen Ausgang versuchen
  return false;
}

// ---------- Klavieraufnahmen ----------
// Im Ordner "klang" liegt für jeden dritten Halbton eine Aufnahme (A0 bis C8).
// Die Töne dazwischen entstehen aus der nächstgelegenen Aufnahme.
const aufnahmen = new Map(); // Tonnummer der Aufnahme -> { puffer, beginn, pegel }
const amLaden = new Map();

const naechsteAufnahme = (midi) => 21 + 3 * Math.round((midi - 21) / 3);

function dateiname(midi) {
  const ton = { 0: "C", 3: "Ds", 6: "Fs", 9: "A" }[midi % 12];
  return `klang/${ton}${Math.floor(midi / 12) - 1}.mp3`;
}

// Kurze Stille am Dateianfang überspringen, damit der Ton sofort kommt
function anfangFinden(puffer) {
  const daten = puffer.getChannelData(0);
  const i = daten.findIndex((wert) => Math.abs(wert) > 0.004);
  return Math.max(0, i / puffer.sampleRate - 0.003);
}

// Kürzt eine Aufnahme auf 6 Sekunden und blendet sie am Ende aus. Das spart viel
// Arbeitsspeicher, wenn alle Oktaven geladen sind.
function kuerzen(original) {
  const rate = original.sampleRate;
  const laenge = Math.min(original.length, 6 * rate);
  const blende = Math.min(laenge, 1.5 * rate);
  const kurz = new AudioBuffer({ length: laenge, numberOfChannels: original.numberOfChannels, sampleRate: rate });
  for (let kanal = 0; kanal < original.numberOfChannels; kanal++) {
    const ziel = kurz.getChannelData(kanal);
    ziel.set(original.getChannelData(kanal).subarray(0, laenge));
    for (let i = 1; i <= blende; i++) ziel[laenge - i] *= i / blende;
  }
  return kurz;
}

// Gleicht Lautstärkeunterschiede zwischen den Aufnahmen aus (gemessen wie am
// iPhone-Lautsprecher, also linker und rechter Kanal zusammen)
function lautstaerkeAngleichen(puffer, beginn) {
  const links = puffer.getChannelData(0);
  const rechts = puffer.getChannelData(puffer.numberOfChannels - 1);
  const von = Math.floor(beginn * puffer.sampleRate);
  const bis = Math.min(links.length, von + puffer.sampleRate / 2);
  let summe = 0;
  for (let i = von; i < bis; i++) summe += ((links[i] + rechts[i]) / 2) ** 2;
  const pegel = Math.sqrt(summe / (bis - von));
  return Math.min(3, Math.max(0.8, 0.09 / pegel));
}

function aufnahmeLaden(midi) {
  const nr = naechsteAufnahme(midi);
  if (aufnahmen.has(nr)) return Promise.resolve();
  if (!amLaden.has(nr)) {
    amLaden.set(nr, (async () => {
      try {
        const antwort = await fetch(dateiname(nr));
        if (!antwort.ok) throw new Error(`Status ${antwort.status}`);
        const daten = await antwort.arrayBuffer();
        const puffer = kuerzen(await new OfflineAudioContext(2, 1, 44100).decodeAudioData(daten));
        const beginn = anfangFinden(puffer);
        aufnahmen.set(nr, { puffer, beginn, pegel: lautstaerkeAngleichen(puffer, beginn) });
      } catch (fehler) {
        console.warn("Aufnahme nicht geladen:", dateiname(nr), fehler);
      } finally {
        amLaden.delete(nr); // nach einem Fehler beim nächsten Tastendruck neu versuchen
      }
    })());
  }
  return amLaden.get(nr);
}

// Startet einen Ton und gibt eine Funktion zum Loslassen zurück.
// wann: Zeitpunkt für geplante Töne, sonst sofort. Die Funktion kennt den Zeitpunkt des
// Loslassens und die Mindestlänge, damit auch ein kurzes Antippen gut hörbar ist
function tonStarten(midi, wann = 0) {
  tonAktivieren();
  if (!audio) return () => {};
  const nr = naechsteAufnahme(midi);
  const aufnahme = aufnahmen.get(nr);
  if (!aufnahme) {
    aufnahmeLaden(midi);
    return ersatztonStarten(midi, wann);
  }

  const start = Math.max(wann, audio.currentTime);
  const quelle = audio.createBufferSource();
  const huelle = audio.createGain();
  quelle.buffer = aufnahme.puffer;
  // Die Aufnahme von C8 (108) ist zu hoch gestimmt und wird etwas abgesenkt
  const korrektur = nr === 108 ? -0.65 : 0;
  quelle.playbackRate.value = 2 ** ((midi - nr + korrektur) / 12);
  huelle.gain.value = aufnahme.pegel;
  huelle.gain.setValueAtTime(aufnahme.pegel, start);
  quelle.connect(huelle).connect(ausgang);
  quelle.onended = () => huelle.disconnect();
  quelle.start(start, aufnahme.beginn);

  return (bis = audio.currentTime, mindestens = 0.35) => {
    if (bis < start && !mindestens) return quelle.stop(); // war erst geplant und soll gar nicht mehr klingen
    const ende = Math.max(bis, start + mindestens);
    huelle.gain.setTargetAtTime(0, ende, 0.12);
    quelle.stop(ende + 1);
  };
}

// Künstlicher Ton, falls eine Aufnahme (noch) nicht geladen ist
function ersatztonStarten(midi, wann) {
  const start = Math.max(wann, audio.currentTime);
  const frequenz = 440 * 2 ** ((midi - 69) / 12);
  const huelle = audio.createGain();
  huelle.gain.setValueAtTime(0.0001, start);
  huelle.gain.exponentialRampToValueAtTime(0.4, start + 0.006);
  huelle.connect(ausgang);

  // Grundton plus Obertöne, die schneller verklingen: klingt klavierähnlich
  const oszillatoren = [1, 0.45, 0.22, 0.12, 0.06].map((lautstaerke, i) => {
    const osz = audio.createOscillator();
    const pegel = audio.createGain();
    osz.frequency.value = frequenz * (i + 1) * (1 + 0.0004 * i * i);
    pegel.gain.setValueAtTime(lautstaerke, start);
    pegel.gain.exponentialRampToValueAtTime(0.0001, start + 3 / (1 + i * 0.6));
    osz.connect(pegel).connect(huelle);
    osz.start(start);
    osz.stop(start + 3.1);
    return osz;
  });
  oszillatoren[0].onended = () => huelle.disconnect();

  return (bis = audio.currentTime, mindestens = 0.35) => {
    const ende = Math.max(bis, start + mindestens);
    huelle.gain.setTargetAtTime(0.0001, ende, 0.09);
    oszillatoren.forEach((osz) => osz.stop(ende + 0.7));
  };
}

// ---------- Notensystem zeichnen ----------
const LINIE_Y = 62; // Höhe der untersten Linie in der Zeichnung
const DUNKEL = "#1a2026";
const GRAU = "#7d8993";

// unterste = Note auf der untersten Linie (E beim Violin-, G beim Bassschlüssel)
const VIOLINSCHLUESSEL = {
  name: "Violinschlüssel",
  unterste: 2,
  bild: `<path d="M12 33C8 30 10 23.500 15 23.500C20 23.500 22.500 27 22.500 31C22.500 36.500 18.500 40 13.500 40C7 40 2.500 35.500 2.500 29C2.500 19 19 12 19-2C19-8 17.500-12 15.500-12C12-12 10-5 11 1L17 44C18 50 14.500 53 11 53C8 53 6.500 51 6.500 49"/>
    <circle cx="8.500" cy="48.500" r="2" fill="${DUNKEL}"/>`,
};
const BASSSCHLUESSEL = {
  name: "Bassschlüssel",
  unterste: -10,
  bild: `<path d="M5 9C4.500 3.500 8 .5 12.500 .5C18 .5 21 4.500 21 10C21 20 13 28 3 33"/>
    <circle cx="7" cy="10" r="2.400" fill="${DUNKEL}"/>
    <circle cx="27" cy="5" r=".9" fill="${DUNKEL}"/><circle cx="27" cy="15" r=".9" fill="${DUNKEL}"/>`,
};

const linieZeichnen = (x1, x2, y) =>
  `<line x1="${x1}" x2="${x2}" y1="${y}" y2="${y}" stroke="${GRAU}" stroke-width=".8"/>`;

// Fünf Linien und Schlüssel
function systemGrund(schluessel, breite = 170) {
  let svg = "";
  for (let i = 0; i < 5; i++) svg += linieZeichnen(8, breite - 8, LINIE_Y - i * 10);
  return svg + `<g transform="translate(14 22)" fill="none" stroke="${DUNKEL}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${schluessel.bild}</g>`;
}

// Eine Note oder mehrere übereinander (stufen von tief nach hoch), mit einem Hals
function notenZeichnen(stufen, unterste, x, farbe) {
  const yFuer = (stufe) => LINIE_Y - (stufe - unterste) * 5;
  const tief = stufen[0];
  const hoch = stufen[stufen.length - 1];
  let svg = "";
  // Hilfslinien unter und über dem System
  for (let s = unterste - 2; s >= tief; s -= 2) svg += linieZeichnen(x - 11, x + 11, yFuer(s));
  for (let s = unterste + 10; s <= hoch; s += 2) svg += linieZeichnen(x - 11, x + 11, yFuer(s));

  const halsHoch = (tief + hoch) / 2 < unterste + 4; // ab der Mittellinie nach unten
  const hx = halsHoch ? x + 5.6 : x - 5.6;
  const [von, bis] = halsHoch ? [yFuer(tief), yFuer(hoch) - 32] : [yFuer(hoch), yFuer(tief) + 32];
  svg += `<g fill="${farbe}" stroke="${farbe}">`;
  for (const s of stufen) {
    svg += `<ellipse cx="${x}" cy="${yFuer(s)}" rx="6.200" ry="4.300" transform="rotate(-20 ${x} ${yFuer(s)})" stroke="none"/>`;
  }
  return svg + `<line x1="${hx}" x2="${hx}" y1="${von}" y2="${bis}" stroke-width="1.300"/></g>`;
}

function vorzeichenZeichnen(x, y, kreuz, farbe = DUNKEL) {
  return kreuz
    ? `<path d="M${x - 1.6} ${y - 7}v15M${x + 1.6} ${y - 8}v15" stroke="${farbe}" stroke-width=".9"/>
       <path d="M${x - 3.8} ${y - 1.4}l7.6-2.400M${x - 3.8} ${y + 3.8}l7.6-2.400" stroke="${farbe}" stroke-width="2"/>`
    : `<path d="M${x - 2} ${y - 13}V${y + 4.8}C${x + 1} ${y + 3} ${x + 3.6} ${y + 1} ${x + 3.6} ${y - 1.4}C${x + 3.6} ${y - 4} ${x} ${y - 4} ${x - 2} ${y - 1.2}" fill="none" stroke="${farbe}" stroke-width="1.300" stroke-linejoin="round"/>`;
}

const schluesselFuer = (oktave) => (oktave.start < MITTLERES_C ? BASSSCHLUESSEL : VIOLINSCHLUESSEL);

// Vorzeichen am Zeilenanfang; im Bassschlüssel stehen sie eine Linie tiefer
function vorzeichenFolge(vorzeichen, schluessel) {
  const tiefer = schluessel === BASSSCHLUESSEL ? 10 : 0;
  return (vorzeichen > 0 ? KREUZE : BS).slice(0, Math.abs(vorzeichen)).map((stufe, i) =>
    vorzeichenZeichnen(47 + i * 8.5, LINIE_Y - (stufe - 2) * 5 + tiefer, vorzeichen > 0)).join("");
}

// note.vorzeichen: Vorzeichen am Anfang. Ohne sie steht ein Kreuz oder B direkt vor der Note.
function notenbild(note, oktave, farbe = DUNKEL) {
  const schluessel = schluesselFuer(oktave);
  const x = note.vorzeichen ? 128 : 100;
  let svg = systemGrund(schluessel);
  if (note.vorzeichen) svg += vorzeichenFolge(note.vorzeichen, schluessel);
  else if (note.richtung) {
    const y = LINIE_Y - (note.stufe - schluessel.unterste) * 5;
    svg += vorzeichenZeichnen(x - 15, y, note.richtung > 0);
  }
  svg += notenZeichnen([note.stufe], schluessel.unterste, x, farbe);
  return svg;
}

function systemZeichnen(note, farbe = DUNKEL) {
  $("system").setAttribute("viewBox", "0 -16 170 116");
  $("system").innerHTML = notenbild(note, aktuelleOktave, farbe);
  const anzahl = Math.abs(note.vorzeichen || 0);
  $("system").setAttribute("aria-label", `Notensystem mit ${schluesselFuer(aktuelleOktave).name}${anzahl ? ` und ${anzahl} ${note.vorzeichen > 0 ? "Kreuz" : "B"}` : ""}`);
}

// ---------- Smart lernen ----------
// Die App zählt für jede Note, Tonart und jeden Akkord, wie oft die Antwort in Folge
// richtig war. Ab fünfmal gilt es als gewusst, ein Fehler setzt auf null zurück.
const GEWUSST_AB = 5;
const lernstand = laden("lernstand", {}); // z. B. { ueben: { "v60": 3 } }
const smart = {}; // z. B. { ueben: true }
let nichtsOffen = false; // im Smart-Modus ist alles gewusst

const aktiveFunktion = () => FUNKTIONEN.find((f) => f.id === modus);
const istGewusst = (funktion, id) => (lernstand[funktion]?.[id] || 0) >= GEWUSST_AB;
const wirdGefragt = (funktion, id) => !smart[funktion] || !istGewusst(funktion, id);

const lernfach = () => aktiveFunktion().fach?.() ?? modus; // unter diesem Namen steht es im Lernstand

function gewussteDinge() {
  return aktiveFunktion().alle().filter((ding) => istGewusst(lernfach(), ding.id));
}

function lernstandMerken(richtig) {
  const id = aktiveFunktion().aufgabeId();
  const werte = (lernstand[modus] ||= {});
  werte[id] = richtig ? Math.min(GEWUSST_AB, (werte[id] || 0) + 1) : 0;
  const neuGewusst = richtig && werte[id] === GEWUSST_AB;
  speichern("lernstand", lernstand);
  smartZeigen();
  $("gewusst-oeffnen").classList.toggle("neu", neuGewusst);
}

function smartZeigen() {
  for (const id of ["smart", "lied-smart"]) $(id).setAttribute("aria-pressed", Boolean(smart[modus]));
  $("gewusst-oeffnen").textContent = $("lied-gewusst").textContent = `Gewusst ${gewussteDinge().length}`;
}

// Startet die nächste Aufgabe oder meldet, dass im Smart-Modus nichts mehr offen ist
function aufgabeStarten() {
  clearTimeout(pausenTimer);
  nachLoslassen = null;
  akkordStoppen();
  $("gewusst-oeffnen").classList.remove("neu");
  nichtsOffen = !aktiveFunktion().starten();
  if (!nichtsOffen) return;
  ausschnittZeigen();
  markierungenLoeschen();
  $("antworten").hidden = true;
  $("system").setAttribute("viewBox", "0 0 170 92");
  $("system").setAttribute("aria-label", "Geschafft");
  $("system").innerHTML = `<circle cx="85" cy="46" r="30" fill="#2f7a4f"/>
    <path d="M71 47l10 10 19-21" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
  melden("Hier weißt du alles! Schalte Smart aus oder lege unter „Gewusst“ etwas zurück.", "richtig");
}

// Im Smart-Modus geht es nach einem Fehler gleich weiter; die Lösung bleibt kurz stehen
function nachFehlerWeiter() {
  if (!smart[modus]) return false;
  pausenTimer = setTimeout(aufgabeStarten, 1800);
  return true;
}

function gewusstZeigen() {
  const dinge = gewussteDinge();
  $("gewusst-titel").textContent = `Gewusst: ${aktiveFunktion().name || aktiveFunktion().titel}`;
  $("gewusst-anzahl").textContent = (liedOffen() ? `${liedAuswahl()}: ` : "") + (dinge.length
    ? `${dinge.length} gewusst. Mit Smart wird das nicht mehr abgefragt.`
    : `Noch nichts. Was du ${GEWUSST_AB}-mal in Folge richtig hast, landet hier.`);
  $("gewusst-liste").innerHTML = dinge.map((ding) => `<li>
      ${ding.bild ? `<svg viewBox="0 -16 170 116" aria-hidden="true">${ding.bild}</svg>` : ""}
      <strong>${ding.name}</strong>
      ${ding.zusatz ? `<small>${ding.zusatz}</small>` : ""}
      <button type="button" data-id="${ding.id}" aria-label="${ding.name} wieder üben">Wieder üben</button>
    </li>`).join("");
  $("alles-zurueck").hidden = dinge.length === 0;
  $("spiel").hidden = true;
  $("gewusst").hidden = false;
}

function gewusstSchliessen() {
  $("gewusst").hidden = true;
  $("spiel").hidden = false;
  smartZeigen();
  if (nichtsOffen) aufgabeStarten();
  else if (smart[modus] && liedOffen()) liedSmartGewechselt(); // vielleicht liegt jetzt etwas zurück
}

// ---------- Übung ----------
const FARBE_RICHTIG = "#2f7a4f";
let modus = null; // null = Startseite
let gesucht = null; // die Taste, die gespielt werden soll
let aufgabe = null; // die gezeigte Note, siehe uebungsNoten()
let ersterVersuch = true;
let pause = false; // kurz nach einer richtigen Antwort
let pausenTimer = 0;
// Zählt nur die laufende Sitzung und beginnt beim Öffnen einer Funktion neu
let stand = { richtig: 0, gesamt: 0 };

function melden(text, art = "") {
  $("meldung").textContent = text;
  $("meldung").className = art;
}

function standZeigen() {
  $("stand-text").textContent = `${stand.richtig}/${stand.gesamt} richtig`;
}

function werten(richtig) {
  stand.gesamt++;
  lernstandMerken(richtig);
  if (richtig) stand.richtig++;
  standZeigen();
}

function markierungenLoeschen() {
  document.querySelectorAll(".taste").forEach((t) => t.classList.remove("richtig", "falsch", "tipp"));
}

// Was geübt wird: "normal" (eine Oktave) oder "alle", dazu die Hand
const NORMAL = OKTAVEN.find((o) => o.start === MITTLERES_C);
const HAENDE = {
  links: OKTAVEN.filter((o) => o.start < MITTLERES_C),
  rechts: OKTAVEN.filter((o) => o.start >= MITTLERES_C),
};
let uebungsAuswahl = "normal"; // "normal" oder "alle"
let hand = "random"; // "links", "rechts" oder "random"
let vorzeichenAn = false;

const zufall = (liste) => liste[Math.floor(Math.random() * liste.length)];

// Hebt in einer Auswahlleiste den gewählten Knopf hervor
function segmentZeigen(leiste, merkmal, wert) {
  for (const knopf of $(leiste).children) {
    knopf.setAttribute("aria-pressed", knopf.dataset[merkmal] === wert);
  }
}

function auswahlZeigen() {
  klappeZeigen("oktavwahl", "wahl", uebungsAuswahl);
  klappeZeigen("handwahl", "hand", hand);
  $("handwahl").previousElementSibling.disabled = uebungsAuswahl === "normal"; // die Hand zählt nur bei allen Oktaven
  $("vorzeichen").setAttribute("aria-pressed", vorzeichenAn);
}

// Kennung einer Note: gleiche Schreibweise = gleiche Kennung, egal aus welcher Oktave
const notenId = (midi, oktave) =>
  `${oktave.start < MITTLERES_C ? "b" : "v"}${midi}`;
const weisseNoten = (oktave) => notenAb(oktave.start, TASTEN_PRO_OKTAVE).filter((n) => !n.schwarz);

// Welche Stammtöne (0 = C bis 6 = H) bei so vielen Kreuzen (+) oder Bs (-) verändert sind
const veraenderteStufen = (vorzeichen) =>
  (vorzeichen > 0 ? KREUZE : BS).slice(0, Math.abs(vorzeichen)).map((stufe) => stufe % 7);

// Alle Noten einer Oktave: richtung 0 = wie geschrieben, 1 = durch Kreuz erhöht, -1 = durch B
// erniedrigt. Verändert wird nur, was bei bis zu sechs Vorzeichen vorkommt.
function uebungsNoten(oktave, mitVorzeichen) {
  return weisseNoten(oktave).flatMap((n) => {
    const stamm = STAMMTOENE.indexOf(n.name);
    const richtungen = [0];
    if (mitVorzeichen && veraenderteStufen(6).includes(stamm)) richtungen.push(1);
    if (mitVorzeichen && veraenderteStufen(-6).includes(stamm)) richtungen.push(-1);
    return richtungen.map((richtung) => ({
      stamm,
      richtung,
      stufe: n.stufe,
      midi: n.midi + richtung,
      name: [MIT_B, STAMMTOENE, MIT_KREUZ][richtung + 1][stamm],
      id: notenId(n.midi, oktave) + ["b", "", "#"][richtung + 1],
    }));
  }).filter((n) => n.midi >= oktave.start && n.midi < oktave.start + TASTEN_PRO_OKTAVE);
}

// Vorzeichen, bei denen diese Note genau so gespielt wird
function passendeVorzeichen(note) {
  return [-6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6].filter((v) =>
    (veraenderteStufen(v).includes(note.stamm) ? Math.sign(v) : 0) === note.richtung);
}

// Sucht die nächste Note aus, im Smart-Modus nur unter den noch nicht gewussten
function noteWaehlen() {
  const oktaven = uebungsAuswahl === "normal" ? [NORMAL] : HAENDE[hand] || OKTAVEN;
  let offen = oktaven.map((oktave) => ({
    oktave,
    noten: uebungsNoten(oktave, vorzeichenAn).filter((n) => wirdGefragt(modus, n.id)),
  })).filter((o) => o.noten.length);
  if (!offen.length) return null;

  if (uebungsAuswahl === "alle" && hand === "random") { // beide Hände gleich oft
    const seite = HAENDE[zufall(["links", "rechts"])];
    const nurSeite = offen.filter((o) => seite.includes(o.oktave));
    if (nurSeite.length) offen = nurSeite;
  }
  // Möglichst nicht zweimal hintereinander dieselbe Note
  const andere = offen
    .map((o) => ({ ...o, noten: o.noten.filter((n) => n.midi !== gesucht?.midi) }))
    .filter((o) => o.noten.length);
  const { oktave, noten } = zufall(andere.length ? andere : offen);
  // Mit Vorzeichen ist etwa jede zweite Note wirklich verändert
  const gruppe = noten.filter((n) => Boolean(n.richtung) === Math.random() < 0.5);
  const note = zufall(gruppe.length ? gruppe : noten);
  return { oktave, note: { ...note, vorzeichen: vorzeichenAn ? zufall(passendeVorzeichen(note)) : 0 } };
}

function neueAufgabe() {
  const wahl = noteWaehlen();
  if (!wahl) return false;
  const oktave = wahl.oktave;
  if (oktave !== aktuelleOktave) oktaveSetzen(oktave);
  aufgabe = wahl.note;
  gesucht = NOTEN.find((n) => n.midi === aufgabe.midi);
  ersterVersuch = true;
  pause = false;
  markierungenLoeschen();
  systemZeichnen(aufgabe);
  ausschnittZeigen();
  melden(amKlavier()
    ? "Welche Note ist das? Spiel sie auf deinem Klavier."
    : "Welche Note ist das? Tippe die Taste an.");
  return true;
}

// Auf dem Bildschirm gibt es zwei Cs, die unterschieden werden müssen
const zielName = () => (aufgabe.name === gesucht.name && !amKlavier() ? langerName(gesucht) : aufgabe.name);

// Alle Noten, die vorkommen können, für den Gewusst-Reiter
function alleNoten() {
  const dinge = new Map();
  for (const oktave of OKTAVEN) {
    for (const n of uebungsNoten(oktave, true)) {
      if (!dinge.has(n.id)) dinge.set(n.id, { id: n.id, name: n.name, bild: notenbild(n, oktave) });
    }
  }
  return [...dinge.values()];
}

function antworten(note) {
  if (pause) return;
  const richtig = note === gesucht;

  if (ersterVersuch) { // nur der erste Versuch zählt
    ersterVersuch = false;
    werten(richtig);
  }

  markierungenLoeschen();
  tasten.get(gesucht).classList.add("richtig");
  if (richtig) {
    pause = true;
    systemZeichnen(aufgabe, FARBE_RICHTIG);
    melden(`Richtig, das ist ${zielName()}.`, "richtig");
    pausenTimer = setTimeout(aufgabeStarten, 1100);
  } else {
    tasten.get(note).classList.add("falsch");
    melden(`Das war ${langerName(note)}. Gesucht ist ${zielName()}.`, "falsch");
    pause = nachFehlerWeiter();
  }
}

// ---------- Noten üben am echten Klavier ----------
const amKlavier = () => aktiveFunktion()?.bereich === "klavier";

// Zeigt nach einem Fehler den Ausschnitt der Klaviatur mit den richtigen Tasten (grün) und
// der gespielten (rot), mindestens eine Oktave ab C. Ohne Angaben bleibt der Platz leer.
function ausschnittZeigen(richtige = [], gespielt = null) {
  const bild = $("mini-klavier");
  const immer = ganzesKlavier() && !korrektur; // im Querformat gehört die Klaviatur fest zum Lied
  bild.classList.toggle("sichtbar", richtige.length > 0 || immer);
  if (!richtige.length) {
    if (immer) kleinesKlavierZeichnen([MITTLERES_C]);
    return;
  }
  const alle = gespielt === null ? richtige : [...richtige, gespielt];
  kleinesKlavierZeichnen(alle, (midi) => (richtige.includes(midi) ? "#2fa36c" : midi === gespielt ? "#d9443b" : null));
}

// Bei Liedern ist im Querformat Platz für alle 88 Tasten
const ganzesKlavier = () => Boolean(modus?.startsWith("stueck-")) && querformat.matches;

// Zeigt die Oktaven, in denen die Töne liegen. farbe(midi) liefert null für eine gewöhnliche Taste
function kleinesKlavierZeichnen(toene, farbeVon = () => null) {
  const bild = $("mini-klavier");
  const tief = Math.min(...toene);
  const ganz = ganzesKlavier();
  const hoch = ganz ? 50 : 60; // ganz: fünfmal so lang wie breit, siehe style.css
  const start = ganz ? 21 : Math.max(21, tief - (tief % 12)); // das Klavier beginnt mit A0
  const ende = ganz ? 108 : Math.min(108, Math.max(start + 12, Math.ceil(Math.max(...toene) / 12) * 12));
  let weisse = "";
  let schwarze = "";
  let nr = 0;
  for (const { midi, schwarz } of notenAb(start, ende - start + 1)) {
    const farbe = farbeVon(midi) || (schwarz ? "#14171a" : "#fbfcfc");
    if (schwarz) {
      schwarze += `<rect data-midi="${midi}" x="${(nr + SCHWARZ_VERSATZ[midi % 12]) * 10 - 3}" y="-2" width="6" height="${hoch * 0.62 + 2}" rx="1" fill="${farbe}" stroke="#14171a" stroke-width=".6"/>`;
    } else {
      weisse += `<rect data-midi="${midi}" x="${nr * 10 + 0.3}" y="-2" width="9.4" height="${hoch + 2}" rx="1.2" fill="${farbe}"/>`;
      nr++;
    }
  }
  bild.setAttribute("viewBox", `0 0 ${nr * 10} ${hoch}`);
  bild.innerHTML = weisse + schwarze;
}

// Wird aufgerufen, sobald das Mikrofon einen neuen Ton erkannt hat
function tonGehoert(midi) {
  if (!amKlavier() || !$("gewusst").hidden) return;
  $("mikro-text").textContent = `Gehört: ${OKTAVE[midi % 12].name}`;
  if (pause || nichtsOffen) return;
  const ziel = gesucht.midi;

  if (midi !== ziel && midi % 12 === ziel % 12) { // richtiger Name, andere Oktave: kein Fehler
    const oktaven = Math.abs(midi - ziel) / 12;
    ausschnittZeigen();
    melden(`${zielName()} stimmt. Spiel es ${oktaven === 1 ? "eine Oktave" : `${oktaven} Oktaven`} ${midi < ziel ? "höher" : "tiefer"}.`);
    return;
  }

  const richtig = midi === ziel;
  if (ersterVersuch) { // nur der erste Versuch zählt
    ersterVersuch = false;
    werten(richtig);
  }
  if (richtig) {
    pause = true;
    ausschnittZeigen();
    systemZeichnen(aufgabe, FARBE_RICHTIG);
    melden(`Richtig, das ist ${zielName()}.`, "richtig");
    pausenTimer = setTimeout(aufgabeStarten, 1100);
  } else {
    ausschnittZeigen([ziel], midi);
    melden(`Das war ${OKTAVE[midi % 12].name}. Gesucht ist ${zielName()}.`, "falsch");
    pause = nachFehlerWeiter();
  }
}

let mikroGewuenscht = false; // gerade auf „Mikrofon einschalten“ getippt
function mikrofonZeigen(zustand) {
  $("mikro-text").textContent = {
    aus: "Das Mikrofon ist aus.",
    startet: "Mikrofon startet …",
    an: "Ich höre zu.",
    verboten: "Das Mikrofon ist nicht erlaubt.",
    fehlt: window.isSecureContext ? "Kein Mikrofon gefunden." : "Das Mikrofon geht nur auf einer sicheren Internetseite (https).",
  }[zustand];
  $("mikro-an").hidden = zustand === "an" || zustand === "startet";
  // Im Lied ist die Zeile mit dem Text ausgeblendet. Wer auf den Knopf tippt, soll den Grund erfahren
  if (mikroGewuenscht && ["verboten", "fehlt"].includes(zustand) && modus?.startsWith("stueck-")) hinweis($("mikro-text").textContent, "", 5);
  if (zustand !== "startet") mikroGewuenscht = false;
  $("mikro-pegel").classList.toggle("an", zustand === "an");
  if (zustand !== "an") pegelZeigen(0);
}

// Der Punkt wird größer, je lauter es ist: So sieht man, dass das Mikrofon arbeitet
function pegelZeigen(pegel) {
  $("mikro-pegel").style.setProperty("--pegel", Math.min(1, Math.sqrt(pegel * 8)).toFixed(2));
}

const zuhoeren = () => mikrofonStarten(aktiveFunktion().hoerer, mikrofonZeigen, pegelZeigen);

// ---------- Antwortknöpfe ----------
function antwortenBauen(auswahl) {
  $("antworten").innerHTML = auswahl
    .map((a) => `<button type="button" data-name="${a.name}">${a.name}</button>`).join("");
}

// Färbt die richtige und die falsche Antwort und meldet, ob sie stimmte
function antwortMarkieren(knopf, name) {
  for (const k of $("antworten").children) {
    if (k.dataset.name === name) k.classList.add("richtig");
  }
  const richtig = knopf.dataset.name === name;
  if (!richtig) knopf.classList.add("falsch");
  return richtig;
}

// ---------- Tonarten üben ----------
// vorzeichen: 1 bis 6 = so viele Kreuze, -1 bis -6 = so viele Bs, 0 = keine
const DUR_NAMEN = ["Ges", "Des", "As", "Es", "B", "F", "C", "G", "D", "A", "E", "H", "Fis"];
const MOLL_NAMEN = ["es", "b", "f", "c", "g", "d", "a", "e", "h", "fis", "cis", "gis", "dis"];

// Stammtöne C D E F G A H als Nummern 0 bis 6, dazu ihr Abstand zum C in Halbtönen
const HALBTOENE = [0, 2, 4, 5, 7, 9, 11];
const STAMMTOENE = ["C", "D", "E", "F", "G", "A", "H"];
const MIT_KREUZ = ["Cis", "Dis", "Eis", "Fis", "Gis", "Ais", "His"];
const MIT_B = ["Ces", "Des", "Es", "Fes", "Ges", "As", "B"];

// Reihenfolge der Vorzeichen und ihre Höhe im Violinschlüssel
const KREUZE = [10, 7, 11, 8, 5, 9, 6]; // Fis Cis Gis Dis Ais Eis His
const BS = [6, 9, 5, 8, 4, 7, 3];       // B Es As Des Ges Ces Fes

function tonartBauen(vorzeichen, art) {
  const veraendert = veraenderteStufen(vorzeichen);
  const grundton = (((vorzeichen * 4 + (art === "Moll" ? 5 : 0)) % 7) + 7) % 7;

  // Sieben Töne ab dem Grundton aufwärts (Moll: natürliches Moll)
  const toene = Array.from({ length: 7 }, (_, i) => {
    const stufe = grundton + i;
    const stamm = stufe % 7;
    const richtung = veraendert.includes(stamm) ? Math.sign(vorzeichen) : 0;
    const namen = richtung > 0 ? MIT_KREUZ : richtung < 0 ? MIT_B : STAMMTOENE;
    const midi = MITTLERES_C + Math.floor(stufe / 7) * 12 + HALBTOENE[stamm] + richtung;
    return { richtung, stufe, name: namen[stamm], midi };
  });
  const name = (art === "Dur" ? DUR_NAMEN : MOLL_NAMEN)[vorzeichen + 6];
  return { vorzeichen, art, toene, name: `${name}\u2011${art}` };
}

const TONARTEN = [];
for (let v = -6; v <= 6; v++) TONARTEN.push(tonartBauen(v, "Dur"), tonartBauen(v, "Moll"));

let nennenAn = true;
let notenAn = false;
let tonart = null;
let genannt = false; // Name wurde schon beantwortet
let tonartFertig = false;
let tonartFehler = false;
let schritt = 0; // so viele Töne der Tonleiter sind schon gespielt
let tonartTipp = false; // nach einem Fehler ist die richtige Taste markiert

// Die Klaviatur steht erst immer auf C, sonst würde sie die Tonart verraten. Sobald der
// Grundton gelöst ist, rückt sie so weit, dass die ganze Tonleiter darauf passt.
function klaviaturZumGrundton() {
  const grundton = tonart.toene[0].midi;
  const start = OKTAVE[grundton % 12].schwarz ? grundton - 1 : grundton;
  if (start === NOTEN[0].midi) return;
  const versatz = notenAb(start, 1)[0].stufe - NOTEN[0].stufe;
  oktaveSetzen({ start });
  tonartTastenMarkieren();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  $("tasten").animate?.(
    [{ transform: `translateX(${(versatz / UEBUNGSNOTEN.length) * 100}%)` }, { transform: "none" }],
    { duration: 300, easing: "ease-out" });
}

function tonartTastenMarkieren() {
  markierungenLoeschen();
  const taste = (ton) => tasten.get(NOTEN.find((n) => n.midi === ton.midi));
  tonart.toene.slice(0, schritt).forEach((ton) => taste(ton)?.classList.add("richtig"));
  if (tonartTipp) taste(tonart.toene[schritt])?.classList.add("tipp");
}

function vorzeichenbild(tonart, breite) {
  let svg = systemGrund(VIOLINSCHLUESSEL, breite);
  svg += vorzeichenFolge(tonart.vorzeichen, VIOLINSCHLUESSEL);
  svg += `<text x="43" y="2" font-weight="700" font-size="14" fill="${DUNKEL}">${tonart.art}</text>`;
  return svg;
}

function tonartZeichnen() {
  const breite = 245;
  let svg = vorzeichenbild(tonart, breite);

  // Gespielte Töne erscheinen grün, die übrigen nur mit "Noten zeigen"
  const abstand = 19;
  tonart.toene.forEach((ton, i) => {
    if (i >= schritt && !notenAn) return;
    const x = breite - 14 - (6 - i) * abstand;
    svg += notenZeichnen([ton.stufe], 2, x, i < schritt ? FARBE_RICHTIG : DUNKEL);
  });

  $("system").setAttribute("viewBox", `0 -16 ${breite} 116`);
  $("system").innerHTML = svg;
  const anzahl = Math.abs(tonart.vorzeichen);
  const zeichen = anzahl === 0 ? "keine Vorzeichen" : `${anzahl} ${tonart.vorzeichen > 0 ? "Kreuz" : "B"}`;
  $("system").setAttribute("aria-label", `Violinschlüssel, ${zeichen}, ${tonart.art}`);
}

function tonartSchalterZeigen() {
  $("nennen").setAttribute("aria-pressed", nennenAn);
  $("tonartnoten").setAttribute("aria-pressed", notenAn);
}

const mussNennen = () => nennenAn && !genannt;

function tonartAufforderung() {
  if (mussNennen()) return `Welche ${tonart.art}-Tonart ist das?`;
  const rest = tonart.toene.length - schritt;
  if (schritt > 0) return `Weiter: noch ${rest} ${rest === 1 ? "Ton" : "Töne"}.`;
  return `Spiel alle Töne der ${tonart.art}-Tonart nacheinander, beginnend mit dem Grundton.`;
}

function antwortenZeigen() {
  $("antworten").hidden = !nennenAn;
  $("antworten").classList.toggle("beantwortet", !mussNennen());
}

function neueTonart() {
  const offen = TONARTEN.filter((t) => wirdGefragt("tonarten", t.name));
  if (!offen.length) return false;
  const andere = offen.filter((t) => t !== tonart);
  tonart = zufall(andere.length ? andere : offen);
  genannt = false;
  tonartFertig = false;
  tonartFehler = false;
  schritt = 0;
  tonartTipp = false;
  tonart.toene.forEach((ton) => aufnahmeLaden(ton.midi));

  // Drei falsche Antworten in derselben Art (Dur oder Moll)
  const auswahl = [tonart];
  while (auswahl.length < 4) {
    auswahl.push(zufall(TONARTEN.filter((t) => t.art === tonart.art && !auswahl.includes(t))));
  }
  auswahl.sort((a, b) => a.vorzeichen - b.vorzeichen);
  antwortenBauen(auswahl);

  if (aktuelleOktave !== NORMAL) oktaveSetzen(NORMAL);
  markierungenLoeschen();
  tonartZeichnen();
  antwortenZeigen();
  melden(tonartAufforderung());
  return true;
}

// Gewertet wird einmal pro Tonart: richtig nur ohne Fehler beim Nennen und Spielen
function tonartFalsch() {
  if (tonartFehler) return;
  tonartFehler = true;
  werten(false);
}

function tonartNennen(knopf) {
  if (tonartFertig || !mussNennen()) return;
  const richtig = antwortMarkieren(knopf, tonart.name);
  genannt = true;
  antwortenZeigen();
  const weiter = `Spiel jetzt alle Töne, beginnend mit ${tonart.toene[0].name}.`;
  if (richtig) {
    melden(`Richtig, ${tonart.name}. ${weiter}`, "richtig");
  } else {
    tonartFalsch();
    tonartFertig = nachFehlerWeiter();
    melden(`Es ist ${tonart.name}.${tonartFertig ? "" : ` ${weiter}`}`, "falsch");
  }
  if (!tonartFertig) klaviaturZumGrundton();
}

function tonartTaste(note) {
  if (tonartFertig || mussNennen()) return;
  const gleich = (ton) => ton.midi % 12 === note.midi % 12;
  if (schritt > 0 && gleich(tonart.toene[schritt - 1])) return; // doppelt getippt
  const naechster = tonart.toene[schritt];
  tonartTipp = false;
  tonartTastenMarkieren();

  // Richtiger Ton in der falschen Oktave: kein Fehler, zählt aber noch nicht
  if (gleich(naechster) && note.midi !== naechster.midi) {
    tonartTipp = true;
    tonartTastenMarkieren();
    melden(`${naechster.name} stimmt. Spiel es weiter ${note.midi > naechster.midi ? "links" : "rechts"}.`);
    return;
  }

  if (!gleich(naechster)) {
    const gehoertDazu = tonart.toene.find(gleich);
    tonartFalsch();
    tonartTipp = true;
    tonartTastenMarkieren();
    tasten.get(note).classList.add("falsch");
    const grund = gehoertDazu
      ? `${gehoertDazu.name} ist nicht der nächste Ton.`
      : `${note.name} gehört nicht zu ${tonart.name}.`;
    melden(`${grund} Als Nächstes kommt ${naechster.name}.`, "falsch");
    tonartFertig = nachFehlerWeiter();
    return;
  }

  schritt++;
  tasten.get(note).classList.add("richtig");
  tonartZeichnen();
  if (schritt < tonart.toene.length) {
    melden(tonartAufforderung());
    // Erst nach dem Loslassen, sonst würde der Grundton abgeschnitten
    nachLoslassen = klaviaturZumGrundton;
    if (!gehalten.size) nachLoslassenAusfuehren();
    return;
  }
  tonartFertig = true;
  if (!tonartFehler) werten(true);
  melden(`${tonart.name}: ${tonart.toene.map((t) => t.name).join(", ")}`, "richtig");
  pausenTimer = setTimeout(aufgabeStarten, 3000);
}

// ---------- Akkorde üben ----------
const LEICHTE_AKKORDE = ["C-Dur", "F-Dur", "G-Dur", "a-Moll", "d-Moll", "e-Moll"];
const UMKEHRUNGEN = ["Grundstellung", "1. Umkehrung", "2. Umkehrung"];

// Der Dreiklang einer Tonart besteht aus ihrem 1., 3. und 5. Ton
const AKKORDE = TONARTEN.map((t) => {
  const grundton = t.toene[0];
  const toene = [0, 2, 4].map((i) => {
    const ton = t.toene[i];
    return ton.midi < grundton.midi ? { ...ton, midi: ton.midi + 12, stufe: ton.stufe + 7 } : ton;
  });
  const leicht = LEICHTE_AKKORDE.includes(t.name.replace("\u2011", "-"));
  return { name: t.name, grundton: grundton.name.toLowerCase(), toene, leicht };
});

let akkordWahl = "leicht";     // "leicht" oder "alle"
let akkordAufgabe = "noten"; // "noten" oder "name"
let akkordNennenAn = true;
let umkehrungenAn = false;
let akkordNotenAn = false;

let akkord = null;
let umkehrung = 0;       // 0 = Grundstellung; mit Umkehrungen folgen danach 1 und 2
let akkordPause = false; // kurz zwischen zwei Umkehrungen
let akkordGenannt = false;
let akkordFertig = false;
let akkordFehler = false;
let getroffen = new Set(); // schon gespielte Töne
let akkordStopps = [];     // zum Beenden des Schlussklangs

const akkordTonliste = () => {
  const [a, b, c] = akkord.toene.map((t) => t.name);
  return `${a}, ${b} und ${c}`;
};

// Töne in der gezeigten Lage: Bei Umkehrungen wandern die unteren Töne nach oben
function akkordLage(a = akkord, u = umkehrung) {
  const hoeher = (t, n) => ({ ...t, midi: t.midi + 12 * n, stufe: t.stufe + 7 * n });
  const lage = [
    ...a.toene.slice(u),
    ...a.toene.slice(0, u).map((t) => hoeher(t, 1)),
  ];
  return lage[0].stufe >= 7 ? lage.map((t) => hoeher(t, -1)) : lage;
}

function akkordbild(lage, farbe = DUNKEL) {
  const x = 118;
  let svg = systemGrund(VIOLINSCHLUESSEL) + notenZeichnen(lage.map((t) => t.stufe), 2, x, farbe);
  lage.forEach((t, i) => {
    if (!t.richtung) return;
    const versatz = i === 1 ? 26 : 15; // mittleres Vorzeichen weiter links
    svg += vorzeichenZeichnen(x - versatz, LINIE_Y - (t.stufe - 2) * 5, t.richtung > 0, farbe);
  });
  return svg;
}

// Mit "Umkehrungen" besteht ein Akkord aus drei Schritten und zählt erst am Ende
const mitUmkehrungen = () => umkehrungenAn && akkordAufgabe === "noten";

// Getrennt gezählt werden: Name lesen, Noten lesen und Noten lesen mit allen Umkehrungen
function akkordId(a) {
  if (akkordAufgabe === "name") return `name:${a.name}`;
  return `noten:${a.name}:${mitUmkehrungen() ? "alle" : 0}`;
}

function alleAkkorde() {
  const gelesen = AKKORDE.flatMap((a) => [["0", UMKEHRUNGEN[0]], ["alle", "Mit Umkehrungen"]].map(([art, zusatz]) => ({
    id: `noten:${a.name}:${art}`, name: a.name, zusatz, bild: akkordbild(akkordLage(a, 0)),
  })));
  const benannt = AKKORDE.map((a) => ({ id: `name:${a.name}`, name: a.name, zusatz: "Name lesen" }));
  return [...gelesen, ...benannt];
}

function akkordZeichnen() {
  const nameZeigen = akkordAufgabe === "name";
  const notenZeigen = !nameZeigen || akkordNotenAn || akkordFertig;
  let svg = "";
  if (notenZeigen) {
    svg += akkordbild(akkordLage(), akkordFertig ? FARBE_RICHTIG : DUNKEL);
    if (nameZeigen) svg += `<text x="43" y="3" font-weight="700" font-size="17" fill="${DUNKEL}">${akkord.name}</text>`;
    else if (umkehrungenAn) svg += lageText();
  } else {
    svg += `<text x="85" y="54" text-anchor="middle" font-weight="700" font-size="34" fill="${DUNKEL}">${akkord.name}</text>`;
  }
  // Ohne Namen über dem System reicht ein engerer Ausschnitt, dann wird alles größer
  $("system").setAttribute("viewBox", nameZeigen ? "0 -16 170 116" : umkehrungenAn ? "0 -10 170 95" : "0 1 170 80");
  $("system").innerHTML = svg;
  $("system").setAttribute("aria-label", nameZeigen ? akkord.name : `Akkord aus drei Noten im Violinschlüssel${umkehrungenAn ? `, ${UMKEHRUNGEN[umkehrung]}` : ""}`);
}

function akkordSchalterZeigen() {
  klappeZeigen("akkordwahl", "wahl", akkordWahl);
  klappeZeigen("akkordaufgabe", "aufgabe", akkordAufgabe);
  $("akkord-nennen").setAttribute("aria-pressed", akkordNennenAn);
  $("akkord-umkehrungen").setAttribute("aria-pressed", umkehrungenAn);
  $("akkord-noten").setAttribute("aria-pressed", akkordNotenAn);
  $("akkord-nennen").hidden = akkordAufgabe === "name";
  $("akkord-umkehrungen").disabled = akkordAufgabe === "name"; // nur beim Notenlesen
  $("akkord-noten").hidden = akkordAufgabe === "noten";
}

const mussAkkordNennen = () => akkordAufgabe === "noten" && akkordNennenAn && !akkordGenannt;

function akkordAufforderung() {
  if (mussAkkordNennen()) return "Neuer Akkord: Welcher ist das?";
  if (umkehrung > 0 && !getroffen.size) return `Gleicher Akkord: Jetzt die ${UMKEHRUNGEN[umkehrung]}.`;
  if (getroffen.size > 0) return getroffen.size === 1 ? "Noch zwei Töne." : "Noch ein Ton.";
  if (akkordAufgabe === "name") return "Neuer Akkord: Spiel seine drei Töne.";
  if (!umkehrungenAn) return "Neuer Akkord: Spiel ihn.";
  return "Neuer Akkord: Spiel zuerst die Grundstellung.";
}

function akkordAntwortenZeigen() {
  $("antworten").hidden = akkordAufgabe === "name" || !akkordNennenAn;
  $("antworten").classList.toggle("beantwortet", !mussAkkordNennen());
}

function akkordStoppen() {
  akkordStopps.forEach((stopp) => stopp());
  akkordStopps = [];
}

function neuerAkkord() {
  const vorrat = AKKORDE.filter((a) => akkordWahl === "alle" || a.leicht);
  const offen = vorrat.filter((a) => wirdGefragt(modus, akkordId(a)));
  if (!offen.length) return false;
  const andere = offen.filter((a) => a !== akkord);
  akkord = zufall(andere.length ? andere : offen);
  umkehrung = 0;
  akkordPause = false;
  if (aktuelleOktave !== NORMAL) oktaveSetzen(NORMAL);
  akkordGenannt = false;
  akkordFertig = false;
  akkordFehler = false;
  getroffen = new Set();

  // Vier Antworten; wenn möglich ist derselbe Grundton in Dur und Moll dabei
  const auswahl = [akkord];
  const gegenstueck = vorrat.find((a) => a !== akkord && a.grundton === akkord.grundton);
  if (gegenstueck) auswahl.push(gegenstueck);
  while (auswahl.length < 4) auswahl.push(zufall(vorrat.filter((a) => !auswahl.includes(a))));
  auswahl.sort((a, b) => a.name.localeCompare(b.name, "de"));
  antwortenBauen(auswahl);

  [0, 1, 2].flatMap((u) => akkordLage(akkord, u)).forEach((t) => aufnahmeLaden(t.midi)); // für den Schlussklang
  markierungenLoeschen();
  ausschnittZeigen();
  akkordZeichnen();
  akkordAntwortenZeigen();
  melden(akkordAufforderung());
  notenEinblenden();
  return true;
}

// Damit man auch vom Klavier aus sieht, dass etwas Neues kommt
function notenEinblenden() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  $("system").animate?.([{ opacity: 0, transform: "translateX(24px)" }, { opacity: 1, transform: "none" }],
    { duration: 350, easing: "ease-out" });
}

// Nach einer richtig gespielten Lage: Kommt noch eine Umkehrung, geht es damit weiter.
// Liefert false, wenn der Akkord damit geschafft ist.
function naechsteUmkehrung() {
  if (!mitUmkehrungen() || umkehrung === 2) return false;
  akkordPause = true;
  ausschnittZeigen();
  $("system").innerHTML = akkordbild(akkordLage(), FARBE_RICHTIG) + lageText();
  melden(`${UMKEHRUNGEN[umkehrung]} richtig.`, "richtig");
  pausenTimer = setTimeout(() => {
    akkordPause = false;
    umkehrung++;
    getroffen = new Set();
    markierungenLoeschen();
    akkordZeichnen();
    melden(akkordAufforderung());
    notenEinblenden();
  }, 900);
  return true;
}

const lageText = () => `<text x="43" y="2" font-weight="700" font-size="12" fill="${DUNKEL}">${UMKEHRUNGEN[umkehrung]}</text>
  <text x="160" y="2" text-anchor="end" font-size="9" fill="#536c5d">${umkehrung + 1} von 3</text>`;

// Gewertet wird einmal pro Akkord: richtig nur ohne Fehler beim Nennen und Spielen
function akkordFalsch() {
  if (akkordFehler) return;
  akkordFehler = true;
  werten(false);
}

function akkordNennen(knopf) {
  if (akkordFertig || !mussAkkordNennen()) return;
  const richtig = antwortMarkieren(knopf, akkord.name);
  akkordGenannt = true;
  akkordAntwortenZeigen();
  if (!richtig) {
    akkordFalsch();
    akkordFertig = nachFehlerWeiter();
  }
  melden(`${richtig ? "Richtig," : "Es ist"} ${akkord.name}.${akkordFertig ? "" : " Jetzt spiel den Akkord."}`, richtig ? "richtig" : "falsch");
}

// Das linke und das rechte C zählen beide. Die Reihenfolge ist egal, nur mit Umkehrungen wird
// von unten nach oben gespielt, denn auf den 13 Tasten sieht man die Lage sonst nicht.
function akkordTaste(note) {
  if (akkordFertig || akkordPause || mussAkkordNennen()) return;
  const klasse = note.midi % 12;
  const gehoertDazu = (midi) => akkord.toene.some((t) => t.midi % 12 === midi % 12);
  tasten.forEach((taste) => taste.classList.remove("falsch"));

  const naechster = akkordLage()[getroffen.size];
  if (mitUmkehrungen() && gehoertDazu(klasse) && !getroffen.has(klasse) && naechster.midi % 12 !== klasse) {
    akkordFalsch();
    tasten.get(note).classList.add("falsch");
    tasten.forEach((taste, n) => taste.classList.toggle("tipp", n.midi % 12 === naechster.midi % 12));
    const ton = akkord.toene.find((t) => t.midi % 12 === klasse);
    melden(`${ton.name} ist noch nicht dran. Spiel von unten nach oben, als Nächstes ${naechster.name}.`, "falsch");
    akkordFertig = nachFehlerWeiter();
    return;
  }

  if (!gehoertDazu(klasse)) {
    akkordFalsch();
    tasten.get(note).classList.add("falsch");
    tasten.forEach((taste, n) => {
      taste.classList.toggle("tipp", gehoertDazu(n.midi) && !getroffen.has(n.midi % 12));
    });
    melden(`${note.name} gehört nicht dazu. ${akkord.name} besteht aus ${akkordTonliste()}.`, "falsch");
    akkordFertig = nachFehlerWeiter();
    return;
  }

  getroffen.add(klasse);
  tasten.forEach((taste, n) => n.midi % 12 === klasse && taste.classList.remove("tipp"));
  tasten.get(note).classList.add("richtig");
  if (getroffen.size < 3) {
    melden(akkordAufforderung());
    return;
  }

  if (naechsteUmkehrung()) return;
  akkordFertig = true;
  if (!akkordFehler) werten(true);
  akkordZeichnen();
  const geschafft = mitUmkehrungen() ? "Alle Umkehrungen geschafft: " : "";
  melden(`${geschafft}${akkord.name} besteht aus ${akkordTonliste()}.`, "richtig");
  // Kurz warten, dann erklingt der ganze Akkord
  pausenTimer = setTimeout(() => {
    akkordStopps = akkordLage().map((t) => tonStarten(t.midi));
    pausenTimer = setTimeout(() => {
      akkordStoppen();
      pausenTimer = setTimeout(aufgabeStarten, 500);
    }, 900);
  }, 600);
}

// ---------- Akkorde üben am echten Klavier ----------
// Beim Notenlesen gilt die gezeigte Lage. Nach dem Namen ist jede Lage richtig.
function gesuchteKlaenge() {
  if (!akkord || akkordFertig || akkordPause || mussAkkordNennen()) return { richtig: [], andereLage: [] };
  const gezeigt = akkordLage().map((t) => t.midi);
  const alle = [0, 1, 2].flatMap((u) => [-12, 0, 12].map((d) => akkordLage(akkord, u).map((t) => t.midi + d)));
  if (akkordAufgabe === "name") return { richtig: alle, andereLage: [] };
  return { richtig: [gezeigt], andereLage: alle.filter((toene) => toene.join() !== gezeigt.join()) };
}

function akkordGehoert(art) {
  if (!amKlavier() || !$("gewusst").hidden || nichtsOffen || akkordFertig || akkordPause || mussAkkordNennen()) return;
  if (art === "teil") {
    melden("Ich höre noch nicht alle drei Töne. Spiel sie gleichzeitig.");
    return;
  }
  if (art === "lage") {
    melden(umkehrungenAn
      ? `Die Töne stimmen, aber gefragt ist die ${UMKEHRUNGEN[umkehrung]}.`
      : "Die Töne stimmen. Spiel sie genau so, wie sie in den Noten stehen.");
    return;
  }
  if (art === "falsch") {
    akkordFalsch();
    ausschnittZeigen(akkordLage().map((t) => t.midi));
    melden(`Das stimmt nicht. ${akkord.name} besteht aus ${akkordTonliste()}.`, "falsch");
    akkordFertig = nachFehlerWeiter();
    return;
  }
  if (naechsteUmkehrung()) return;
  akkordFertig = true;
  if (!akkordFehler) werten(true);
  ausschnittZeigen();
  akkordZeichnen();
  melden(mitUmkehrungen()
    ? `${akkordFehler ? "Geschafft" : "Richtig"}, ${akkord.name} mit allen Umkehrungen.`
    : `Richtig, ${akkord.name}: ${akkordTonliste()}.`, "richtig");
  pausenTimer = setTimeout(aufgabeStarten, 1600);
}

// ---------- Startseite ----------
// Neue Funktionen kommen später einfach als weiterer Eintrag in diese Liste.
// art: "ueben", "spielen" (z. B. gespeicherte Stücke) oder "einstellungen"
// bereich: "klavier" (am echten Klavier) oder "unterwegs" (auf dem Bildschirm)
const FUNKTIONEN = [
  ...liedFunktionen(), // aus stuecke.js
  pianoFunktion(), // aus piano.js
  {
    id: "klavier-noten",
    art: "ueben",
    bereich: "klavier",
    titel: "Noten üben",
    text: "Note lesen und auf deinem Klavier spielen",
    bild: `<rect width="84" height="84" class="kachel"/>
      <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
      <ellipse cx="38" cy="52" rx="7" ry="5" transform="rotate(-20 38 52)" fill="#1a2026"/>
      <path d="M44.200 51V16" stroke="#1a2026" stroke-width="1.800"/>`,
    starten: neueAufgabe,
    aufgabeId: () => aufgabe.id,
    alle: alleNoten,
    taste: () => {}, // hier antwortet das Mikrofon
    hoerer: {
      fenster: FENSTER,
      bauen: (rate) => new Anschlagerkennung(rate, (ton) => !pause && ton === gesucht?.midi),
      ergebnis: tonGehoert,
    },
  },
  {
    id: "klavier-akkorde",
    art: "ueben",
    bereich: "klavier",
    titel: "Akkorde üben",
    text: "Dreiklänge lesen und auf deinem Klavier spielen",
    bild: `<rect width="84" height="84" class="kachel"/>
      <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
      <g fill="#1a2026"><ellipse cx="40" cy="62" rx="7" ry="5" transform="rotate(-20 40 62)"/><ellipse cx="40" cy="52" rx="7" ry="5" transform="rotate(-20 40 52)"/><ellipse cx="40" cy="42" rx="7" ry="5" transform="rotate(-20 40 42)"/></g>
      <path d="M46.200 61V12" stroke="#1a2026" stroke-width="1.800"/>`,
    starten: neuerAkkord,
    aufgabeId: () => akkordId(akkord),
    alle: alleAkkorde,
    taste: () => {},
    antwort: akkordNennen,
    hoerer: {
      fenster: KLANGFENSTER,
      bauen: (rate) => new Klangpruefung(rate, gesuchteKlaenge),
      ergebnis: akkordGehoert,
    },
  },
  {
    id: "ueben",
    art: "ueben",
    bereich: "unterwegs",
    titel: "Noten üben",
    text: "Note lesen und die passende Taste tippen",
    bild: `<rect width="84" height="84" class="kachel"/>
      <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
      <ellipse cx="38" cy="52" rx="7" ry="5" transform="rotate(-20 38 52)" fill="#1a2026"/>
      <path d="M44.200 51V16" stroke="#1a2026" stroke-width="1.800"/>`,
    starten: neueAufgabe,
    aufgabeId: () => aufgabe.id,
    alle: alleNoten,
    taste: antworten,
  },
  {
    id: "tonarten",
    art: "ueben",
    bereich: "unterwegs",
    titel: "Tonarten üben",
    text: "Vorzeichen lesen, Tonart nennen und alle Töne spielen",
    bild: `<rect width="84" height="84" class="kachel"/>
      <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
      <path d="M18 13v20M22 11v20M30 28v20M34 26v20" stroke="#1a2026" stroke-width="1.500"/>
      <path d="M14 21l12-4M14 28l12-4M26 36l12-4M26 43l12-4" stroke="#1a2026" stroke-width="3"/>
      <g fill="#1a2026"><ellipse cx="50" cy="62" rx="6" ry="4.500" transform="rotate(-20 50 62)"/><ellipse cx="69" cy="57" rx="6" ry="4.500" transform="rotate(-20 69 57)"/></g>
      <path d="M55.200 61V32M74.200 56V27" stroke="#1a2026" stroke-width="1.800"/>`,
    starten: neueTonart,
    aufgabeId: () => tonart.name,
    alle: () => TONARTEN.map((t) => ({ id: t.name, name: t.name, bild: vorzeichenbild(t, 170) })),
    taste: tonartTaste,
    antwort: tonartNennen,
  },
  {
    id: "akkorde",
    art: "ueben",
    bereich: "unterwegs",
    titel: "Akkorde üben",
    text: "Dreiklänge lesen, nennen und spielen",
    bild: `<rect width="84" height="84" class="kachel"/>
      <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
      <g fill="#1a2026"><ellipse cx="40" cy="62" rx="7" ry="5" transform="rotate(-20 40 62)"/><ellipse cx="40" cy="52" rx="7" ry="5" transform="rotate(-20 40 52)"/><ellipse cx="40" cy="42" rx="7" ry="5" transform="rotate(-20 40 42)"/></g>
      <path d="M46.200 61V12" stroke="#1a2026" stroke-width="1.800"/>`,
    starten: neuerAkkord,
    aufgabeId: () => akkordId(akkord),
    alle: alleAkkorde,
    taste: akkordTaste,
    antwort: akkordNennen,
  },
];

// Beim Zurückgehen beginnen alle Schalter wieder beim Standard. Der Lernstand bleibt.
function schalterZuruecksetzen() {
  ergebnisWeg();
  uebung = null;
  uebungsAuswahl = "normal";
  hand = "random";
  vorzeichenAn = false;
  nennenAn = true;
  notenAn = false;
  akkordWahl = "leicht";
  akkordAufgabe = "noten";
  akkordNennenAn = true;
  umkehrungenAn = false;
  akkordNotenAn = false;
  stueck = null;
  stueckHand = "beide";
  wiederholung = null;
  wahlSetzen(false);
  tempoSetzen(100);
  metronomSetzen(false);
  notennamenSetzen(false);
  fallAn = false;
  fallEinrichten();
  segmentZeigen("stueckhand", "hand", stueckHand);
  for (const funktion of Object.keys(smart)) delete smart[funktion];
  auswahlZeigen();
  tonartSchalterZeigen();
  akkordSchalterZeigen();
  namenZeigen(false);
}

// Reiter der Startseite: zuerst "Am Klavier", sobald es dort Übungen gibt
let bereich = FUNKTIONEN.some((f) => f.art === "ueben" && f.bereich === "klavier") ? "klavier" : "unterwegs";

let art = "spielen";
let reiter = art; // dorthin geht es aus den Einstellungen zurück

function liedMenue(auf) {
  $("lied-menue").hidden = !auf;
  $("lied-menue-auf").setAttribute("aria-expanded", auf);
}

// Groß und klein, Akzente und Satzzeichen sind beim Suchen egal: "fur elise" und "fuer elise" finden "Für Elise"
const suchform = (text) => text.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f'’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function passtZurSuche(text, suche) {
  const umlaute = text.normalize("NFC").toLowerCase().replace(/[äöü]/g, (z) => ({ ä: "ae", ö: "oe", ü: "ue" })[z]);
  const formen = [suchform(text), suchform(umlaute)];
  return suchform(suche).split(" ").every((wort) => formen.some((form) => form.includes(wort)));
}

function bereichZeigen() {
  const designwahl = art === "design"; // eine Seite unter den Einstellungen
  const einstellungen = art === "einstellungen" || designwahl;
  $("start-titel").textContent = designwahl ? "Design" : einstellungen ? "Einstellungen" : "Klavier lernen";
  $("einstellungen-zu").lastChild.textContent = designwahl ? " Einstellungen" : " Start";
  $("designs").hidden = !designwahl;
  $("designs").innerHTML = designwahl ? designsBauen() : "";
  $("auswahl").hidden = designwahl;
  $("einstellungen-zu").hidden = !einstellungen;
  $("profil").hidden = einstellungen;
  $("artwahl").hidden = einstellungen;
  segmentZeigen("artwahl", "art", art);
  segmentZeigen("bereichwahl", "bereich", bereich);
  $("bereichwahl").hidden = art !== "ueben"; // nur beim Üben wird nach Ort getrennt
  $("pianos").innerHTML = art === "einstellungen" ? pianoListe() + sicherungAbschnitt() : "";
  sicherungMelden(sicherungText, sicherungFehler);
  $("lied-dazu").hidden = art !== "spielen";
  $("lied-meldung").textContent = "";
  $("video-oeffnen").hidden = !videoGeht();
  $("video-hinweis").hidden = videoGeht();
  liedMenue(false);
  listeZeigen();
}

function listeZeigen() {
  const suche = art === "spielen" ? $("lied-suche").value.trim() : "";
  const funktionen = FUNKTIONEN.filter((f) => f.art === art && (art !== "ueben" || f.bereich === bereich))
    .filter((f) => !suche || passtZurSuche(f.suchtext, suche));
  $("auswahl").classList.toggle("lieder", art === "spielen");
  if (art === "spielen") {
    const k = kategorien();
    $("auswahl").innerHTML = !suche ? reihenBauen(funktionen)
      : funktionen.length ? `<div class="treffer">${funktionen.map((f) => liedKarte(f, k)).join("")}</div>`
      : `<p class="leer">Kein passendes Lied gefunden.</p>`;
    reihenZurueckschieben();
    return;
  }
  if (art === "einstellungen") funktionen.unshift(designKarte());
  $("auswahl").innerHTML = funktionen.map((f) => `<div class="karte"><button type="button" class="funktion" data-id="${f.id}">
      <svg viewBox="0 0 84 84" aria-hidden="true">${f.bild}</svg>
      <span><strong>${f.titel}</strong><small>${f.text}</small></span>
    </button></div>`).join("")
    || `<p class="leer">Hier gibt es noch keine Übungen.</p>`;
}

function startZeigen() {
  modus = null;
  anhoerenStoppen("ende");
  korrekturBeenden(true);
  mikrofonStoppen();
  nachLoslassen = null;
  schalterZuruecksetzen();
  clearTimeout(pausenTimer);
  akkordStoppen();
  allesLoslassen();
  $("lied-suche").value = "";
  bereichZeigen();
  $("spiel").hidden = true;
  $("start").hidden = false;
  reihenZurueckschieben(); // geht erst, wenn die Reihen zu sehen sind
  ordnerLesen();
}

function funktionOeffnen(id) {
  modus = id;
  const funktion = FUNKTIONEN.find((f) => f.id === id);
  $("titel").textContent = funktion.name || funktion.titel;
  $("zurueck").lastChild.textContent = funktion.art === "einstellungen" ? " Zurück" : " Start";
  document.body.dataset.modus = id; // blendet per CSS die passenden Schalter ein
  document.body.classList.toggle("am-klavier", funktion.bereich === "klavier");
  document.body.classList.toggle("im-stueck", funktion.art !== "ueben");
  $("von-vorne").disabled = false; // das Registrieren eines Pianos sperrt es zeitweise
  $("antworten").hidden = true;
  $("start").hidden = true;
  $("spiel").hidden = false;
  stand = { richtig: 0, gesamt: 0 };
  standZeigen();
  if (id === "klavier-akkorde") { // die Hände sind am Klavier, nicht am Bildschirm
    akkordNennenAn = false;
    akkordSchalterZeigen();
  }
  smartZeigen();
  aufgabeStarten();
  if (funktion.bereich === "klavier") zuhoeren();
}

// ---------- Klaviatur ----------
const tasten = new Map();
const gehalten = new Map(); // ein Eintrag pro Finger
let nachLoslassen = null; // wird ausgeführt, sobald kein Finger mehr auf einer Taste liegt

function nachLoslassenAusfuehren() {
  const aktion = nachLoslassen;
  nachLoslassen = null;
  aktion?.();
}

function tasteGespielt(note) {
  if (modus && !nichtsOffen) aktiveFunktion().taste(note);
}

function oktaveSetzen(oktave) {
  nachLoslassen = null;
  aktuelleOktave = oktave;
  tastenZeigen(oktave.start, TASTEN_PRO_OKTAVE);
}

// Zeigt die Tasten ab einem Ton (muss eine weiße Taste sein) und lädt die Töne dafür.
function tastenZeigen(start, anzahl) {
  const bisher = NOTEN;
  NOTEN = notenAb(start, anzahl);
  UEBUNGSNOTEN = NOTEN.filter((n) => !n.schwarz);
  // Nur neu aufbauen, wenn schwarze und weiße Tasten anders liegen als bisher
  const muster = (noten) => noten.map((n) => (n.schwarz ? "s" : "w")).join("");
  if (muster(bisher) !== muster(NOTEN) || bisher[0].name !== NOTEN[0].name) klaviaturBauen();

  tasten.clear();
  NOTEN.forEach((note, i) => {
    tasten.set(note, $("tasten").children[i]);
    aufnahmeLaden(note.midi);
  });

  // Kleine Übersicht: Wo auf dem ganzen Klavier (52 weiße Tasten) liegen wir?
  const erste = 23 + NOTEN[0].stufe;
  let svg = "";
  for (let i = 0; i < 52; i++) {
    const hell = i >= erste && i < erste + UEBUNGSNOTEN.length;
    svg += `<rect x="${i * 10 + 1}" width="8" height="10" fill="#fbfcfc" fill-opacity="${hell ? 1 : 0.28}"/>`;
  }
  $("lage-bild").innerHTML = svg;
}

function allesLoslassen() {
  gehalten.forEach((g) => { g.stopp(); g.taste.classList.remove("gedrueckt"); });
  gehalten.clear();
}

// Baut die Tasten für NOTEN auf
function klaviaturBauen() {
  allesLoslassen();
  $("tasten").replaceChildren();
  let weisse = 0;
  NOTEN.forEach((vorlage, i) => {
    const taste = document.createElement("button");
    taste.type = "button";
    taste.className = "taste " + (vorlage.schwarz ? "schwarz" : "weiss");
    taste.setAttribute("aria-label", langerName(vorlage));
    if (vorlage.schwarz) {
      taste.style.left = `${(weisse / UEBUNGSNOTEN.length) * 100}%`;
      taste.style.width = `${64 / UEBUNGSNOTEN.length}%`;
    } else {
      weisse++;
      const name = document.createElement("span");
      name.textContent = vorlage.name;
      taste.append(name);
    }

    taste.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      loslassen(e);
      taste.classList.add("gedrueckt");
      gehalten.set(e.pointerId, { taste, stopp: tonStarten(NOTEN[i].midi) });
      tasteGespielt(NOTEN[i]);
    });
    // Bedienung über Tastatur oder VoiceOver
    taste.addEventListener("click", (e) => {
      if (e.detail !== 0) return;
      tonStarten(NOTEN[i].midi)();
      tasteGespielt(NOTEN[i]);
    });

    $("tasten").append(taste);
  });
}

function loslassen(e) {
  const eintrag = gehalten.get(e.pointerId);
  if (!eintrag) return;
  gehalten.delete(e.pointerId);
  eintrag.stopp();
  const nochGedrueckt = [...gehalten.values()].some((g) => g.taste === eintrag.taste);
  if (!nochGedrueckt) eintrag.taste.classList.remove("gedrueckt");
  if (!gehalten.size) nachLoslassenAusfuehren();
}

window.addEventListener("pointerup", (e) => {
  tonAktivieren(); // Safari gibt den Ton erst beim Loslassen frei
  loslassen(e);
});
window.addEventListener("pointercancel", loslassen);
document.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------- Knöpfe und Start ----------
function namenZeigen(an) {
  document.body.classList.toggle("ohne-namen", !an);
  $("namen").setAttribute("aria-pressed", an);
}

$("profil").addEventListener("click", () => {
  reiter = art;
  art = "einstellungen";
  bereichZeigen();
});
$("einstellungen-zu").addEventListener("click", () => {
  art = art === "design" ? "einstellungen" : reiter;
  bereichZeigen();
});
$("designs").addEventListener("click", (e) => {
  const knopf = e.target.closest("[data-design]");
  if (!knopf) return;
  designSetzen(knopf.dataset.design);
  speichern("design", { id: design });
  for (const k of $("designs").children) k.setAttribute("aria-pressed", k === knopf);
});
$("artwahl").addEventListener("click", (e) => {
  if (!e.target.dataset.art) return;
  art = e.target.dataset.art;
  bereichZeigen();
});
$("bereichwahl").addEventListener("click", (e) => {
  if (!e.target.dataset.bereich) return;
  bereich = e.target.dataset.bereich;
  bereichZeigen();
});
$("auswahl").addEventListener("click", (e) => {
  if (reihenTipp(e)) return; // aus kategorien.js
  const knopf = e.target.closest(".funktion");
  if (!knopf) return;
  if (knopf.dataset.id === "design") {
    art = "design";
    bereichZeigen();
    $("start").scrollTop = 0;
  } else funktionOeffnen(knopf.dataset.id);
});
$("lied-menue-auf").addEventListener("click", () => liedMenue($("lied-menue").hidden));
// Ein Tipp daneben oder Escape schließt die Auswahl
document.addEventListener("click", (e) => { if (!e.target.closest("#lied-menue-auf")) liedMenue(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("lied-menue").hidden) return;
  liedMenue(false);
  $("lied-menue-auf").focus();
});
$("lied-suche").addEventListener("input", listeZeigen);
$("lied-suche").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); }); // schließt die Bildschirmtastatur
$("lied-waehlen").addEventListener("click", () => $("lied-datei").click());
$("lied-datei").addEventListener("change", async (e) => {
  const dateien = [...e.target.files];
  e.target.value = ""; // damit dieselbe Datei noch einmal gewählt werden kann
  $("lied-suche").value = ""; // sonst wäre das neue Lied vielleicht nicht zu sehen
  await liederHinzufuegen(dateien);
});
$("pianos").addEventListener("click", (e) => {
  if (e.target.dataset.piano) pianoLoeschen(Number(e.target.dataset.piano));
});
$("zurueck").addEventListener("click", () => {
  if (aktiveFunktion().verlassen?.() !== false) startZeigen();
});
$("mikro-an").addEventListener("click", () => {
  anhoerenStoppen();
  mikroGewuenscht = true;
  zuhoeren();
});
// Im Hintergrund nicht mithören, beim Zurückkommen weitermachen
document.addEventListener("visibilitychange", () => {
  if (!amKlavier()) return;
  if (document.hidden) mikrofonStoppen();
  else if (!korrektur && mikrofon.zustand === "aus") zuhoeren();
});
$("namen").addEventListener("click", () => {
  const an = document.body.classList.contains("ohne-namen");
  namenZeigen(an);
});
$("oktavwahl").addEventListener("click", (e) => {
  const wahl = e.target.dataset.wahl;
  if (!wahl) return;
  const geaendert = wahl !== uebungsAuswahl;
  uebungsAuswahl = wahl;
  auswahlZeigen();
  if (geaendert) aufgabeStarten();
});
$("handwahl").addEventListener("click", (e) => {
  const wahl = e.target.dataset.hand;
  if (!wahl) return;
  const geaendert = wahl !== hand;
  hand = wahl;
  auswahlZeigen();
  if (geaendert) aufgabeStarten();
});
$("vorzeichen").addEventListener("click", () => {
  vorzeichenAn = !vorzeichenAn;
  auswahlZeigen();
  aufgabeStarten();
});
$("nennen").addEventListener("click", () => {
  nennenAn = !nennenAn;
  tonartSchalterZeigen();
  if (tonartFertig || nichtsOffen) return; // gilt ab der nächsten Tonart
  antwortenZeigen();
  melden(tonartAufforderung());
});
$("tonartnoten").addEventListener("click", () => {
  notenAn = !notenAn;
  tonartSchalterZeigen();
  if (!nichtsOffen) tonartZeichnen();
});
$("antworten").addEventListener("click", (e) => {
  if (e.target.dataset.name) aktiveFunktion().antwort(e.target);
});
$("akkordwahl").addEventListener("click", (e) => {
  const wahl = e.target.dataset.wahl;
  if (!wahl || wahl === akkordWahl) return;
  akkordWahl = wahl;
  akkordSchalterZeigen();
  aufgabeStarten();
});
$("akkordaufgabe").addEventListener("click", (e) => {
  const aufgabe = e.target.dataset.aufgabe;
  if (!aufgabe || aufgabe === akkordAufgabe) return;
  akkordAufgabe = aufgabe;
  akkordSchalterZeigen();
  aufgabeStarten();
});
// Die drei Schalter ändern nur die Anzeige, der Akkord bleibt derselbe
function akkordSchalterGeaendert() {
  akkordSchalterZeigen();
  if (nichtsOffen) return aufgabeStarten(); // vielleicht gibt es jetzt wieder etwas
  if (akkordFertig) return; // gilt ab dem nächsten Akkord
  akkordZeichnen();
  akkordAntwortenZeigen();
  melden(akkordAufforderung());
}
$("akkord-nennen").addEventListener("click", () => {
  akkordNennenAn = !akkordNennenAn;
  akkordSchalterGeaendert();
});
$("akkord-umkehrungen").addEventListener("click", () => {
  umkehrungenAn = !umkehrungenAn;
  if (!akkordFertig && !nichtsOffen) { // derselbe Akkord, wieder ab der Grundstellung
    if (akkordPause) clearTimeout(pausenTimer);
    akkordPause = false;
    umkehrung = 0;
    getroffen = new Set();
    markierungenLoeschen();
    ausschnittZeigen();
  }
  akkordSchalterGeaendert();
});
$("akkord-noten").addEventListener("click", () => {
  akkordNotenAn = !akkordNotenAn;
  akkordSchalterGeaendert();
});

for (const schalter of document.querySelectorAll(".einstellungen")) schalter.addEventListener("click", (e) => {
  const knopf = e.target.closest("button");
  if (!knopf) return;
  const id = knopf.getAttribute("aria-controls"); // nur die Schalter selbst haben eine Liste
  klappen(id && $(id).hidden ? id : null);
});
document.addEventListener("pointerdown", (e) => { // auch wer einfach weiterspielt, schließt die Liste
  if (!e.target.closest(".einstellungen")) klappen(null);
  if (!e.target.closest("#stueckschalter, #zahnrad")) schalterZeigen(false);
});
$("zahnrad").addEventListener("click", () => schalterZeigen($("stueckschalter").hidden));
$("lied-smart").innerHTML = $("smart").innerHTML;
$("lied-smart").addEventListener("click", () => $("smart").click());
$("stueckhand").addEventListener("click", (e) => {
  if (!e.target.dataset.hand || e.target.dataset.hand === stueckHand) return;
  stueckHand = e.target.dataset.hand;
  stueckStarten();
});
$("stueckversion").addEventListener("click", (e) => {
  const knopf = e.target.closest("button");
  if (knopf?.id === "version-dazu") $("version-datei").click();
  else if (knopf?.dataset.versionWeg) versionLoeschen(knopf.dataset.versionWeg);
  else if (knopf) versionSetzen(knopf.dataset.version);
});
$("version-datei").addEventListener("change", (e) => {
  const [datei] = e.target.files;
  e.target.value = "";
  versionHinzufuegen(datei);
});
$("notennamen").addEventListener("click", () => notennamenSetzen(!notennamenAn));
$("bereich-an").addEventListener("click", bereichUmschalten);
$("system").addEventListener("pointerdown", blattAnfassen);
$("system").addEventListener("pointermove", blattZiehen);
$("system").addEventListener("pointerup", blattLoslassen);
$("system").addEventListener("pointercancel", blattLoslassen);
$("system").addEventListener("wheel", blattRollen, { passive: false });
$("von-vorne").addEventListener("click", () => {
  anhoerenStoppen("neu");
  if (aktiveFunktion().verlassen?.() !== false) aufgabeStarten();
});
$("ueberspringen").addEventListener("click", () => aktiveFunktion().weiter());

$("smart").addEventListener("click", () => {
  smart[modus] = !smart[modus];
  smartZeigen();
  if (liedOffen()) return liedSmartGewechselt();
  // Die Aufgabe bleibt stehen, außer sie ist schon gewusst
  if (nichtsOffen || !wirdGefragt(modus, aktiveFunktion().aufgabeId())) aufgabeStarten();
});
$("gewusst-oeffnen").addEventListener("click", gewusstZeigen);
$("gewusst-zurueck").addEventListener("click", gewusstSchliessen);
$("gewusst-liste").addEventListener("click", (e) => {
  if (!e.target.dataset.id) return;
  delete lernstand[lernfach()][e.target.dataset.id];
  speichern("lernstand", lernstand);
  gewusstZeigen();
});
$("alles-zurueck").addEventListener("click", () => {
  if (!confirm("Wirklich alles wieder üben? Der Lernstand dieser Funktion wird gelöscht.")) return;
  delete lernstand[lernfach()];
  speichern("lernstand", lernstand);
  gewusstZeigen();
});

// Früher gespeicherte Punktestände und Schalter werden nicht mehr gebraucht
try {
  ["stand", "stand-akkorde", "stand-tonarten", "stand-dreiklaenge",
    "smart", "namen", "auswahl", "hand", "tonarten-nennen", "tonarten-noten", "akkorde-wahl",
    "akkorde-aufgabe", "akkorde-mit-nennen", "akkorde-umkehrungen", "akkorde-noten-zeigen",
    "notennamen", "balken"]
    .forEach((name) => localStorage.removeItem("klavier." + name));
} catch { /* ohne Speicher gibt es nichts aufzuräumen */ }

// Die veröffentlichte App startet auch ohne Internet, siehe sw.js. In der Vorschau am PC wäre das
// nur im Weg, dort soll jede Änderung sofort da sein
if (liederAmGeraet && navigator.serviceWorker) {
  const ersteMal = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").catch(() => { /* dann eben nur mit Internet */ });
  navigator.serviceWorker.addEventListener("controllerchange", () => { // eine neue Fassung ist da
    if (!ersteMal && !modus && !sicherungLaeuft && !document.querySelector("dialog[open]")) location.reload();
  });
  navigator.storage?.persist?.().catch(() => {}); // bittet darum, dass der Lernstand nie aufgeräumt wird
}

pianos = laden("pianos", []);
eigeneLieder = laden("lieder", []);
liederEintragen();
oktaveSetzen(NORMAL);
startZeigen();
