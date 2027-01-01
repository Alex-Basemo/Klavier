"use strict";

// ---------- Stücke spielen: Die App wartet, bis die richtigen Töne klingen ----------
// Am Ende geht es von selbst wieder von vorne los, beim ganzen Lied und bei einem Bereich.
let stueck = null;
let stueckKlaenge = [];    // die Noten der gewählten Version, Aufbau siehe liedimport.js
let stueckHand = "beide";  // "links", "rechts" oder "beide"
let schritte = [];         // was nacheinander zu spielen ist, siehe schritteBauen()
let schrittNr = 0;
let wiederholung = null;   // ausgewählter Bereich in Vierteln: { von, bis }, null: ganzes Lied
let mitspiel = null;       // hört gerade beim Spielen zu, siehe mehrklang.js
let runde = 0;             // wie oft schon wiederholt wurde

// "C3+E3:2" -> { toene: [{ midi, stufe }], dauer }
function klangLesen(text) {
  const [namen, dauer] = text.split(":");
  const toene = namen.split("+").map((name) => {
    const stamm = "CDEFGAB".indexOf(name[0]);
    const oktave = Number(name.slice(1)) - 4;
    return { midi: MITTLERES_C + oktave * 12 + HALBTOENE[stamm], stufe: oktave * 7 + stamm, gebunden: false };
  });
  return { toene, dauer: Number(dauer) };
}

// Bringt ein eingebautes Lied aus lieder.js in die Form der hochgeladenen
function liedLesen(lied) {
  const takte = lied.rechts.map((_, i) => ({ beginn: i * lied.viertel, dauer: lied.viertel, v: 0, zaehler: lied.viertel, nenner: 4 }));
  const klaenge = ["rechts", "links"].flatMap((hand) => lied[hand].flatMap((text, takt) => {
    let beginn = takte[takt].beginn;
    return text.split(" ").map((teil) => {
      const { toene, dauer } = klangLesen(teil);
      const klang = { hand, stimme: 0, geteilt: false, takt, beginn, dauer, ...notenwert(dauer), schluessel: hand === "links" ? "F" : "G", toene };
      beginn += dauer;
      return klang;
    });
  })).sort((a, b) => a.beginn - b.beginn);
  return { id: lied.id, titel: lied.titel, von: lied.von, tempo: 100, pedal: [], takte, klaenge };
}

// ---------- Ein Lied, mehrere Versionen ----------
// Lieder/Greensleeves.musicxml ist das Original, Lieder/Greensleeves/Leicht.musicxml die Version
// "Leicht" dazu. Im Browser gespeicherte Versionen nennen ihr Lied in gruppe.
// Ergebnis: [{ key, titel, urtitel, von, ordner, versionen: [{ id, name, lied }] }], das Original zuerst.
// urtitel: wie das Lied hieß, bevor es der Nutzer umbenannt hat
const liedKey = (name) => encodeURIComponent(name.normalize("NFC").toLowerCase());
// "ordner-Greensleeves%2FLeicht.musicxml" -> ["Greensleeves", "Leicht"]
const dateiTeile = (id) => decodeURIComponent(id.slice(7)).replace(/\.[^.]*$/, "").split("/");

function liedGruppen() {
  const gruppen = new Map();
  // version null: das Original. Es gibt dem Lied seinen Titel
  const dazu = (key, ordner, version, lied) => {
    const g = gruppen.get(key) || { key, ordner, versionen: [] };
    gruppen.set(key, g);
    const original = version === null && !g.original;
    if (original) g.original = lied;
    g.versionen.push({ id: lied.id, name: original ? "Original" : version || "Eigene Datei", lied, original });
  };
  for (const lied of LIEDER) dazu(liedKey(lied.titel), lied.titel, null, lied);
  for (const lied of ordnerLieder) {
    const [ordner, version = null] = dateiTeile(lied.id);
    dazu(liedKey(ordner), ordner, version, lied);
  }
  for (const lied of eigeneLieder) dazu(lied.gruppe || lied.id, lied.gruppenname || lied.titel, lied.version || null, lied);
  const { namen } = kategorien();
  return [...gruppen.values()].map((g) => ({
    ...g,
    titel: namen[g.key] || g.original?.titel || g.ordner,
    urtitel: g.original?.titel || g.ordner,
    von: (g.original || g.versionen.find((v) => v.lied.von)?.lied)?.von || "",
    versionen: g.versionen.sort((a, b) => b.original - a.original || a.name.localeCompare(b.name, "de", { numeric: true })),
  }));
}

const liedEnde = () => runden(stueck.takte[stueck.takte.length - 1].beginn + stueck.takte[stueck.takte.length - 1].dauer);

// Ein Schritt ist alles, was gleichzeitig angeschlagen wird, klaenge enthält es je Hand.
// klingend: Töne, die dabei noch gehalten werden oder gerade erst gespielt wurden. Sie dürfen
// mitklingen, auch alles, was mit getretenem Pedal gespielt wurde.
function schritteBauen() {
  const klaenge = stueckKlaenge.filter((k) => stueckHand === "beide" || k.hand === stueckHand);
  const zeiten = new Map();
  let offen = [];
  let pedalNr = 0;
  let imPedal = [];
  for (let i = 0; i < klaenge.length;) {
    const { beginn, takt } = klaenge[i];
    const jetzt = [];
    while (i < klaenge.length && klaenge[i].beginn === beginn) jetzt.push(klaenge[i++]);
    offen = offen.filter((k) => k.beginn + k.dauer > beginn + FAST);
    while (stueck.pedal[pedalNr]?.bis <= beginn) { pedalNr++; imPedal = []; }
    const mitPedal = stueck.pedal[pedalNr]?.von <= beginn;
    const gehalten = [...offen.flatMap((k) => k.toene), ...jetzt.flatMap((k) => k.toene.filter((t) => t.gebunden))].map((t) => t.midi);
    const haende = ["rechts", "links"].map((hand) => {
      const toene = new Map(jetzt.filter((k) => k.hand === hand).flatMap((k) => k.toene.filter((t) => !t.gebunden)).map((t) => [t.midi, t]));
      return { hand, toene: [...toene.values()].sort((a, b) => a.midi - b.midi) };
    }).filter((k) => k.toene.length);
    if (haende.length) {
      const toene = [...new Set(haende.flatMap((k) => k.toene.map((t) => t.midi)))];
      zeiten.set(beginn, { beginn, takt, klaenge: haende, toene, klingend: [...new Set([...gehalten, ...(mitPedal ? imPedal : [])])] });
      if (mitPedal) imPedal.push(...toene);
    }
    offen.push(...jetzt);
  }
  schritte = [...zeiten.values()];
  schritte.forEach((s, i) => {
    s.ende = schritte[i + 1]?.beginn ?? liedEnde();
    if (i) s.klingend = [...new Set([...s.klingend, ...schritte[i - 1].toene])];
    s.eigenes = s.klingend;
  });
}

// Erster und letzter Schritt, der zu üben ist
function grenzen() {
  if (!wiederholung) return { erster: 0, letzter: schritte.length - 1 };
  const drin = schritte.map((s, i) => i).filter((i) => schritte[i].beginn >= wiederholung.von && schritte[i].beginn < wiederholung.bis);
  // Lange Töne der anderen Hand: Beginnt im Bereich nichts, zählt der Ton, der gerade klingt
  if (!drin.length) drin.push(schritte.findIndex((s) => s.ende > wiederholung.von));
  return { erster: drin[0], letzter: drin[drin.length - 1] };
}

// Alles auf Anfang für die nächste Runde. Die Schritte werden dabei neue Objekte, damit das
// Mithören auch dann neu beginnt, wenn sich nur ein einziger Schritt wiederholt.
function rundeStarten() {
  const { erster, letzter } = grenzen();
  const klangAmEnde = runde ? [...schritte[letzter].toene, ...schritte[letzter].klingend] : [];
  schritte = schritte.map((s, i) => ({
    ...s,
    art: null,
    fehler: false,
    klingend: i === erster ? [...new Set([...s.eigenes, ...klangAmEnde])] : s.eigenes,
  }));
  schritte.forEach((s, i) => { s.naechster = i === letzter ? null : schritte[i + 1] || null; });
  schrittNr = erster;
}

// ---------- Mit Finger oder Maus durch die Noten fahren ----------
// Beim Loslassen rastet die nächste Note ein, und von dort geht es weiter.
let ansicht = 0; // diese Stelle des Notenbands steht gerade bei jetztX
let zug = null;  // laufende Bewegung: { art: "blatt", "von" oder "bis", x, ... }

// Solange ein Bereich ausgesucht wird, bleibt das Blatt dort stehen, wo man es loslässt, und die
// grüne Markierung ist weg. Mit dem ersten richtigen Ton oder mit „Anhören“ geht es am Anfang des
// Bereichs los.
let bereichWahl = false;
function wahlSetzen(an) {
  bereichWahl = an;
  $("system").classList.toggle("waehlt", an);
}

const naechsterSchritt = (x) => schritte.reduce((bester, s, i) => (Math.abs(s.x - x) < Math.abs(schritte[bester].x - x) ? i : bester), 0);
const einheitJePixel = () => 1 / $("system").getScreenCTM().a;
// Auf niedrigen Bildschirmen steht das Bild mittig, links bleibt dann etwas Rand
const blattRand = () => ($("system").getScreenCTM().e - $("system").getBoundingClientRect().left) * einheitJePixel();

function blattSchieben(x) {
  laufbandSetzen(Math.max(schritte[0].x, Math.min(schritte[schritte.length - 1].x, x)));
  taktZeigen(naechsterSchritt(ansicht));
}

function zugAbbrechen() {
  cancelAnimationFrame(zug?.bild);
  clearTimeout(zug?.rad);
  zug = null;
  $("system").classList.remove("zieht");
}

function zugBeginnen(art) {
  zugAbbrechen();
  zug = { art };
  if (art !== "blatt") wahlSetzen(true);
  $("system").classList.add("zieht");
  ausschnittZeigen();
}

function zugBeenden() {
  const { art } = zug;
  zugAbbrechen();
  if (art !== "blatt") return bereichSetzen(wiederholung, true);
  const nr = naechsterSchritt(ansicht);
  const { erster, letzter } = grenzen();
  // Wer aus dem Bereich hinausfährt, sucht wohl einen anderen aus
  if (!bereichWahl && !korrektur && !stelleLaeuft() && (nr < erster || nr > letzter)) return bereichSetzen(wiederholung, true);
  if (!bereichWahl) springen(nr);
}

// Weiter an einer anderen Stelle. Was davor gespielt wurde, bleibt bewertet
function springen(nr) {
  const { erster, letzter } = grenzen();
  const neu = Math.max(erster, Math.min(letzter, nr));
  if (neu !== schrittNr) {
    schrittNr = neu;
    schritte.slice(neu).forEach((s) => { s.art = null; s.fehler = false; });
    schrittSeit = 0;
    notenFaerben();
    melden("");
  }
  taktZeigen();
  laufbandSetzen();
}

function blattAnfassen(e) {
  if (!liedOffen() || !e.isPrimary || e.button) return;
  anhoerenStoppen("hier");
  $("system").setPointerCapture(e.pointerId);
  zugBeginnen(e.target.closest(".griff")?.dataset.ende || "blatt");
  Object.assign(zug, { finger: e.pointerId, x: e.clientX, start: e.clientX, ansicht, spur: [{ x: e.clientX, zeit: e.timeStamp }] });
  if (zug.art !== "blatt") griffZiehen();
}

function blattZiehen(e) {
  if (zug?.finger !== e.pointerId) return;
  zug.x = e.clientX;
  if (zug.art !== "blatt") return; // das macht griffZiehen()
  if (Math.abs(e.clientX - zug.start) > 6) zug.bewegt = true;
  if (korrektur && !zug.bewegt) return; // ein Antippen soll nichts verschieben
  zug.spur = [...zug.spur.filter((p) => e.timeStamp - p.zeit < 90), { x: e.clientX, zeit: e.timeStamp }];
  blattSchieben(zug.ansicht - (e.clientX - zug.start) * einheitJePixel());
}

function blattLoslassen(e) {
  if (zug?.finger !== e.pointerId) return;
  zug.finger = null;
  cancelAnimationFrame(zug.bild);
  if (zug.art !== "blatt") {
    if (Math.abs(e.clientX - zug.start) > 3) griffFolgen(e.clientX); // auch bei ganz schnellem Ziehen
    return zugBeenden();
  }
  if (korrektur && e.type === "pointerup" && !zug.bewegt) {
    zugBeenden();
    return korrekturAntippen(e.clientX, e.clientY);
  }
  const [erste] = zug.spur.filter((p) => e.timeStamp - p.zeit < 90);
  const tempo = erste && e.timeStamp > erste.zeit ? ((erste.x - e.clientX) / (e.timeStamp - erste.zeit)) * einheitJePixel() : 0;
  ausrollen(tempo, performance.now());
}

// Mit Schwung losgelassen rollt das Notenblatt noch etwas weiter
function ausrollen(tempo, davor) {
  if (Math.abs(tempo) < 0.04) return zugBeenden();
  zug.bild = requestAnimationFrame((jetzt) => {
    const rest = 0.9975 ** Math.max(1, jetzt - davor); // so viel Schwung ist noch übrig
    blattSchieben(ansicht + (tempo * (rest - 1)) / Math.log(0.9975));
    ausrollen(tempo * rest, jetzt);
  });
}

// Ein Griff folgt dem Finger. Am Rand schiebt sich das Blatt weiter, für längere Bereiche
function griffZiehen(davor = performance.now()) {
  zug.bild = requestAnimationFrame((jetzt) => {
    const rahmen = $("system").getBoundingClientRect();
    const mass = einheitJePixel();
    const x = (zug.x - rahmen.left) * mass - blattRand();
    const breite = $("system").viewBox.baseVal.width;
    const ueberRand = Math.max(0, x - (breite - 24)) - Math.max(0, schluesselBreite + 12 - x);
    // Der linke Griff steht oft schon am Rand, deshalb erst schieben, wenn er wirklich bewegt wurde
    if (ueberRand && Math.abs(zug.x - zug.start) > 8) blattSchieben(ansicht + Math.sign(ueberRand) * Math.min(30, 6 + Math.abs(ueberRand)) * 0.012 * Math.min(100, jetzt - davor));
    griffFolgen(zug.x);
    griffZiehen(jetzt);
  });
}

function griffFolgen(pixel) {
  const x = (pixel - $("system").getBoundingClientRect().left) * einheitJePixel() - blattRand();
  griffSetzen(zug.art, naechsterSchritt(x - jetztX + ansicht + (zug.art === "von" ? 13 : -13)));
}

function griffSetzen(ende, nr) {
  const { erster, letzter } = grenzen();
  const von = ende === "von" ? Math.min(nr, letzter) : erster;
  const bis = ende === "bis" ? Math.max(nr, erster) : letzter;
  if (von === erster && bis === letzter) return;
  wiederholung = { von: schritte[von].beginn, bis: schritte[bis].ende };
  notenFaerben();
  auswahlZeichnen();
  bereichMelden();
}

// Mausrad oder Touchpad
function blattRollen(e) {
  if (!stueck || zug?.finger) return;
  e.preventDefault();
  anhoerenStoppen("hier");
  if (!zug?.rad) zugBeginnen("blatt");
  clearTimeout(zug.rad);
  blattSchieben(ansicht + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 20 : 1) * einheitJePixel());
  zug.rad = setTimeout(zugBeenden, 220);
}

// ---------- Kurze Hinweise ----------
// Im Lied gibt es keine feste Textzeile. Nur was man sonst nicht sehen kann, steht kurz über den Noten.
let hinweisUhr = 0;
function hinweis(text, art = "", sekunden = 3) {
  clearTimeout(hinweisUhr);
  melden(text, art);
  $("meldung").classList.add("kurz");
  hinweisUhr = setTimeout(() => $("meldung").classList.remove("kurz"), sekunden * 1000);
}

// ---------- Einen Bereich einzeln üben ----------
function bereichMelden() {
  const { erster, letzter } = grenzen();
  const [a, b] = [schritte[erster].takt + 1, schritte[letzter].takt + 1];
  hinweis(`${a === b ? `Takt ${a}` : `Takt ${a} bis ${b}`} wird wiederholt`, "", 2);
}

// bleiben: Das Blatt bleibt, wo es ist, statt an den Anfang des Bereichs zu fahren
function bereichSetzen(neu, bleiben = false) {
  if (uebung && neu !== uebung.bereich) liedSmartAus();
  const stelle = bereichWahl ? naechsterSchritt(ansicht) : schrittNr;
  wiederholung = neu;
  wahlSetzen(Boolean(neu) && !stelleLaeuft());
  runde = 0;
  rundeStarten();
  if (!neu) schrittNr = stelle;
  ausschnittZeigen();
  notenFaerben();
  auswahlZeichnen();
  taktZeigen(bleiben ? naechsterSchritt(ansicht) : schrittNr);
  laufbandSetzen(bleiben ? ansicht : undefined);
  if (neu) bereichMelden();
  else melden("");
}

// An: zuerst der Takt, der gerade dran ist
function bereichUmschalten() {
  anhoerenStoppen("hier");
  if (zug) zugBeenden();
  if (stelleLaeuft()) { // statt der Stelle von Smart ein eigener Bereich
    liedSmartAus();
    wiederholung = null;
  }
  if (wiederholung) return bereichSetzen(null);
  const { beginn, dauer } = stueck.takte[schritte[schrittNr].takt];
  bereichSetzen({ von: beginn, bis: runden(beginn + dauer) });
}

// ---------- Ablauf ----------
function stueckStarten() {
  anhoerenStoppen("neu");
  if (stueck?.lied?.key !== modus.slice(7)) {
    const lied = liedGruppen().find((g) => g.key === modus.slice(7));
    // Alle Versionen laden: Das Notenblatt richtet sich nach allen, damit beim Wechseln nichts springt
    const fassungen = Object.fromEntries(lied.versionen.map((v) => [v.id, v.lied.rechts ? liedLesen(v.lied) : liedEntpacken(v.lied)]));
    const zuletzt = laden("versionen", {})[lied.key];
    stueck = { lied, fassungen };
    versionNehmen(fassungen[zuletzt] ? zuletzt : lied.versionen[0].id);
    schalterZeigen(false);
  }
  zugAbbrechen();
  taktgeberStoppen();
  stueckKlaenge = stueck.vorlage.klaenge;
  if (uebung && wiederholung === uebung.bereich) wiederholung = null; // Smart sucht gleich selbst
  if (wiederholung && wiederholung.bis > liedEnde() + FAST) wiederholung = null; // die Version ist kürzer
  if (!wiederholung) wahlSetzen(false);
  // Hat nur eine Hand etwas zu spielen, gibt es nichts auszuwählen
  const haende = ["links", "rechts"].filter((hand) => stueckKlaenge.some((k) => k.hand === hand));
  if (haende.length === 1) [stueckHand] = haende;
  $("stueckhand").parentElement.hidden = haende.length === 1;
  versionenZeigen();
  $("korrigieren").hidden = !korrigierbar();
  schritteBauen();
  runde = 0;
  rundeStarten();
  ergebnisWeg();
  kroneZeigen();
  [hakenTakt, schrittSeit, rundeHakt] = [null, 0, false];
  ausschnittZeigen();
  notenblattZeichnen();
  taktZeigen();
  melden("");
  smartZeigen();
  if (smart[modus]) stelleStarten(0);
  return true;
}

// vorlage ist die gewählte Version selbst, Korrekturen ändern sie
function versionNehmen(id) {
  const { lied, fassungen, masse } = stueck;
  stueck = { ...fassungen[id], vorlage: fassungen[id], lied, fassungen, masse };
}

const PFEIL = `<svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>`;

function versionenZeigen() {
  const { versionen } = stueck.lied;
  const mehrere = versionen.length > 1;
  $("stueckversion").innerHTML = versionen.map(({ id, name, lied }) => `<div>
      <button type="button" data-version="${id}" aria-pressed="${id === stueck.id}"><span>${sicher(name)}</span></button>
      ${mehrere && !lied.rechts ? `<button type="button" class="version-weg" data-version-weg="${id}" aria-label="${sicher(name)} löschen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500"/></svg></button>` : ""}
    </div>`).join("") + `<button type="button" id="version-dazu">Version hinzufügen</button>`;
  klappeBeschriften("stueckversion", mehrere ? sicher(versionen.find((v) => v.id === stueck.id).name) : "Version");
  klappeZeigen("stueckhand", "hand", stueckHand);
}

// Gilt, bis das Lied verlassen wird
function notennamenSetzen(an) {
  const neu = an !== notennamenAn;
  notennamenAn = an;
  $("notennamen").setAttribute("aria-pressed", an);
  if (!neu) return;
  if (!stueck) return;
  if (zug) zugBeenden();
  stueck.masse = null; // die Namen brauchen Platz über den Zeilen
  notenblattZeichnen();
}

// Jede Auswahl ist ein Knopf, der seine Liste aufklappt und zeigt, was gerade gewählt ist
function klappeBeschriften(id, text) {
  $(id).previousElementSibling.innerHTML = `<span>${text}</span>${PFEIL}`;
}
function klappeZeigen(id, merkmal, wert) {
  segmentZeigen(id, merkmal, wert);
  klappeBeschriften(id, $(id).querySelector(`[data-${merkmal}="${wert}"]`).textContent);
}
// Öffnet eine Liste und schließt die anderen. null schließt alle
function klappen(id) {
  for (const liste of document.querySelectorAll(".klappliste")) {
    liste.hidden = liste.id !== id;
    liste.previousElementSibling.setAttribute("aria-expanded", !liste.hidden);
  }
}

// Alles, was man nur ab und zu braucht, liegt hinter dem Zahnrad. Wer spielt, sieht davon nichts
function schalterZeigen(an) {
  klappen(null);
  $("stueckschalter").hidden = !an;
  $("zahnrad").setAttribute("aria-expanded", an);
}

// Die zuletzt gewählte Version öffnet sich beim nächsten Mal zuerst
const versionMerken = (id) => speichern("versionen", { ...laden("versionen", {}), [stueck.lied.key]: id });

function versionSetzen(id) {
  if (id === stueck.id) return;
  anhoerenStoppen("neu"); // gehört noch zur bisherigen Version
  versionNehmen(id);
  versionMerken(id);
  if ($("stueckhand").parentElement.hidden) stueckHand = "beide"; // bisher gab es nur eine Hand, das war keine Wahl
  stueckStarten();
}

// Nach dem Hinzufügen oder Löschen einer Version
function versionenNeuLaden() {
  stueck = null;
  if ($("stueckhand").parentElement.hidden) stueckHand = "beide";
  stueckStarten();
}

async function versionHinzufuegen(datei) {
  const ziel = stueck?.lied;
  if (!datei || !ziel) return;
  anhoerenStoppen("hier");
  try {
    const gepackt = liedPacken(await liedAusDatei(datei));
    if (stueck?.lied !== ziel) return; // inzwischen verlassen
    const [, stamm, endung = ""] = datei.name.match(/^(.*?)(\.[^.]*)?$/s);
    // "Mockingbird - Leicht" -> "Leicht"
    const kurz = stamm.toLowerCase().startsWith(ziel.titel.toLowerCase()) ? stamm.slice(ziel.titel.length).replace(/^[\s_()-]+|[\s_()-]+$/g, "") : stamm;
    const name = await textFragen({ frage: "Wie soll die Version heißen?", wert: kurz.slice(0, 40), hinweis: "Zum Beispiel: Leicht" });
    if (!name || stueck?.lied !== ziel) return;
    // Steht das Original nur im Browser, bleibt die Version bei ihm
    const ablage = eigeneLieder.some((l) => l.id === ziel.key) ? null : await inOrdnerLegen(name + endung, datei, ziel.ordner);
    const id = ablage?.id || `eigen-${Date.now().toString(36)}-${eigeneLieder.length}`;
    if (ablage) await ordnerLesen(true);
    else eigeneSpeichern([...eigeneLieder, { ...gepackt, id, gruppe: ziel.key, gruppenname: ziel.ordner, version: name }]);
    if (stueck?.lied !== ziel) return;
    versionMerken(id);
    versionenNeuLaden();
    hinweis(`„${name}“ ist dabei.`, "richtig");
  } catch (e) {
    if (!(e instanceof LiedFehler)) console.error(e);
    hinweis(e instanceof LiedFehler ? e.message : "Die Datei kann ich nicht lesen.", "falsch", 6);
  }
}

async function versionLoeschen(id) {
  const ziel = stueck.lied;
  const { name, lied } = ziel.versionen.find((v) => v.id === id);
  if (!confirm(`Die Version „${name}“ wirklich löschen?${lied.ausOrdner && !liederAmGeraet ? " Die Datei kommt in den Papierkorb." : ""}`)) return;
  anhoerenStoppen("hier");
  const weg = await liedEntfernen(lied);
  await ordnerLesen(true);
  if (stueck?.lied !== ziel) return;
  versionenNeuLaden();
  if (!weg) hinweis("Das Löschen hat nicht geklappt. Versuch es noch einmal.", "falsch");
}

function taktZeigen(nr = schrittNr) {
  const lang = (text) => `<span class="takt-lang">${text}</span>`;
  $("stand-text").innerHTML = `${lang("Takt ")}${schritte[nr].takt + 1}${lang(" von ")}<span class="takt-kurz">/</span>${stueck.takte.length}`;
}

function schrittWeiter(art) {
  wahlSetzen(false);
  durchgangPruefen();
  schritte[schrittNr].art = art;
  taktPruefen();
  blatt.schritte[schrittNr].classList.add(art);
  ausschnittZeigen();
  const { erster, letzter } = grenzen();
  if (schrittNr < letzter) {
    schrittNr++;
    taktZeigen();
    laufbandSetzen();
    return;
  }
  const gespielt = schritte.slice(erster, letzter + 1);
  const sauber = !rundeHakt && gespielt.every((s) => s.art === "gespielt");
  const ueben = stelleLaeuft();
  if (!ueben) ergebnisMelden(gespielt.filter((s) => s.art));
  runde++;
  rundeHakt = false;
  rundeStarten();
  notenFaerben();
  taktZeigen();
  laufbandSetzen();
  if (ueben) stelleWeiter(sauber);
  else if (smart[modus] && !wiederholung && stelleSuchen(0)) stelleStarten(0);
}

function ergebnisMelden(gespielt) {
  const richtig = gespielt.filter((s) => s.art === "gespielt" && !s.fehler).length;
  // Bei schnellem Spiel überhört, siehe Mitspielpruefung. Die Noten selbst sind schon aus dem Bild
  const takte = [...new Set(gespielt.filter((s) => s.art === "unsicher").map((s) => s.takt + 1))];
  const liste = takte.length > 8 ? `${takte.slice(0, 8).join(", ")} und weitere` : takte.join(", ");
  const dazu = takte.length ? ` Nicht sicher gehört: Takt ${liste}.` : "";
  if (durchgangWerten(dazu)) return;
  if (!wiederholung) return hinweis(`${richtig} von ${gespielt.length} Stellen gleich richtig. Für den Highscore spiel das Lied ganz durch.${dazu}`, "richtig", 8);
  hinweis(`Geschafft! ${richtig} von ${gespielt.length} Stellen gleich richtig.${dazu}`, "richtig", dazu ? 8 : 5);
}

const tonNamen = (toene) => toene.map((t) =>
  ({ "-1": MIT_B, 0: STAMMTOENE, 1: MIT_KREUZ })[versetzung(t)]?.[stammVon(t.stufe)] || OKTAVE[t.midi % 12].name).join(", ");

// Für das Mikrofon: was gerade dran ist, oder null
function gesuchterSchritt() {
  if (!stueck || zug || anhoeren || korrektur || !$("gewusst").hidden || $("fortschritt-dialog").open) return null;
  return schritte[schrittNr];
}

function schrittGehoert(ergebnis) {
  if (!gesuchterSchritt()) return;
  if (ergebnis === "richtig" || ergebnis === "nachgeholt") schalterZeigen(false); // wer spielt, hat gewählt
  if (ergebnis === "richtig") return schrittWeiter("gespielt");
  if (ergebnis === "nachgeholt") {
    for (let i = 0; i < mitspiel.ueberhoert; i++) schrittWeiter("unsicher");
    schrittWeiter("gespielt");
    schrittWeiter("gespielt");
    return;
  }
  if (ergebnis === "hand") {
    hinweis("Ich höre nur eine Hand.");
    return;
  }
  if (ergebnis === "oktave") {
    ausschnittZeigen(schritte[schrittNr].toene);
    hinweis("Andere Oktave");
    return;
  }
  if (bereichWahl) return; // noch nicht angefangen, nur ein Geräusch oder Ausprobieren
  schritte[schrittNr].fehler = true;
  patzerMerken();
  hakenMerken();
  ausschnittZeigen(schritte[schrittNr].toene);
  laufbandSetzen(); // die Markierung wird rot
}

// Titel stammen aus fremden Dateien und dürfen kein HTML einschleusen
const sicher = (text) => text.replace(/[&<>"']/g, (z) => `&#${z.charCodeAt(0)};`);

// Ein Eintrag je Lied für die Startseite
const liedFunktionen = () => liedGruppen().map((lied) => ({
  id: `stueck-${lied.key}`,
  key: lied.key,
  art: "spielen",
  bereich: "klavier",
  titel: sicher(lied.titel),
  name: lied.titel,
  von: lied.von,
  versionen: lied.versionen.map((v) => v.id),
  suchtext: [lied.titel, lied.urtitel, lied.von, ...lied.versionen.map((v) => v.lied.von)].filter(Boolean).join(" "),
  ausVideo: lied.versionen.some((v) => v.lied.ausVideo),
  eigen: !lied.original?.rechts, // selbst hinzugefügt, also auch löschbar
  text: [sicher(lied.von), lied.versionen.length > 1 && `${lied.versionen.length} Versionen`].filter(Boolean).join(" · "),
  bild: `<rect width="84" height="84" class="kachel"/>
    <path d="M8 22h68M8 32h68M8 42h68M8 52h68M8 62h68" stroke="#8d9c96"/>
    <g fill="#1a2026"><ellipse cx="22" cy="57" rx="6" ry="4.500" transform="rotate(-20 22 57)"/><ellipse cx="41" cy="52" rx="6" ry="4.500" transform="rotate(-20 41 52)"/><ellipse cx="60" cy="47" rx="6" ry="4.500" transform="rotate(-20 60 47)"/></g>
    <path d="M27.200 56V27M46.200 51V22M65.200 46V17" stroke="#1a2026" stroke-width="1.800"/>`,
  starten: stueckStarten,
  fach: liedFach,
  alle: () => liedTakte().map((takt) => ({ id: String(takt), name: `Takt ${takt + 1}` })),
  taste: () => {},
  hoerer: {
    fenster: KLANGFENSTER,
    bauen: (rate) => (mitspiel = new Mitspielpruefung(rate, gesuchterSchritt, pianos)),
    ergebnis: schrittGehoert,
  },
}));

// Nach dem Hinzufügen oder Löschen eines Lieds die Liste der Funktionen erneuern
function liederEintragen() {
  const andere = FUNKTIONEN.filter((f) => f.art !== "spielen");
  FUNKTIONEN.splice(0, FUNKTIONEN.length, ...liedFunktionen(), ...andere);
}

// Ist gerade ein Lied offen und schon geladen?
const liedOffen = () => Boolean(stueck?.lied) && modus === `stueck-${stueck.lied.key}`;
