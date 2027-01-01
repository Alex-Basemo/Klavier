"use strict";

// ---------- Video mitlesen ----------
// Der Nutzer teilt den Tab mit dem Video. Die App hört den Ton mit und schaut auf die Tasten,
// während es einmal läuft. Danach schreibt sie die Noten. Alles bleibt auf diesem Gerät.
const videoGeht = () => Boolean(navigator.mediaDevices?.getDisplayMedia && window.MediaStreamTrackProcessor);
const VIDEO_HOECHSTENS = 20 * 60; // Sekunden

let mitlesen = null;   // läuft gerade: { strom, helfer, ohr, stuecke, laenge, beginn, laut }
let mitschrift = null; // fertig gelesen: { toene, quelle, faktor, art, ab, auswertung, lied }

function videoZeigen(teil, meldung = "") {
  $("start").hidden = true;
  $("video").hidden = false;
  for (const id of ["video-anleitung", "video-laeuft", "video-rechnet", "video-ergebnis"]) $(id).hidden = id !== `video-${teil}`;
  $("video-meldung").textContent = meldung;
}

function videoSchliessen() {
  videoStoppen();
  mitschrift = null;
  $("video").hidden = true;
  startZeigen();
}

function videoStoppen() {
  const m = mitlesen;
  mitlesen = null;
  if (!m) return;
  m.strom.getTracks().forEach((spur) => { spur.onended = null; spur.stop(); });
  m.helfer?.terminate();
  m.ohr?.terminate();
  $("video-bild").srcObject = null;
}

// Sammelt den Ton als eine Spur mit HOER_RATE, direkt vom geteilten Tab und in einem eigenen Helfer.
// Über einen AudioContext ging es nicht: Der läuft im Hintergrund zu langsam, und dann fehlt Ton
const TONSAMMLER = `const RATE = ${HOER_RATE}, BREITE = 16, FEIN = 64; // BREITE: so viele Werte sieht der Filter je Seite
let schritt = 0, filter, puffer, ab = 0, stelle = 0; // puffer beginnt bei Wert ab, stelle ist der nächste Ausgabewert
let block = new Float32Array(4096), n = 0, erste = null, da = 0; // da: so viele Werte kamen schon

function einrichten(rate) {
  schritt = rate / RATE;
  const weit = Math.max(1, schritt) * BREITE, grenze = 0.94 / Math.max(1, schritt);
  filter = new Float32Array(Math.ceil(weit * FEIN) + 2);
  for (let i = 0; i < filter.length; i++) {
    const x = i / FEIN;
    if (x < weit) filter[i] = grenze * (x ? Math.sin(Math.PI * grenze * x) / (Math.PI * grenze * x) : 1) * (0.5 + 0.5 * Math.cos(Math.PI * x / weit));
  }
  puffer = new Float32Array(0);
}

function weiter(neu) {
  const alle = new Float32Array(puffer.length + neu.length);
  alle.set(puffer); alle.set(neu, puffer.length);
  da += neu.length;
  const weit = Math.max(1, schritt) * BREITE;
  for (; stelle * schritt + weit < da; stelle++) {
    const mitte = stelle * schritt;
    let s = 0;
    for (let i = Math.max(0, Math.ceil(mitte - weit)); i <= mitte + weit; i++) {
      const x = Math.abs(i - mitte) * FEIN, k = Math.floor(x);
      s += alle[i - ab] * (filter[k] + (x - k) * (filter[k + 1] - filter[k]));
    }
    block[n++] = s;
    if (n === block.length) {
      postMessage({ block, zeit: (performance.timeOrigin + performance.now()) / 1000 }, [block.buffer]);
      block = new Float32Array(4096); n = 0;
    }
  }
  const weg = Math.max(0, Math.min(alle.length, Math.floor(stelle * schritt - weit) - ab));
  puffer = alle.slice(weg);
  ab += weg;
}

onmessage = async ({ data }) => {
  const leser = data.getReader();
  for (;;) {
    const { value: ton, done } = await leser.read();
    if (done) return;
    const { numberOfFrames: zahl, numberOfChannels: kanaele, sampleRate: rate, timestamp } = ton;
    if (!schritt) einrichten(rate);
    const summe = new Float32Array(zahl), kanal = new Float32Array(zahl);
    for (let k = 0; k < kanaele; k++) {
      ton.copyTo(kanal, { planeIndex: k, format: "f32-planar" });
      for (let i = 0; i < zahl; i++) summe[i] += kanal[i] / kanaele;
    }
    ton.close();
    // Fehlt doch einmal ein Stück, kommt dort Stille hin. Sonst passte danach nichts mehr zum Bild
    erste ??= timestamp;
    const fehlt = Math.round(((timestamp - erste) / 1e6) * rate) - da;
    if (fehlt > 0.06 * rate) weiter(new Float32Array(fehlt));
    weiter(summe);
  }
};`;

async function videoStarten() {
  let strom;
  try {
    strom = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      selfBrowserSurface: "exclude", surfaceSwitching: "exclude", systemAudio: "include",
    });
  } catch (e) {
    videoZeigen("anleitung", e.name === "NotAllowedError" ? "Du hast keinen Tab ausgewählt." : "Das Mitlesen klappt in diesem Browser nicht. Nimm Chrome oder Edge am PC.");
    return;
  }
  if ($("video").hidden) return strom.getTracks().forEach((s) => s.stop()); // inzwischen wieder verlassen
  if (!strom.getAudioTracks().length) {
    strom.getTracks().forEach((s) => s.stop());
    videoZeigen("anleitung", "Der Ton fehlt. Wähle den Tab noch einmal aus und schalte dabei den Ton mit ein.");
    return;
  }
  const m = mitlesen = { strom, stuecke: [], laenge: 0, beginn: null, laut: 0, da: false };
  try {
    const adresse = URL.createObjectURL(new Blob([TONSAMMLER], { type: "text/javascript" }));
    m.ohr = new Worker(adresse);
    URL.revokeObjectURL(adresse);
    m.ohr.onerror = (e) => console.error(e.message);
    m.ohr.onmessage = ({ data: { block, zeit } }) => {
      if (mitlesen !== m) return;
      m.stuecke.push(block);
      m.laenge += block.length;
      // Die Blöcke kommen mal etwas später an, aber nie zu früh. Der pünktlichste zählt
      m.beginn = Math.min(m.beginn ?? Infinity, zeit - m.laenge / HOER_RATE);
      for (let i = 0; i < block.length; i += 4) m.laut = Math.max(m.laut, Math.abs(block[i]));
      if (m.laenge > VIDEO_HOECHSTENS * HOER_RATE) videoFertig();
      else videoStandZeigen();
    };
    const ton = new MediaStreamTrackProcessor({ track: strom.getAudioTracks()[0], maxBufferSize: 200 }).readable;
    m.ohr.postMessage(ton, [ton]);

    m.helfer = new Worker("tastensehen.js");
    m.helfer.onmessage = ({ data }) => {
      if (data.art === "stand") { m.da = data.da; m.feld = data.feld; }
      if (data.art === "fehler") console.error(data.text);
      if (data.art === "ergebnis") m.gesehen?.(data.ergebnis);
    };
    m.helfer.onerror = (e) => { console.error(e.message); m.gesehen?.(null); };
    const { readable } = new MediaStreamTrackProcessor({ track: strom.getVideoTracks()[0] });
    m.helfer.postMessage({ art: "los", bilder: readable }, [readable]);
  } catch (e) {
    console.error(e);
    if (mitlesen !== m) return;
    videoStoppen();
    videoZeigen("anleitung", "Das Mitlesen konnte nicht starten. Versuch es noch einmal.");
    return;
  }
  strom.getTracks().forEach((spur) => { spur.onended = () => { if (mitlesen === m) videoFertig(); }; });
  $("video-bild").srcObject = strom;
  $("video-bild").play().catch(() => {});
  videoZeigen("laeuft");
  videoStandZeigen();
  hoermodellLaden().catch(() => {}); // schon einmal vorladen, damit es danach schneller geht
}

function videoStandZeigen() {
  const { laut, laenge, da, feld } = mitlesen;
  const s = Math.floor(laenge / HOER_RATE);
  $("video-stand").textContent = laut < 0.003 ? "Ich höre noch nichts. Spiel das Video jetzt ab."
    : da ? "Ich sehe die Tasten und höre mit." : "Ich höre mit. Die Tasten sehe ich gerade nicht.";
  $("video-zeit").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const rahmen = $("video-feld");
  rahmen.hidden = !feld;
  if (feld) {
    const [l, o, r, u] = feld.map((x) => Math.max(0, Math.min(1, x)) * 100);
    Object.assign(rahmen.style, { left: `${l}%`, top: `${o}%`, width: `${r - l}%`, height: `${u - o}%` });
  }
}

async function videoFertig() {
  const m = mitlesen;
  if (!m || m.gesehen) return;
  videoZeigen("rechnet");
  const stand = (text) => { $("video-rechnet").textContent = text; };
  stand("Ich schreibe die Noten …");
  try {
    const gesehen = await new Promise((fertig) => {
      m.gesehen = fertig;
      m.helfer.postMessage({ art: "fertig" });
      setTimeout(() => fertig(null), 40000); // antwortet der Helfer nicht, reicht der Ton
    });
    if (mitlesen !== m) return;
    videoStoppen();
    if (m.laut < 0.003) throw new LiedFehler("Ich habe keinen Ton gehört. Schalte beim Auswählen des Tabs den Ton mit ein.");
    const ton = new Float32Array(m.laenge);
    let ab = 0;
    for (const s of m.stuecke) { ton.set(s, ab); ab += s.length; }
    if (gesehen) {
      for (let i = 0; i < gesehen.zahl; i++) gesehen.zeiten[i] -= m.beginn;
      for (const b of gesehen.balken) for (const t of [b, ...b.toene]) { t.von -= m.beginn; t.bis -= m.beginn; }
    }
    const gehoert = await aufnahmeHoeren(ton, (teil) => stand(`Ich schreibe die Noten … ${Math.round(teil * 100)} %`));
    if ($("video").hidden) return;
    const { toene: gelesen, quelle } = zusammenfuehren(gehoert, gesehen);
    const toene = nachklangMessen(selbstPruefen(gelesen, quelle, gehoert), gehoert);
    if (toene.length < 8) throw new LiedFehler("Ich habe zu wenige Klaviertöne erkannt.");
    // Ohne Balken wird es ungenauer. Dann soll zu lesen sein, woran es lag
    const grund = quelle !== "ton" ? "" : !gesehen ? "Das Bild konnte ich nicht auswerten."
      : gesehen.gesehen < 0.3 * gesehen.zahl ? "Die Tastatur war im Bild nicht gut zu erkennen."
      : !gesehen.balken.length ? "Fallende Balken habe ich im Bild nicht gefunden." : "Das Bild passte nicht zum Ton.";
    mitschrift = { toene, quelle, grund, faktor: 1 };
    mitschriftRechnen();
    $("video-titel").value = $("video-von").value = $("video-vorschlaege").innerHTML = "";
    videoZeigen("ergebnis");
    mitschriftZeigen();
  } catch (e) {
    if (!(e instanceof LiedFehler)) console.error(e);
    if ($("video").hidden) return;
    videoStoppen();
    videoZeigen("anleitung", e instanceof LiedFehler ? e.message : "Das hat leider nicht geklappt. Versuch es noch einmal.");
  }
}

// ---------- Ergebnis ansehen und anpassen ----------
function mitschriftRechnen() {
  const m = mitschrift;
  m.auswertung = schlaegeAuswerten(m.toene, m.faktor);
  const { art, ab } = taktFinden(m.auswertung, m.gewaehlt);
  Object.assign(m, { art, ab });
}

function mitschriftZeigen() {
  const m = mitschrift;
  m.lied = liedSchreiben(m.auswertung, m, "");
  const unsicher = m.lied.klaenge.flatMap((k) => k.toene).filter((t) => t.unsicher && !t.gebunden).length;
  $("video-gefunden").textContent = `${m.quelle === "balken" ? "Ich habe die fallenden Balken gelesen." : m.quelle === "beides" ? "Ich habe die Tasten gesehen und gehört." : `${m.grund} Ich habe nur zugehört, das ist ungenauer.`} `
    + `${m.toene.length} Töne in ${m.lied.takte.length} Takten.${unsicher ? ` Bei ${unsicher === 1 ? "einem Ton" : `${unsicher} Tönen`} bin ich nicht sicher, dort steht ein Fragezeichen.` : ""}`;
  segmentZeigen("video-taktart", "takt", m.art);
  segmentZeigen("video-werte", "faktor", String(m.faktor));
  notenVorschau(m.lied, $("video-noten"));
}

// Zeichnet den Anfang eines Liedes in ein eigenes Bild
function notenVorschau(lied, bild) {
  $("system").innerHTML = ""; // beide Bilder benutzen dieselben Kennungen
  stueck = { ...lied, fassungen: { original: lied } };
  stueckKlaenge = lied.klaenge;
  stueckHand = "beide";
  wiederholung = null;
  wahlSetzen(false);
  schrittNr = 0;
  schritteBauen();
  notenblattZeichnen(bild, 1500);
  bild.style.width = `${1.25 * bild.viewBox.baseVal.width}px`;
  stueck = null;
}

async function mitschriftSpeichern() {
  const eingabe = (id) => $(id).value.replace(/\s+/g, " ").trim().slice(0, 80);
  const lied = { ...mitschrift.lied, titel: eingabe("video-titel") || "Lied aus Video", von: eingabe("video-von"), ausVideo: true };
  lied.id = `eigen-${Date.now().toString(36)}-${eigeneLieder.length}`;
  const gepackt = liedPacken(lied);
  $("video-speichern").disabled = true;
  try {
    if (!(await liedInOrdnerLegen(gepackt))) eigeneSpeichern([...eigeneLieder, gepackt]);
  } catch (e) {
    $("video-meldung").textContent = e instanceof LiedFehler ? e.message : "Das Speichern hat nicht geklappt.";
    return;
  } finally {
    $("video-speichern").disabled = false;
  }
  $("video-noten").innerHTML = "";
  videoSchliessen();
  await ordnerLesen();
  $("lied-meldung").innerHTML = `<span class="richtig">„${sicher(lied.titel)}“ ist dabei.</span>`;
}

// ---------- Als MusicXML-Datei speichern ----------
// Nur für Lieder aus Videos: eine Stimme je Hand, ohne Pedal und Wiederholungen
function liedAlsXml(lied) {
  const einheit = 10080; // so viele Schritte hat ein Viertel, passend zu runden()
  const lang = (x) => Math.round(x * einheit);
  const formen = { 8: "breve", 4: "whole", 2: "half", 1: "quarter", 0.5: "eighth", 0.25: "16th", 0.125: "32nd", 0.0625: "64th", 0.03125: "128th" };
  const form = ({ wert, punkte, tupel }) => `<type>${formen[wert]}</type>${"<dot/>".repeat(punkte)}${tupel ? `<time-modification><actual-notes>${tupel}</actual-notes><normal-notes>2</normal-notes></time-modification>` : ""}`;
  const zeichen = (art, zeile) => `<clef number="${zeile}"><sign>${art}</sign><line>${art === "F" ? 4 : 2}</line></clef>`;
  const weiter = new Set(lied.klaenge.flatMap((k) => k.toene.filter((t) => t.gebunden).map((t) => `${k.hand}${t.midi}/${k.beginn}`)));
  const schluessel = { rechts: "G", links: "F" };
  for (const hand of ["rechts", "links"]) schluessel[hand] = lied.klaenge.find((k) => k.hand === hand)?.schluessel || schluessel[hand];

  const note = (k, t, i, zeile) => {
    const stamm = stammVon(t.stufe);
    const halb = versetzung(t);
    const bindet = weiter.has(`${k.hand}${t.midi}/${runden(k.beginn + k.dauer)}`);
    return `<note>${i ? "<chord/>" : ""}<pitch><step>${"CDEFGAB"[stamm]}</step>${halb ? `<alter>${halb}</alter>` : ""}<octave>${Math.floor(t.stufe / 7) + 4}</octave></pitch><duration>${lang(k.dauer)}</duration>`
      + `${t.gebunden ? '<tie type="stop"/>' : ""}${bindet ? '<tie type="start"/>' : ""}<voice>${zeile === 1 ? 1 : 5}</voice>${form(k)}<staff>${zeile}</staff>`
      + `${t.gebunden || bindet ? `<notations>${t.gebunden ? '<tied type="stop"/>' : ""}${bindet ? '<tied type="start"/>' : ""}</notations>` : ""}</note>`;
  };
  const takte = lied.takte.map((t, nr) => {
    const davor = lied.takte[nr - 1];
    let xml = `<measure number="${nr + 1}">`;
    if (!davor) {
      xml += `<attributes><divisions>${einheit}</divisions><key><fifths>${t.v}</fifths></key><time><beats>${t.zaehler}</beats><beat-type>${t.nenner}</beat-type></time><staves>2</staves>${zeichen(schluessel.rechts, 1)}${zeichen(schluessel.links, 2)}</attributes>`
        + `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${lied.tempo}</per-minute></metronome></direction-type><sound tempo="${lied.tempo}"/></direction>`;
    }
    ["rechts", "links"].forEach((hand, i) => {
      const zeile = i + 1;
      const pause = (ab, dauer) => (gleich(dauer, t.dauer)
        ? `<note><rest measure="yes"/><duration>${lang(dauer)}</duration><voice>${i ? 5 : 1}</voice><staff>${zeile}</staff></note>`
        : zerlegen(ab, dauer, true).map((p) => `<note><rest/><duration>${lang(p.dauer)}</duration><voice>${i ? 5 : 1}</voice>${form(p)}<staff>${zeile}</staff></note>`).join(""));
      if (i) xml += `<backup><duration>${lang(t.dauer)}</duration></backup>`;
      let bis = 0;
      for (const k of lied.klaenge.filter((x) => x.takt === nr && x.hand === hand)) {
        const ab = runden(k.beginn - t.beginn);
        if (ab > bis + FAST) xml += pause(bis, runden(ab - bis));
        if (k.schluessel !== schluessel[hand]) {
          schluessel[hand] = k.schluessel;
          xml += `<attributes>${zeichen(k.schluessel, zeile)}</attributes>`;
        }
        xml += k.toene.map((ton, j) => note(k, ton, j, zeile)).join("");
        bis = runden(ab + k.dauer);
      }
      if (bis < t.dauer - FAST) xml += pause(bis, runden(t.dauer - bis));
    });
    return `${xml}</measure>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${sicher(lied.titel)}</work-title></work>${lied.von ? `<identification><creator type="composer">${sicher(lied.von)}</creator></identification>` : ""}<part-list><score-part id="P1"><part-name>Klavier</part-name></score-part></part-list><part id="P1">
${takte.join("\n")}
</part></score-partwise>`;
}

function liedHerunterladen(key) {
  const gruppe = liedGruppen().find((g) => g.key === key);
  const ausVideo = gruppe?.versionen.find((v) => v.lied.ausVideo)?.lied;
  if (!ausVideo) return;
  const gepackt = { ...ausVideo, titel: gruppe.titel };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([liedAlsXml(liedEntpacken(gepackt))], { type: "application/vnd.recordare.musicxml+xml" }));
  a.download = `${gepackt.titel.replace(/[\\/:*?"<>|]/g, " ").trim() || "Lied"}.musicxml`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- Knöpfe ----------
document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  $("video-oeffnen").addEventListener("click", () => videoZeigen("anleitung"));
  $("video-zurueck").addEventListener("click", () => {
    if (mitschrift && !confirm("Ohne Speichern zurück? Das Mitgelesene geht verloren.")) return;
    videoSchliessen();
  });
  $("video-los").addEventListener("click", videoStarten);
  $("video-fertig").addEventListener("click", videoFertig);
  $("video-taktart").addEventListener("click", (e) => {
    if (!e.target.dataset.takt || !mitschrift) return;
    const { art, ab } = taktFinden(mitschrift.auswertung, e.target.dataset.takt);
    Object.assign(mitschrift, { art, ab, gewaehlt: art });
    mitschriftZeigen();
  });
  $("video-schieben").addEventListener("click", () => {
    mitschrift.ab = (mitschrift.ab + 1) % TAKTARTEN[mitschrift.art][0];
    mitschriftZeigen();
  });
  $("video-werte").addEventListener("click", (e) => {
    if (!e.target.dataset.faktor || !mitschrift) return;
    mitschrift.faktor = Number(e.target.dataset.faktor);
    mitschriftRechnen();
    mitschriftZeigen();
  });
  $("video-speichern").addEventListener("click", mitschriftSpeichern);
});
