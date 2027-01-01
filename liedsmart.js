"use strict";

// ---------- Smart in Liedern ----------
// Dieselbe Regel wie in den Übungen: Jeder Takt zählt, wie oft er in Folge richtig war. Ab GEWUSST_AB
// ist er gewusst, ein Fehler setzt ihn auf null zurück. Das zählt auch ohne Smart und steht im
// Lernstand, je Version und Hand. Mit Smart wiederholt die App nur, was noch nicht gewusst ist:
// zuerst die Takte, in denen es zuletzt gehakt hat, dann die übrigen. Eine Stelle bleibt dran, bis sie
// zweimal hintereinander klappt.
const STELLE_TAKTE = 4;  // so viele Takte hat eine Stelle höchstens
const STELLE_SAUBER = 2; // so oft muss sie hintereinander klappen

let hakenTakt = null;    // in diesem Takt hat es in diesem Durchlauf schon gehakt
let schrittSeit = 0;     // seit wann auf den jetzigen Ton gewartet wird, 0: noch nicht losgespielt
let rundeHakt = false;   // hat es in dieser Wiederholung gehakt?
let uebung = null;       // die Stelle, die Smart gerade wiederholt: { fach, von, bis, sauber, bereich }

const liedFach = () => (liedOffen() ? `lied:${stueck.id}:${stueckHand}` : modus);
const liedTakte = () => (liedOffen() ? [...new Set(schritte.map((s) => s.takt))] : []);
const taktWert = (takt) => lernstand[liedFach()]?.[takt];

function taktWerten(takt, wert) {
  if (taktWert(takt) === wert) return;
  (lernstand[liedFach()] ||= {})[takt] = wert;
  speichern("lernstand", lernstand);
  smartZeigen();
}

// zoegern: kein falscher Ton, aber lange gewartet. Das allein löscht nichts, was schon gewusst ist
function hakenMerken(zoegern = false) {
  const { takt } = schritte[schrittNr];
  rundeHakt = true;
  if (hakenTakt === takt && zoegern) return;
  hakenTakt = takt;
  if (!zoegern || !istGewusst(liedFach(), takt)) taktWerten(takt, 0);
}

// Nach jedem gespielten Ton, bevor es weitergeht
function taktPruefen() {
  const { takt, beginn, art } = schritte[schrittNr];
  const jetzt = performance.now();
  if (schrittSeit && art === "gespielt" && schrittNr) {
    const sekunden = (jetzt - schrittSeit) / 1000;
    const noetig = (beginn - schritte[schrittNr - 1].beginn) * viertelDauer();
    // Bei mehr als 45 Sekunden war es wohl eine Pause
    if (sekunden > noetig * 2 + 4 && sekunden < 45) hakenMerken(true);
  }
  const weiter = schrittNr < grenzen().letzter;
  schrittSeit = weiter ? jetzt : 0;
  if (weiter && schritte[schrittNr + 1].takt === takt) return;
  if (hakenTakt !== takt && schritte.every((s) => s.takt !== takt || s.art === "gespielt")) taktWerten(takt, Math.min(GEWUSST_AB, (taktWert(takt) || 0) + 1));
  hakenTakt = null;
}

// Benachbarte Takte zusammenfassen: [{ von, bis }]
function stellenAus(takte, hoechstens = Infinity) {
  const stellen = [];
  for (const takt of takte) {
    const davor = stellen.at(-1);
    if (davor?.bis === takt - 1 && takt - davor.von < hoechstens) davor.bis = takt;
    else stellen.push({ von: takt, bis: takt });
  }
  return stellen;
}

const hakenTakte = () => liedTakte().filter((takt) => taktWert(takt) === 0);
const stellenText = ({ von, bis }) => (von === bis ? `${von + 1}` : `${von + 1}–${bis + 1}`);
const stelleLaeuft = () => uebung !== null && wiederholung === uebung.bereich && uebung.fach === liedFach();

// Die nächste Stelle ab diesem Takt, am Ende des Lieds geht es vorne weiter
function stelleSuchen(ab) {
  const haken = hakenTakte();
  const offen = haken.length ? haken : liedTakte().filter((takt) => !istGewusst(liedFach(), takt));
  const danach = offen.filter((takt) => takt >= ab);
  return stellenAus(danach.length ? danach : offen, STELLE_TAKTE)[0];
}

function stelleStarten(ab, davor) {
  const stelle = stelleSuchen(ab);
  const hakt = hakenTakte().length > 0;
  let text = "Hier weißt du alles! Schalte Smart aus oder lege unter „Gewusst“ etwas zurück.";
  if (stelle) {
    const [erster, letzter] = [stueck.takte[stelle.von], stueck.takte[stelle.bis]];
    uebung = { ...stelle, fach: liedFach(), sauber: 0, bereich: { von: erster.beginn, bis: runden(letzter.beginn + letzter.dauer) } };
    bereichSetzen(uebung.bereich);
    text = `${davor || (hakt ? "Hier hat es gehakt:" : "Smart übt")} Takt ${stellenText(stelle)}`;
  } else {
    uebung = null;
    if (wiederholung) bereichSetzen(null);
    if (davor) springen(0); // eben fertig geworden: zurück an den Anfang
  }
  [hakenTakt, schrittSeit, rundeHakt] = [null, 0, false];
  if ($("ergebnis").hidden) hinweis(text, "richtig", stelle ? 4 : 7);
}

// Am Ende jeder Wiederholung
function stelleWeiter(sauber) {
  uebung.sauber = sauber ? uebung.sauber + 1 : 0;
  if (!sauber) return hinweis("Noch einmal. Klappt es zweimal hintereinander, geht es weiter.", "", 4);
  const { von, bis } = uebung;
  const gewusst = liedTakte().every((takt) => takt < von || takt > bis || istGewusst(liedFach(), takt));
  if (uebung.sauber < STELLE_SAUBER && !gewusst) return hinweis("Richtig! Jetzt noch einmal.", "richtig");
  const danach = stelleSuchen(bis + 1);
  stelleStarten(bis + 1, danach?.von === von && danach.bis === bis ? "Sehr gut! Jetzt fehlt nur noch" : "Das sitzt! Weiter mit");
}

// Nach dem Tippen auf Smart
function liedSmartGewechselt() {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  schalterZeigen(false);
  if (smart[modus]) return stelleStarten(schritte[schrittNr].takt);
  const lief = stelleLaeuft();
  uebung = null;
  if (lief) bereichSetzen(null);
}

// Wer selbst einen Bereich wählt, übt ohne Smart weiter
function liedSmartAus() {
  uebung = null;
  smart[modus] = false;
  smartZeigen();
}

document.addEventListener("DOMContentLoaded", () => {
  $("lied-gewusst").addEventListener("click", () => {
    $("fortschritt-dialog").close();
    gewusstZeigen();
  });
  $("ergebnis").addEventListener("click", (e) => {
    if (!e.target.closest("button")) return;
    ergebnisWeg();
    $("smart").click();
  });
});
