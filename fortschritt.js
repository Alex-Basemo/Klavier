"use strict";

// ---------- Highscore je Lied ----------
// Wer ein Lied ganz durchspielt, bekommt ein Ergebnis: wie viel Prozent der Stellen gleich richtig
// waren. Das beste ist der Highscore. Jede Version und jede Handauswahl zählt für sich.
// Gespeichert wird { Version: { Hand: { best: 92, laeufe: [[Zeit, 85], …] } } }, der neueste zuletzt
const HAND_TEXT = { links: "Linke Hand", rechts: "Rechte Hand", beide: "Beide Hände" };
const KRONE = '<svg viewBox="0 0 24 20" aria-hidden="true"><path d="M2.500 5.500l4.800 4.200L12 2l4.700 7.700 4.800-4.200-1.900 12.500H4.400z"/></svg>';

let fortschrittText = null; // zuletzt gelesen, denn die Startseite fragt für jedes Lied
let fortschrittWert = {};
function fortschritte() {
  const text = roh("fortschritt");
  if (text !== fortschrittText) [fortschrittText, fortschrittWert] = [text, laden("fortschritt", {})];
  return fortschrittWert;
}

const liedStand = () => fortschritte()[stueck.id]?.[stueckHand];
const prozentText = (prozent) => `${prozent}\u00a0%`;
// 100 steht erst da, wenn wirklich alles richtig war
const prozentVon = (richtig, alle) => (richtig === alle ? 100 : Math.min(99, Math.round((richtig / alle) * 100)));

// Haben zwei Browser geübt, zählen die Ergebnisse aus beiden
function fortschrittVereinen(a, b) {
  const alles = structuredClone(a);
  for (const [id, haende] of Object.entries(b)) {
    const ziel = (alles[id] ||= {});
    for (const [hand, neu] of Object.entries(haende)) {
      const alt = ziel[hand] || { best: 0, laeufe: [] };
      const laeufe = [...new Map([...alt.laeufe, ...neu.laeufe]).entries()].sort((x, y) => x[0] - y[0]).slice(-30);
      ziel[hand] = { best: Math.max(alt.best, neu.best), laeufe };
    }
  }
  return alles;
}

// Nach dem Löschen eines Lieds oder einer Version
function fortschrittVergessen(id) {
  const faecher = Object.keys(lernstand).filter((fach) => Object.keys(HAND_TEXT).some((hand) => fach === `lied:${id}:${hand}`));
  for (const fach of faecher) delete lernstand[fach];
  if (faecher.length) speichern("lernstand", lernstand);
  const alle = { ...laden("fortschritt", {}) };
  if (!alle[id]) return;
  delete alle[id];
  speichern("fortschritt", alle);
}

// Für die Startseite: der Highscore dessen, was zuletzt durchgespielt wurde, etwa "92 %" oder "92 % rechts"
function kartenStand(ids) {
  const alle = ids.flatMap((id) => Object.entries(fortschritte()[id] || {}));
  if (!alle.length) return "";
  const [hand, { best }] = alle.reduce((a, b) => (b[1].laeufe.at(-1)[0] > a[1].laeufe.at(-1)[0] ? b : a));
  return `${KRONE}${prozentText(best)}${hand === "beide" ? "" : ` ${hand}`}`;
}

// ---------- Ein Durchgang ----------
// Stellen mit Fehler in diesem Durchgang. Wer zurückfährt und es noch einmal versucht, löscht sie nicht
let patzer = new Set();
const patzerMerken = () => patzer.add(schrittNr);

// Vor jedem Weitergehen. Mit der ersten Stelle beginnt ein neuer Durchgang
function durchgangPruefen() {
  ergebnisWeg();
  if (schrittNr === 0) patzer = new Set(schritte[0].fehler ? [0] : []);
}

// Am Ende des Lieds. false: Es wurde nicht ganz gespielt, das zählt nicht als Ergebnis
function durchgangWerten(ungehoert) {
  if (wiederholung || schritte.some((s) => !s.art)) return false;
  // Was die App überhört hat, zählt weder als richtig noch als falsch
  const gehoert = schritte.map((s, i) => i).filter((i) => schritte[i].art === "gespielt");
  const richtig = gehoert.filter((i) => !patzer.has(i)).length;
  const prozent = prozentVon(richtig, gehoert.length);
  const vorher = liedStand();
  const alle = { ...laden("fortschritt", {}) };
  alle[stueck.id] = { ...alle[stueck.id], [stueckHand]: {
    best: Math.max(prozent, vorher?.best ?? 0),
    laeufe: [...(vorher?.laeufe || []), [Date.now(), prozent]].slice(-30),
  } };
  speichern("fortschritt", alle);
  kroneZeigen();
  ergebnisZeigen({ prozent, richtig, gesamt: gehoert.length, vorher: vorher?.best, ungehoert });
  return true;
}

// Liegt über den Noten, bis man weiterspielt oder irgendwo tippt
function ergebnisZeigen({ prozent, richtig, gesamt, vorher, ungehoert }) {
  const neu = vorher === undefined || prozent > vorher;
  const text = vorher === undefined ? "Dein erster Highscore!" : neu ? `Neuer Highscore! Bisher ${prozentText(vorher)}`
    : prozent === vorher ? "Highscore wieder erreicht!" : `Highscore: ${prozentText(vorher)}`;
  melden("");
  $("meldung").classList.remove("kurz");
  $("ergebnis").innerHTML = `<small>Dein Ergebnis</small><strong>${prozentText(prozent)}</strong>
    <span class="highscore">${KRONE}${text}</span>
    <small>${richtig} von ${gesamt} Stellen gleich richtig.${ungehoert}</small>
    ${hakenTakte().length && !smart[modus] ? '<button type="button">Mit Smart üben</button>' : ""}`;
  $("ergebnis").classList.toggle("neu", neu);
  $("ergebnis").hidden = false;
}

function ergebnisWeg() {
  $("ergebnis").hidden = true;
}

// ---------- Anzeige im Lied ----------
// Die Krone neben dem Takt ist golden, sobald es einen Highscore gibt. Antippen zeigt mehr
function kroneZeigen() {
  const best = liedStand()?.best;
  $("fortschritt").classList.toggle("da", best !== undefined);
  $("fortschritt").setAttribute("aria-label", best === undefined ? "Highscore: noch keiner" : `Highscore: ${best} %`);
}

// Welche Version und welche Hand, etwa "Leicht · Linke Hand"
function liedAuswahl() {
  const { versionen } = stueck.lied;
  return [versionen.length > 1 && versionen.find((v) => v.id === stueck.id).name, HAND_TEXT[stueckHand]].filter(Boolean).join(" · ");
}

const tagText = (zeit) => new Date(zeit).toLocaleDateString("de-DE", { day: "numeric", month: "short" });

function fortschrittZeigen() {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  schalterZeigen(false);
  const stand = liedStand();
  $("fortschritt-was").textContent = liedAuswahl();
  $("fortschritt-zahl").innerHTML = stand ? `${KRONE}${prozentText(stand.best)}` : "";
  $("fortschritt-stellen").textContent = stand ? `Zuletzt: ${prozentText(stand.laeufe.at(-1)[1])}`
    : "Spiel das Lied einmal ganz durch, dann steht hier dein erster Highscore.";
  const haken = stellenAus(hakenTakte());
  $("haken-text").textContent = haken.length ? `Hier hakt es noch: Takt ${haken.slice(0, 8).map(stellenText).join(", ")}${haken.length > 8 ? " …" : ""}` : "";
  const liste = stand?.laeufe.slice(-12) || [];
  $("fortschritt-verlauf").innerHTML = liste.length > 1 ? verlaufZeichnen(liste, stand.best) : "";
  $("fortschritt-tag").textContent = liste.length > 1 ? `Deine letzten ${liste.length} Durchgänge` : "";
  $("fortschritt-dialog").showModal();
}

// Eine Säule je Durchgang, der Highscore in Gold. Antippen oder Zeigen nennt Tag und Wert
function verlaufZeichnen(liste, best) {
  const [breite, hoch, oben] = [300, 96, 18];
  const platz = breite / liste.length;
  const b = Math.min(24, platz - 4);
  const y = (prozent) => oben + hoch * (1 - prozent / 100);
  const krone = liste.findIndex(([, prozent]) => prozent === best);
  const saeulen = liste.map(([zeit, prozent], i) => {
    const mitte = platz * (i + 0.5);
    const [x, lang] = [mitte - b / 2, Math.max(2, (hoch * prozent) / 100)];
    const r = Math.min(4, lang);
    const letzte = i === liste.length - 1;
    const text = `${tagText(zeit)}: ${prozentText(prozent)}${i === krone ? ", dein Highscore" : ""}`;
    return `<g class="saeule${i === krone ? " best" : ""}" data-text="${text}" role="img" aria-label="${text}">
      <rect x="${platz * i}" y="0" width="${platz}" height="${oben + hoch + 20}" fill="transparent"/>
      <path d="M${x} ${oben + hoch}v${r - lang}q0 ${-r} ${r} ${-r}h${b - 2 * r}q${r} 0 ${r} ${r}v${lang - r}z"/>
      ${i === krone || (letzte && i - krone > 1) ? `<text class="wert" x="${mitte}" y="${y(prozent) - 5}" text-anchor="middle">${prozentText(prozent)}</text>` : ""}
      ${letzte || !i ? `<text x="${mitte}" y="${oben + hoch + 15}" text-anchor="middle">${tagText(zeit)}</text>` : ""}
    </g>`;
  }).join("");
  return `<svg viewBox="0 0 ${breite} ${oben + hoch + 20}">
    <path class="raster" d="M0 ${y(100)}H${breite}M0 ${y(50)}H${breite}"/><path class="grundlinie" d="M0 ${y(0)}H${breite}"/>${saeulen}</svg>`;
}

document.addEventListener("DOMContentLoaded", () => {
  $("fortschritt").innerHTML = KRONE;
  $("fortschritt").addEventListener("click", fortschrittZeigen);
  $("fortschritt-zu").addEventListener("click", () => $("fortschritt-dialog").close());
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.("#ergebnis button")) ergebnisWeg(); }, true);
  for (const art of ["click", "pointerover"]) {
    $("fortschritt-verlauf").addEventListener(art, (e) => {
      const text = e.target.closest(".saeule")?.dataset.text;
      if (text) $("fortschritt-tag").textContent = text;
    });
  }
});
