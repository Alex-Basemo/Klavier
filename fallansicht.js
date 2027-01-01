"use strict";

// ---------- Lieder als fallende Balken ----------
// Eine zweite Ansicht für Lieder im Querformat. Sie liegt genau über dem Notenblatt, das darunter
// unsichtbar weiterläuft: Wo dessen Band gerade steht, bestimmt auch, welche Balken zu sehen sind.
// So gelten Warten, Anhören, Bereich und Wechsel von Hand oder Stufe ohne eigene Regeln.
const HAND_FARBEN = { // weiss und schwarz: Balken und Tasten, halten: Taste, die nur noch gehalten wird
  rechts: { weiss: "#76ee00", schwarz: "#5dbb00", taste: "#76ee00", halten: "#d6f7b3", haltenSchwarz: "#356b00", schrift: "#0c1a00", schein: "rgba(118, 238, 0, .7)" },
  links: { weiss: "#1874cd", schwarz: "#145fa8", taste: "#1874cd", halten: "#b9d6f2", haltenSchwarz: "#0d3f70", schrift: "#fff", schein: "rgba(70, 155, 240, .75)" },
};
const FALL_VIERTEL = 4;     // so viele Viertel sind zu sehen. Ein Viertel ist damit in jedem Lied gleich lang
const FALL_LUECKE = 0.14;  // so viel eines Viertels bleibt über jedem Balken frei, bei ganz kurzen Noten weniger
const FALL_NAH = 24;        // so nah muss der Finger an einem Griff sein, in Pixeln

let fallAn = false;  // Balken statt Noten? Gilt, bis das Lied verlassen wird
let fall = null;     // { breite, hoehe, unten, viertel, tasten, tief, toene }
let fallZeit = 0;    // dieser Zeitpunkt steht gerade an den Tasten, in Vierteln
let fallBild = null; // geplantes Bild
let fallZug = null;  // { finger, art, y, start, zeit }

const querformat = matchMedia("(orientation: landscape)");
const fallSichtbar = () => fallAn && querformat.matches && !korrektur && liedOffen();

// Nach jedem Umschalten, Drehen oder Neuzeichnen des Notenblatts
function fallEinrichten() {
  const da = fallSichtbar();
  document.body.classList.toggle("balkenansicht", da);
  klappeZeigen("ansichtwahl", "ansicht", fallAn ? "balken" : "noten");
  if (!da) { fall = null; return; }
  const rahmen = $("system").getBoundingClientRect(); // erst jetzt, die Klasse ändert den Platz
  if (rahmen.width < 10 || rahmen.height < 10) return;
  const bild = $("fallbild");
  Object.assign(bild.style, { left: `${rahmen.left}px`, top: `${rahmen.top}px`, width: `${rahmen.width}px`, height: `${rahmen.height}px` });
  const dichte = Math.min(3, devicePixelRatio || 1);
  bild.width = Math.round(rahmen.width * dichte);
  bild.height = Math.round(rahmen.height * dichte);
  const tastenbreite = rahmen.width / 52;
  const tastenhoehe = Math.max(56, Math.min(rahmen.height * 0.32, tastenbreite * 5.4)); // fast so lang wie am echten Klavier
  const unten = rahmen.height - tastenhoehe;
  fall = {
    breite: rahmen.width, hoehe: rahmen.height, dichte, unten,
    viertel: unten / FALL_VIERTEL,
    toene: fallToene(),
    ...fallTasten(rahmen.width, dichte),
  };
  fallZeit = anhoeren?.jetzt ?? zeitImBand(ansicht);
  fallZeichnen();
}

// Immer die ganze Klaviatur mit 88 Tasten. So liegt jede Taste auf dem Bildschirm da, wo sie auch am
// echten Klavier liegt, und beim Wechseln von Lied, Stufe oder Hand springt nichts.
// Alle Kanten liegen auf ganzen Bildpunkten, sonst wären die Lücken verschieden breit.
const SCHWARZ_VERSATZ = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 }; // wie am echten Klavier
function fallTasten(breite, dichte) {
  const w = breite / 52;
  const rund = (x) => Math.round(x * dichte) / dichte;
  const tasten = new Map();
  let nr = 0;
  for (const { midi, schwarz } of notenAb(21, 88)) {
    if (schwarz) {
      const x = rund((nr + SCHWARZ_VERSATZ[midi % 12] - 0.3) * w);
      tasten.set(midi, { schwarz: true, x, b: rund(0.6 * w) });
    } else {
      tasten.set(midi, { schwarz: false, x: rund(nr * w), b: rund((nr + 1) * w) - rund(nr * w) });
      nr++;
    }
  }
  return { tasten, w };
}

// Ein Balken je Anschlag, so lang wie die Note auf dem Blatt. Nur wenn dieselbe Taste vorher noch
// einmal drankommt, endet er dort: Am Klavier geht es auch nicht anders, und man sieht beide.
function fallToene() {
  const jeTaste = new Map();
  const mitspielen = (t) => stueckHand === "beide" || t.hand === stueckHand;
  for (const t of toeneSammeln(stueckKlaenge)) {
    const ton = { ...t, mitspielen: mitspielen(t) };
    const reihe = jeTaste.get(t.midi) || [];
    jeTaste.set(t.midi, reihe);
    const davor = reihe[reihe.length - 1];
    if (davor && Math.abs(davor.beginn - ton.beginn) < FAST) { // beide Stimmen auf derselben Taste
      if ((ton.mitspielen && !davor.mitspielen) || (ton.mitspielen === davor.mitspielen && ton.ende > davor.ende)) reihe[reihe.length - 1] = ton;
      continue;
    }
    if (davor) davor.ende = Math.min(davor.ende, ton.beginn);
    reihe.push(ton);
  }
  return [...jeTaste.values()].flat();
}

// Umkehrung von stelleImBand
function zeitImBand(x) {
  let nr = 0;
  while (nr + 1 < spalten.length && spalten[nr + 1].x <= x) nr++;
  const s = spalten[nr];
  return s.zeit + ((x - s.x) / ((spalten[nr + 1]?.x ?? blatt.breiteBand) - s.x)) * s.dauer;
}

// Wird bei jeder Bewegung des Notenbands aufgerufen
function fallFolgen() {
  if (!fall || fallBild) return;
  fallBild = requestAnimationFrame((jetzt) => fallBewegen(jetzt, jetzt));
}

// Von einem Schritt zum nächsten gleiten die Balken kurz, sonst folgen sie sofort
function fallBewegen(jetzt, davor) {
  fallBild = null;
  if (!fallSichtbar()) fall = null;
  if (!fall) return;
  const ziel = anhoeren?.jetzt ?? zeitImBand(ansicht);
  const rest = ziel - fallZeit;
  const sofort = anhoeren || zug || Math.abs(rest) < 0.01 || Math.abs(rest) > FALL_VIERTEL
    || matchMedia("(prefers-reduced-motion: reduce)").matches;
  fallZeit = sofort ? ziel : fallZeit + rest * (1 - Math.exp(-Math.max(8, jetzt - davor) / 60));
  fallZeichnen();
  if (!sofort) fallBild = requestAnimationFrame((naechstes) => fallBewegen(naechstes, jetzt));
}

function fallZeichnen() {
  const { breite, hoehe, dichte, unten, viertel, tasten, toene, w } = fall;
  const c = $("fallbild").getContext("2d");
  c.setTransform(dichte, 0, 0, dichte, 0, 0);
  c.fillStyle = spielfarbe("buehne");
  c.fillRect(0, 0, breite, hoehe);
  const y = (zeit) => unten - (zeit - fallZeit) * viertel;
  const bisZeit = fallZeit + unten / viertel;

  // Bahnen führen das Auge vom Balken zur Taste: dunkel über schwarzen Tasten, eine Linie vor C und F
  c.fillStyle = spielfarbe("bahn");
  for (const t of tasten.values()) if (t.schwarz) c.fillRect(t.x, 0, t.b, unten);
  for (const [midi, t] of tasten) {
    if (midi % 12 !== 0 && midi % 12 !== 5) continue;
    c.fillStyle = spielfarbe(midi % 12 ? "spur" : "spur-c");
    c.fillRect(t.x, 0, 1, unten);
  }
  c.font = "600 11px system-ui, sans-serif";
  c.textAlign = "left";
  stueck.takte.forEach((t, i) => {
    if (t.beginn < fallZeit - 1 || t.beginn > bisZeit) return;
    c.fillStyle = spielfarbe("takt");
    c.fillRect(0, y(t.beginn), breite, 1);
    c.fillStyle = spielfarbe("takt-zahl");
    c.fillText(i + 1, 5, y(t.beginn) - 4);
  });

  const { erster, letzter } = grenzen();
  const [ab, bis] = wiederholung ? [schritte[erster].beginn, schritte[letzter].ende] : [-Infinity, Infinity];
  const leuchtet = new Map(); // Taste -> { hand, neu }, neu: jetzt anschlagen, sonst nur halten
  const dran = anhoeren || zug || bereichWahl ? null : schritte[schrittNr];
  const istDran = (t) => Boolean(t.mitspielen && dran && t.beginn === dran.beginn);
  for (const t of toene) {
    if (!t.mitspielen || t.ende <= fallZeit + FAST || fallZeit < t.beginn - 0.08) continue;
    // Beim Anhören geht das Licht kurz vor dem Ende aus. So sieht man, wenn dieselbe Taste gleich
    // noch einmal kommt
    if (anhoeren && fallZeit >= t.ende - Math.min(0.12, (t.ende - t.beginn) * 0.4)) continue;
    leuchtet.set(t.midi, { hand: t.hand, neu: istDran(t) || Boolean(anhoeren) });
  }
  c.save();
  c.beginPath();
  c.rect(0, 0, breite, unten);
  c.clip();
  // Wo ein Balken auftrifft, leuchtet es über der Taste
  for (const [midi, { hand, neu }] of leuchtet) {
    const t = tasten.get(midi);
    if (!neu || !t) continue;
    const schein = c.createLinearGradient(0, unten, 0, unten - 60);
    schein.addColorStop(0, HAND_FARBEN[hand].schein);
    schein.addColorStop(1, "rgba(0, 0, 0, 0)");
    c.fillStyle = schein;
    c.fillRect(t.x - w * 0.35, unten - 60, t.b + w * 0.7, 60);
  }
  for (const schwarz of [false, true]) { // schwarze Tasten liegen auch hier obenauf
    for (const t of toene) {
      const taste = tasten.get(t.midi);
      if (!taste || taste.schwarz !== schwarz || t.ende <= fallZeit + FAST || t.beginn >= bisZeit) continue;
      const jetzt = istDran(t);
      const farbe = HAND_FARBEN[t.hand];
      const rand = schwarz ? 0 : Math.max(0.5, w * 0.06);
      const [x, b] = [taste.x + rand, taste.b - 2 * rand];
      // Hängt nur vom Notenwert ab, damit gleiche Noten gleich lang sind
      const oben = y(t.ende) + Math.min(FALL_LUECKE, (t.ende - t.beginn) * 0.45) * viertel;
      const lang = Math.max(4, y(t.beginn) - oben);
      const form = () => {
        c.beginPath();
        if (c.roundRect) c.roundRect(x, oben, b, lang, Math.min(4, b / 3, lang / 2));
        else c.rect(x, oben, b, lang);
      };
      c.globalAlpha = !t.mitspielen ? 0.25 : t.beginn < ab - FAST || t.beginn >= bis - FAST ? 0.35 : 1;
      if (schwarz) { // ein dunkler Rand trennt vom Balken der weißen Taste daneben
        c.lineWidth = 2;
        c.strokeStyle = spielfarbe("bahn");
        form();
        c.stroke();
      }
      c.fillStyle = farbe[schwarz ? "schwarz" : "weiss"];
      form();
      c.fill();
      if (jetzt) {
        c.lineWidth = dran.fehler ? 3 : 1.5;
        c.strokeStyle = dran.fehler ? "#ff4d3d" : "#fff";
        c.stroke();
      }
      // Unten im Balken stehen der Tonname und darüber der Finger
      const zeilen = t.mitspielen ? [notennamenAn && tonNamen([t]), t.finger && String(t.finger)].filter(Boolean) : [];
      if (zeilen.length) {
        c.textAlign = "center";
        const schrift = Math.max(9, Math.min(14, w * 0.7));
        c.font = `700 ${schrift}px system-ui, sans-serif`;
        // Etwas über dem unteren Rand, bei kurzen Balken in der Mitte. 0.72: so hoch sind Großbuchstaben
        const fuss = Math.min(unten, oben + lang);
        const grund = fuss - Math.max(1, Math.min(w * 0.5, (fuss - oben - schrift * 0.72) / 2));
        zeilen.forEach((text, i) => {
          const hoehe = grund - i * (schrift + 2);
          const draussen = i > 0 && hoehe - schrift * 0.72 < oben; // im kurzen Balken ist kein Platz für beides
          if (schwarz || draussen) {
            c.lineWidth = 3;
            c.lineJoin = "round";
            c.strokeStyle = spielfarbe("bahn");
            c.strokeText(text, x + b / 2, hoehe);
          }
          c.fillStyle = schwarz || draussen ? "#fff" : farbe.schrift;
          c.fillText(text, x + b / 2, hoehe);
        });
      }
    }
  }
  c.globalAlpha = 1;
  if (wiederholung) for (const zeit of [ab, bis]) griffMalen(c, Math.min(unten - 2, y(zeit)), breite);
  c.restore();
  fallTastenZeichnen(c, leuchtet);
}

function fallTastenZeichnen(c, leuchtet) {
  const { breite, hoehe, unten, tasten, w } = fall;
  const oben = unten + 3;
  c.fillStyle = spielfarbe("lack");
  c.fillRect(0, unten, breite, hoehe - unten);
  c.textAlign = "center";
  for (const schwarz of [false, true]) {
    const lang = (hoehe - oben) * (schwarz ? 0.63 : 1);
    for (const [midi, t] of tasten) {
      if (t.schwarz !== schwarz) continue;
      const an = leuchtet.get(midi);
      const farbe = an && HAND_FARBEN[an.hand];
      const kante = Math.min(3, w * 0.18);
      c.fillStyle = !an ? (schwarz ? spielfarbe("lack") : "#fbfcfc") : an.neu ? farbe[schwarz ? "schwarz" : "taste"] : farbe[schwarz ? "haltenSchwarz" : "halten"];
      c.beginPath();
      const [x, b] = schwarz ? [t.x, t.b] : [t.x, t.b - 1]; // zwischen weißen Tasten bleibt ein Strich
      if (c.roundRect) c.roundRect(x, oben, b, lang, [0, 0, kante, kante]);
      else c.rect(x, oben, b, lang);
      c.fill();
      if (schwarz) {
        c.lineWidth = 1;
        c.strokeStyle = spielfarbe("lack");
        c.stroke();
        if (!an) { // die Vorderkante hebt sie von der Fläche ab
          c.fillStyle = spielfarbe("kante");
          c.fillRect(x + b * 0.2, oben + lang - 5, b * 0.6, 2);
        }
      } else if (midi % 12 === 0) {
        c.fillStyle = an?.neu ? farbe.schrift : "#5a6a63";
        c.font = `700 ${Math.max(9, Math.min(13, w * 0.7))}px system-ui, sans-serif`;
        c.fillText("C", x + b / 2, hoehe - Math.max(8, w * 0.55));
      }
    }
  }
  // Die leuchtende Linie, an der gespielt wird
  const glanz = c.createLinearGradient(0, unten, 0, unten - 12);
  glanz.addColorStop(0, "rgba(255, 214, 120, .4)");
  glanz.addColorStop(1, "rgba(255, 214, 120, 0)");
  c.fillStyle = glanz;
  c.fillRect(0, unten - 12, breite, 12);
  c.fillStyle = "#e6b84e";
  c.fillRect(0, unten, breite, 3);
  for (const [midi, { neu }] of leuchtet) if (neu && tasten.has(midi)) funkenMalen(c, tasten.get(midi), unten, midi);
}

// Kleine Funken über einer Taste, die dran ist. Sie funkeln nur, wenn sich die Balken bewegen
function funkenMalen(c, taste, unten, midi) {
  const mitte = taste.x + taste.b / 2;
  c.fillStyle = "#fff3c4";
  [[-1, -9, 4.5], [0.95, -16, 4], [-0.55, -27, 3], [0.6, -36, 2.4]].forEach(([dx, dy, r], i) => {
    const gross = r * (0.7 + 0.3 * Math.sin(fallZeit * 9 + i * 2 + midi));
    const [x, y] = [mitte + dx * (taste.b / 2 + 3), unten + dy];
    c.beginPath();
    c.moveTo(x, y - gross);
    for (const [ex, ey] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) c.quadraticCurveTo(x, y, x + ex * gross, y + ey * gross);
    c.fill();
  });
}

function griffMalen(c, y, breite) {
  c.fillStyle = "#5b9df5";
  c.fillRect(0, y - 1, breite, 2);
  c.beginPath();
  c.arc(breite - 24, y, 9, 0, 2 * Math.PI);
  c.fill();
}

// ---------- Mit dem Finger durch die Balken fahren ----------
function fallAnfassen(e) {
  if (!fall || !e.isPrimary || e.button) return;
  anhoerenStoppen("hier");
  if (!fall) return;
  $("fallbild").setPointerCapture(e.pointerId);
  const y = e.clientY - $("fallbild").getBoundingClientRect().top;
  let art = "blatt";
  if (wiederholung && y < fall.unten + FALL_NAH) {
    const { erster, letzter } = grenzen();
    const weit = (zeit) => Math.abs(Math.min(fall.unten, fall.unten - (zeit - fallZeit) * fall.viertel) - y);
    const [von, bis] = [weit(schritte[erster].beginn), weit(schritte[letzter].ende)];
    if (Math.min(von, bis) < FALL_NAH) art = von < bis ? "von" : "bis";
  }
  zugBeginnen(art);
  fallZug = { finger: e.pointerId, art, y, start: y, zeit: zeitImBand(ansicht) };
  if (art !== "blatt") fallGriffZiehen();
}

function fallZiehen(e) {
  if (fallZug?.finger !== e.pointerId || !fall) return;
  fallZug.y = e.clientY - $("fallbild").getBoundingClientRect().top;
  if (fallZug.art === "blatt") blattSchieben(stelleImBand(Math.max(0, fallZug.zeit + (fallZug.y - fallZug.start) / fall.viertel)));
}

// Am oberen oder unteren Rand läuft das Lied weiter, für längere Bereiche
function fallGriffZiehen(davor = performance.now()) {
  zug.bild = requestAnimationFrame((jetzt) => {
    if (!fallZug || !fall || !zug) return;
    if (Math.abs(fallZug.y - fallZug.start) > 5) {
      const rand = fallZug.y < 28 ? 1 : fallZug.y > fall.unten - 14 ? -1 : 0;
      if (rand) blattSchieben(stelleImBand(Math.max(0, zeitImBand(ansicht) + rand * 0.004 * Math.min(100, jetzt - davor))));
      const zeit = zeitImBand(ansicht) + (fall.unten - fallZug.y) / fall.viertel;
      const nah = (wert) => schritte.reduce((b, s, i) => (Math.abs(wert(s) - zeit) < Math.abs(wert(schritte[b]) - zeit) ? i : b), 0);
      griffSetzen(fallZug.art, nah(fallZug.art === "von" ? (s) => s.beginn : (s) => s.ende));
      fallFolgen();
    }
    fallGriffZiehen(jetzt);
  });
}

function fallLoslassen(e) {
  if (fallZug?.finger !== e.pointerId) return;
  fallZug = null;
  if (zug) zugBeenden();
}

function fallRollen(e) {
  if (!fall || fallZug) return;
  e.preventDefault();
  anhoerenStoppen("hier");
  if (!zug?.rad) zugBeginnen("blatt");
  clearTimeout(zug.rad);
  blattSchieben(stelleImBand(Math.max(0, zeitImBand(ansicht) - (e.deltaY * (e.deltaMode ? 20 : 1)) / fall.viertel)));
  zug.rad = setTimeout(zugBeenden, 220);
}

function ansichtSetzen(balken) {
  if (balken === fallAn) return;
  fallAn = balken;
  if (zug) zugBeenden();
  fallEinrichten();
  if (!fallAn && !anhoeren) notenblattZeichnen(); // der Platz kann sich geändert haben
}

document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  $("ansichtwahl").addEventListener("click", (e) => {
    if (e.target.dataset.ansicht) ansichtSetzen(e.target.dataset.ansicht === "balken");
  });
  const bild = $("fallbild");
  bild.addEventListener("pointerdown", fallAnfassen);
  bild.addEventListener("pointermove", fallZiehen);
  bild.addEventListener("pointerup", fallLoslassen);
  bild.addEventListener("pointercancel", fallLoslassen);
  bild.addEventListener("wheel", fallRollen, { passive: false });
  // Dreht man das Gerät oder ändert sich der Platz, passt sich die Ansicht an
  querformat.addEventListener("change", () => {
    fallEinrichten();
    if (!liedOffen()) return;
    if (anhoeren?.tasten) anhoerenTasten(); // das kleine Klavier zeigt quer alle Tasten, hochkant nur einen Teil
    else ausschnittZeigen(schritte[schrittNr].fehler ? schritte[schrittNr].toene : []);
  });
  // Der Beobachter meldet sich erst, wenn der neue Platz wirklich feststeht. Am iPhone kommt die
  // Nachricht vom Drehen selbst zu früh.
  new ResizeObserver(() => {
    if (!liedOffen()) return;
    blattAnpassen();
    fallEinrichten();
  }).observe($("system"));
});
