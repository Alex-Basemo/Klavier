"use strict";

// ---------- Favoriten und Kategorien ----------
// Die Startseite zeigt die Lieder in Reihen: zuerst die Favoriten, dann alles, was noch in keiner
// Kategorie ist, dann die Kategorien des Nutzers. Ein Lied kann in mehreren stehen.
// Gespeichert wird { favoriten: [Lied], liste: [{ id, name }], lieder: { Lied: [id] }, namen: { Lied: Name } },
// Lied ist dabei der Schlüssel aus liedGruppen() in stuecke.js. namen: wie der Nutzer ein Lied
// umbenannt hat. Die Datei und der Schlüssel bleiben, sonst wären Highscore und Bild weg
const kategorien = () => ({ favoriten: [], liste: [], lieder: {}, namen: {}, ...laden("kategorien", {}) });

function kategorienAendern(aendern) {
  const k = kategorien();
  const ergebnis = aendern(k);
  speichern("kategorien", k);
  listeZeigen();
  return ergebnis;
}

// true: danach drin, false: danach draußen
function umschalten(liste, wert) {
  const i = liste.indexOf(wert);
  if (i < 0) liste.push(wert); else liste.splice(i, 1);
  return i < 0;
}

// Gibt es den Namen schon, gilt die vorhandene Kategorie
function kategorieAnlegen(k, name) {
  const gleiche = k.liste.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (gleiche) return gleiche.id;
  const id = `k${Date.now().toString(36)}`;
  k.liste.push({ id, name });
  return id;
}

// Nach dem Löschen eines Liedes
function liedVergessen(key) {
  const k = kategorien();
  if (!k.favoriten.includes(key) && !k.lieder[key] && !k.namen[key]) return;
  kategorienAendern((neu) => {
    neu.favoriten = neu.favoriten.filter((x) => x !== key);
    delete neu.lieder[key];
    delete neu.namen[key];
  });
}

// Wer das Feld leer lässt, bekommt den ursprünglichen Namen zurück
async function liedUmbenennen(key) {
  const lied = liedGruppen().find((g) => g.key === key);
  if (!lied) return;
  const name = await textFragen({ frage: "Wie soll das Lied heißen?", wert: lied.titel, hinweis: lied.urtitel, laenge: 80, pflicht: false, knopf: "Speichern" });
  if (name === null || name === lied.titel) return;
  kategorienAendern((k) => {
    if (!name || name === lied.urtitel) delete k.namen[key];
    else k.namen[key] = name;
  });
  liederEintragen();
  if (stueck?.lied?.key === key) stueck.lied.titel = name || lied.urtitel; // zuletzt geöffnet, noch im Speicher
  listeZeigen();
  bilderSuchen(); // unter dem neuen Namen gibt es vielleicht ein Cover
}

// ---------- Reihen ----------
const reihenStellen = new Map(); // Reihe -> wie weit sie nach links geschoben ist
const PUNKTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.500 12h.01M12 12h.01M18.500 12h.01"/></svg>';

const STERN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.800l2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z"/></svg>';

function liedKarte(f, k) {
  const favorit = k.favoriten.includes(f.key);
  const stand = kartenStand(f.versionen);
  return `<div class="lied" data-key="${f.key}">
    <button type="button" class="funktion" data-id="${f.id}"><span class="cover">${coverZeichnen(f)}</span><strong>${f.titel}</strong><small>${[stand && `<b>${stand}</b>`, f.text].filter(Boolean).join(" · ")}</small></button>
    <button type="button" class="stern" aria-pressed="${favorit}" aria-label="${f.titel}: Favorit">${STERN}</button>
    <button type="button" class="mehr" aria-label="${f.titel}: Kategorien und mehr">${PUNKTE}</button>
  </div>`;
}

function reihenBauen(lieder) {
  const k = kategorien();
  const gibtEs = new Set(k.liste.map((x) => x.id));
  const orte = (f) => (k.lieder[f.key] || []).filter((id) => gibtEs.has(id));
  const reihen = [
    { id: "favoriten", name: "Favoriten", lieder: lieder.filter((f) => k.favoriten.includes(f.key)), leer: "Tippe bei einem Lied auf den Stern. Dann steht es hier." },
    { id: "offen", name: "Neu", lieder: lieder.filter((f) => !orte(f).length) },
    ...k.liste.map((x) => ({ ...x, eigen: true, lieder: lieder.filter((f) => orte(f).includes(x.id)), leer: "Noch leer. Tippe bei einem Lied auf die drei Punkte, um es hier einzusortieren." })),
  ].filter((r) => r.lieder.length || r.leer);
  return reihen.map((r) => `<section class="reihe" data-reihe="${r.id}" aria-labelledby="reihe-${r.id}">
      <div class="reihenkopf"><h2 id="reihe-${r.id}">${r.id === "favoriten" ? STERN : ""}${sicher(r.name)}</h2>${r.eigen ? `<button type="button" class="reihe-mehr" aria-label="Kategorie ${sicher(r.name)} ändern">${PUNKTE}</button>` : ""}</div>
      ${r.lieder.length ? `<div class="reihenband">${r.lieder.map((f) => liedKarte(f, k)).join("")}</div>` : `<p class="leer">${r.leer}</p>`}
    </section>`).join("") + '<button type="button" id="kategorie-dazu">Neue Kategorie</button>';
}

// Nach dem Neuzeichnen steht jede Reihe wieder da, wo sie war
function reihenZurueckschieben() {
  for (const band of document.querySelectorAll(".reihenband")) band.scrollLeft = reihenStellen.get(band.parentElement.dataset.reihe) || 0;
}

// Mit der Maus lässt sich eine Reihe ziehen wie mit dem Finger. Wischen kann der Browser selbst
let reihenZug = null; // { band, x, links, zieht, tempo, zeit }
let reihenSchwung = 0; // läuft nach dem Loslassen noch aus

function reiheAnfassen(e) {
  cancelAnimationFrame(reihenSchwung);
  reihenZug = null;
  const band = e.target.closest?.(".reihenband");
  if (!band || e.pointerType !== "mouse" || e.button !== 0) return;
  if (e.clientY > band.getBoundingClientRect().top + band.clientHeight) return; // der Regler darunter
  reihenZug = { band, x: e.clientX, links: band.scrollLeft, zieht: false, tempo: 0, zeit: e.timeStamp };
}

function reiheZiehen(e) {
  const z = reihenZug;
  if (!z || e.pointerType !== "mouse") return;
  if (!(e.buttons & 1)) return reiheLoslassen(e); // außerhalb des Fensters losgelassen
  if (!z.zieht) {
    if (Math.abs(e.clientX - z.x) < 6) return; // noch ein Klick
    z.zieht = true;
    z.x = e.clientX;
    document.body.classList.add("reihe-zieht");
  }
  const vorher = z.band.scrollLeft;
  z.band.scrollLeft = z.links - (e.clientX - z.x);
  const dauer = Math.max(1, e.timeStamp - z.zeit);
  z.tempo = z.tempo * 0.6 + ((z.band.scrollLeft - vorher) / dauer) * 0.4; // Pixel je Millisekunde
  z.zeit = e.timeStamp;
}

function reiheLoslassen(e) {
  const z = reihenZug;
  reihenZug = null;
  if (!z?.zieht) return;
  document.body.classList.remove("reihe-zieht");
  // Der Klick, der jetzt noch kommt, soll kein Lied öffnen
  const schlucken = (klick) => { klick.stopPropagation(); klick.preventDefault(); };
  window.addEventListener("click", schlucken, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", schlucken, { capture: true }), 50);
  if (e.timeStamp - z.zeit > 80 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let tempo = Math.max(-2.5, Math.min(2.5, z.tempo)); // höchstens gut vier Lieder weit
  let links = z.band.scrollLeft;
  let davor = performance.now();
  const rollen = (jetzt) => {
    const dauer = Math.max(0, Math.min(50, jetzt - davor));
    davor = jetzt;
    links += tempo * dauer;
    tempo *= 0.9965 ** dauer;
    z.band.scrollLeft = links;
    if (Math.abs(tempo) > 0.03) reihenSchwung = requestAnimationFrame(rollen);
  };
  reihenSchwung = requestAnimationFrame(rollen);
}

// ---------- Vorschläge für den Interpreten ----------
// Alle, von denen es schon ein Lied gibt: [{ name, form, lieder }]. ebenVon: eben eingetragen,
// wenn mehrere Dateien auf einmal dazukommen und die Liste der Lieder noch die alte ist
const ebenVon = new Set();
function bekannteVon() {
  const alle = new Map();
  for (const name of [...liedGruppen().map((g) => g.von), ...ebenVon]) {
    const form = suchform(name || "");
    if (!form) continue;
    const eintrag = alle.get(form) || { name, form, lieder: 0 };
    eintrag.lieder++;
    alle.set(form, eintrag);
  }
  return [...alle.values()];
}

// Auch der Nachname zählt: "Be" findet Ludwig van Beethoven. Wer so anfängt, steht aber vorn
function vonVorschlagen(text) {
  const suche = suchform(text);
  if (!suche) return [];
  const rang = (x) => (x.form.startsWith(suche) ? 0 : 1);
  return bekannteVon().filter((x) => x.form !== suche && ` ${x.form}`.includes(` ${suche}`))
    .sort((a, b) => rang(a) - rang(b) || b.lieder - a.lieder || a.name.localeCompare(b.name, "de")).map((x) => x.name);
}

// Eine Zeile unter dem Feld, deren Platz immer frei bleibt. Was nicht hineinpasst, fällt weg
function vorschlaegeVerbinden(feld, zeile) {
  feld.addEventListener("input", () => {
    if (zeile.hidden) return;
    zeile.innerHTML = vonVorschlagen(feld.value).slice(0, 4).map((name) => `<button type="button" class="chip">${sicher(name)}</button>`).join("");
    const [erster, ...weitere] = zeile.children;
    for (const knopf of weitere) if (knopf.offsetTop > erster.offsetTop) knopf.remove();
  });
  zeile.addEventListener("mousedown", (e) => e.preventDefault()); // die Tastatur am Handy bleibt offen
  zeile.addEventListener("click", (e) => {
    const knopf = e.target.closest("button");
    if (!knopf) return;
    feld.value = knopf.textContent;
    zeile.innerHTML = "";
    feld.focus();
  });
}

// ---------- Fragen und Menüs ----------
// Ergebnis ist der eingegebene Text, null bei Abbrechen. pflicht: ohne Text geht es nicht weiter,
// vonWem: Beim Tippen kommen Vorschläge für den Interpreten
function textFragen({ frage, wert = "", hinweis: platzhalter, laenge = 40, pflicht = true, knopf = "Hinzufügen", vonWem = false }) {
  const dialog = $("frage-dialog");
  const feld = $("frage-feld");
  $("frage-text").textContent = frage;
  $("frage-ja").textContent = knopf;
  Object.assign(feld, { value: wert, placeholder: platzhalter, maxLength: laenge, required: pflicht });
  feld.setAttribute("aria-label", platzhalter);
  $("frage-vorschlaege").hidden = !vonWem;
  $("frage-vorschlaege").innerHTML = "";
  dialog.returnValue = "";
  dialog.showModal();
  feld.select();
  return new Promise((fertig) => dialog.addEventListener("close", () => {
    const text = feld.value.replace(/\s+/g, " ").trim();
    fertig(dialog.returnValue === "ja" && (text || !pflicht) ? text : null);
  }, { once: true }));
}

// punkte() liefert [{ text, an, tun, bleibt, gefahr }]. an: mit Haken oder leerem Kästchen,
// bleibt: Das Menü bleibt danach offen und wird neu gezeichnet
let menuePunkte = null;
function menueZeigen(titel, punkte) {
  menuePunkte = punkte;
  $("menue-titel").textContent = titel;
  menueZeichnen();
  $("menue-dialog").showModal();
}

function menueZeichnen() {
  $("menue-punkte").innerHTML = menuePunkte().map((p, i) => `<button type="button" data-punkt="${i}"${p.an === undefined ? "" : ` aria-pressed="${p.an}"`}${p.gefahr ? ' class="gefahr"' : ""}>${
    p.an === undefined ? "" : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.500" y="3.500" width="17" height="17" rx="4.500"/><path d="M7.500 12.300l3.200 3.200 5.800-6.500"/></svg>'}<span>${sicher(p.text)}</span></button>`).join("");
}

const neueKategorieFragen = () => textFragen({ frage: "Wie soll die Kategorie heißen?", hinweis: "Zum Beispiel: Filmmusik" });

function liedMenueZeigen(key) {
  const lied = FUNKTIONEN.find((f) => f.key === key);
  if (!lied) return;
  const einordnen = (id) => kategorienAendern((k) => umschalten(k.lieder[key] ||= [], id));
  menueZeigen(lied.name, () => {
    const k = kategorien();
    return [
      ...k.liste.map(({ id, name }) => ({ text: name, an: Boolean(k.lieder[key]?.includes(id)), bleibt: true, tun: () => einordnen(id) })),
      { text: "+ Neue Kategorie", bleibt: true, tun: async () => {
        const name = await neueKategorieFragen();
        if (name) kategorienAendern((neu) => {
          const id = kategorieAnlegen(neu, name);
          const orte = (neu.lieder[key] ||= []);
          if (!orte.includes(id)) orte.push(id);
        });
      } },
      { text: "Umbenennen", tun: () => liedUmbenennen(key) },
      { text: "Bild ändern", tun: () => bildWaehlen(key) },
      ...(lied.ausVideo ? [{ text: "Als Datei speichern", tun: () => liedHerunterladen(key) }] : []),
      ...(lied.eigen ? [{ text: "Lied löschen", gefahr: true, tun: () => liedLoeschen(key) }] : []),
    ];
  });
}

function kategorieMenueZeigen(id) {
  const name = kategorien().liste.find((x) => x.id === id)?.name;
  if (!name) return;
  menueZeigen(name, () => [
    { text: "Umbenennen", tun: async () => {
      const neu = await textFragen({ frage: "Wie soll die Kategorie heißen?", wert: name, hinweis: "Zum Beispiel: Filmmusik", knopf: "Speichern" });
      if (neu) kategorienAendern((k) => { k.liste.find((x) => x.id === id).name = neu; });
    } },
    { text: "Kategorie löschen", gefahr: true, tun: () => {
      if (!confirm(`Die Kategorie „${name}“ löschen? Die Lieder darin bleiben erhalten.`)) return;
      kategorienAendern((k) => {
        k.liste = k.liste.filter((x) => x.id !== id);
        for (const key of Object.keys(k.lieder)) k.lieder[key] = k.lieder[key].filter((x) => x !== id);
      });
    } },
  ]);
}

// Tippen in den Reihen. true: erledigt
function reihenTipp(e) {
  const key = e.target.closest("[data-key]")?.dataset.key;
  const reihe = e.target.closest("[data-reihe]")?.dataset.reihe;
  if (e.target.closest(".stern")) {
    kategorienAendern((k) => umschalten(k.favoriten, key));
    const neu = [...document.querySelectorAll(reihe ? `[data-reihe="${reihe}"] .lied` : ".lied")].find((x) => x.dataset.key === key);
    neu?.querySelector(".stern").focus({ preventScroll: true });
  } else if (e.target.closest(".mehr")) liedMenueZeigen(key);
  else if (e.target.closest(".reihe-mehr")) kategorieMenueZeigen(reihe);
  else if (e.target.closest("#kategorie-dazu")) {
    neueKategorieFragen().then((name) => {
      if (!name) return;
      const id = kategorienAendern((k) => kategorieAnlegen(k, name));
      document.querySelector(`[data-reihe="${id}"]`)?.scrollIntoView({ block: "nearest" });
    });
  } else return false;
  return true;
}

document.addEventListener("DOMContentLoaded", () => { // erst dann ist app.js geladen
  $("auswahl").addEventListener("scroll", (e) => {
    if (e.target.classList?.contains("reihenband")) reihenStellen.set(e.target.parentElement.dataset.reihe, e.target.scrollLeft);
  }, { capture: true, passive: true });
  document.addEventListener("pointerdown", reiheAnfassen);
  document.addEventListener("pointermove", reiheZiehen);
  for (const art of ["pointerup", "pointercancel"]) document.addEventListener(art, reiheLoslassen);
  $("auswahl").addEventListener("dragstart", (e) => e.preventDefault());
  $("auswahl").addEventListener("wheel", () => cancelAnimationFrame(reihenSchwung), { passive: true });
  $("frage-nein").addEventListener("click", () => $("frage-dialog").close(""));
  vorschlaegeVerbinden($("frage-feld"), $("frage-vorschlaege"));
  vorschlaegeVerbinden($("video-von"), $("video-vorschlaege"));
  $("menue-zu").addEventListener("click", () => $("menue-dialog").close());
  // Wer neben das Fenster tippt, schließt es. Nur bei einer Frage mit Eingabe nicht, damit nichts verloren geht
  for (const id of ["menue-dialog", "bild-dialog", "fortschritt-dialog"]) $(id).addEventListener("click", (e) => {
    const r = $(id).getBoundingClientRect();
    const daneben = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (e.target === $(id) && daneben) $(id).close();
  });
  $("menue-punkte").addEventListener("click", async (e) => {
    const knopf = e.target.closest("[data-punkt]");
    if (!knopf) return;
    const nr = Number(knopf.dataset.punkt);
    const punkt = menuePunkte()[nr];
    if (!punkt.bleibt) $("menue-dialog").close();
    await punkt.tun();
    if (!punkt.bleibt || !$("menue-dialog").open) return;
    menueZeichnen();
    $("menue-punkte").children[nr]?.focus();
  });
});
