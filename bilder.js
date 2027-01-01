"use strict";

// ---------- Cover für die Lieder ----------
// Kommt aus der freien Musiksuche von Apple. Dorthin gehen nur Titel und Interpret. Gemerkt wird
// { Lied: { url, fuer, selbst } }, Lied ist der Schlüssel aus liedGruppen() in stuecke.js.
// url "": kein Cover, dann bleiben die Noten. fuer: wonach gesucht wurde. selbst: vom Nutzer gewählt
const liedbilder = () => laden("bilder", {});
const BILDPAUSE = 3200; // Apple erlaubt etwa 20 Anfragen in der Minute

async function coverSuchen(text) {
  const antwort = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: text, entity: "song", country: "DE", limit: 30 })}`, { referrerPolicy: "no-referrer" });
  if (!antwort.ok) throw new Error(`Bildersuche: ${antwort.status}`);
  return (await antwort.json()).results
    .filter((t) => /^https:\/\/[\w.-]+\.mzstatic\.com\//.test(t.artworkUrl100))
    .map((t) => ({ titel: t.trackName || "", von: t.artistName || "", album: t.collectionName || "", datum: t.releaseDate || "9", url: t.artworkUrl100.replace(/\/100x100([a-z]*\.\w+)$/, "/300x300$1") }));
}

// Sicher ist ein Treffer nur, wenn Titel und Interpret beide stimmen. Zusätze in Klammern zählen nicht
function sichererTreffer(treffer, { titel, von }) {
  const ohneZusatz = (text) => suchform(text.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s[-–]\s.*$/, "")) || suchform(text);
  const namen = (text) => [text, ...text.split(/[,;&/]|\s(?:feat\.?|ft\.?|und|and|x)\s/i)].map((n) => suchform(n).replace(/^the /, "")).filter(Boolean);
  const gesucht = new Set(namen(von));
  const passend = treffer.filter((t) => ohneZusatz(t.titel) === ohneZusatz(titel) && namen(t.von).some((n) => gesucht.has(n)));
  const genau = passend.filter((t) => suchform(t.titel) === suchform(titel));
  // Gesucht ist das Originalalbum: keine Sammlung, und je älter, desto eher
  const rang = (t) => (/\b(hits|best|greatest|collection|anthology|essentials?|compilation|sampler|playlist|ultimate)\b/i.test(t.album) ? "1" : "0") + t.datum.slice(0, 10);
  return (genau.length ? genau : passend).sort((a, b) => rang(a).localeCompare(rang(b)))[0];
}

function bildMerken(key, eintrag) {
  const { [key]: alt, ...rest } = liedbilder();
  if (!alt && !eintrag) return;
  speichern("bilder", eintrag ? { ...rest, [key]: eintrag } : rest);
  for (const karte of document.querySelectorAll(".lied")) {
    if (karte.dataset.key === key) karte.querySelector(".cover").innerHTML = coverZeichnen(FUNKTIONEN.find((f) => f.key === key));
  }
}

// Die Noten liegen darunter. Lässt sich das Cover nicht laden, sind sie zu sehen
function coverZeichnen({ key, bild }, url = liedbilder()[key]?.url) {
  return `<svg viewBox="0 0 84 84" aria-hidden="true">${bild}</svg>${url ? `<img src="${sicher(url)}" alt="" decoding="sync" referrerpolicy="no-referrer" draggable="false" onerror="this.remove()">` : ""}`;
}

// Sucht für alle Lieder, bei denen noch nicht gesucht wurde, eines nach dem anderen
let bildersuche = false; // läuft gerade, oder es gab eben einen Fehler
async function bilderSuchen() {
  if (bildersuche) return;
  bildersuche = true;
  const warten = (ms) => new Promise((weiter) => setTimeout(weiter, ms));
  try {
    for (;;) {
      const bekannt = liedbilder();
      const lied = FUNKTIONEN.find((f) => f.key && f.von && !bekannt[f.key]?.selbst && bekannt[f.key]?.fuer !== `${f.name} ${f.von}`);
      if (!lied) break;
      const fuer = `${lied.name} ${lied.von}`;
      const treffer = sichererTreffer(await coverSuchen(fuer), { titel: lied.name, von: lied.von });
      // Inzwischen gelöscht oder selbst ausgesucht?
      // Ohne Treffer bleibt das bisherige Bild, zum Beispiel nach dem Umbenennen
      if (FUNKTIONEN.some((f) => f.key === lied.key) && !liedbilder()[lied.key]?.selbst) bildMerken(lied.key, { url: treffer?.url || liedbilder()[lied.key]?.url || "", fuer });
      if (liedbilder()[lied.key]?.fuer !== fuer && !liedbilder()[lied.key]?.selbst) break; // der Speicher geht nicht
      await warten(BILDPAUSE);
    }
  } catch { await warten(60000); } // kein Internet oder zu viele Anfragen: später noch einmal
  bildersuche = false;
}

// ---------- Bild ändern ----------
let bildwahl = null; // { lied, suche: Nummer der letzten Suche }
function bildWaehlen(key) {
  const lied = FUNKTIONEN.find((f) => f.key === key);
  if (!lied) return;
  bildwahl = { lied, suche: 0 };
  $("bild-titel").textContent = `Bild für „${lied.name}“`;
  $("bild-suche").value = `${lied.name} ${lied.von}`.trim();
  $("bild-dialog").showModal();
  $("bild-zu").focus(); // sonst klappt am Handy gleich die Tastatur auf
  bilderAnbieten();
}

async function bilderAnbieten() {
  const wahl = bildwahl;
  const nr = ++wahl.suche;
  const jetzt = liedbilder()[wahl.lied.key]?.url || "";
  const kachel = (url, text) => `<button type="button" data-cover="${sicher(url)}" aria-pressed="${url === jetzt}" aria-label="${sicher(text)}" title="${sicher(text)}">${coverZeichnen(wahl.lied, url)}</button>`;
  const zeigen = (cover, meldung) => {
    $("bild-liste").innerHTML = kachel("", "Noten, ohne Cover") + cover.map((c) => kachel(c.url, c.text)).join("");
    $("bild-meldung").textContent = meldung;
  };
  const eigenes = jetzt ? [{ url: jetzt, text: "Jetziges Bild" }] : [];
  const text = $("bild-suche").value.trim();
  if (!text) return zeigen(eigenes, "");
  zeigen(eigenes, "Ich suche …");
  try {
    const treffer = await coverSuchen(text);
    if (bildwahl !== wahl || wahl.suche !== nr) return;
    const cover = new Map(eigenes.map((c) => [c.url, c]));
    for (const t of treffer) if (!cover.has(t.url)) cover.set(t.url, { url: t.url, text: `${t.album} von ${t.von}` });
    zeigen([...cover.values()].slice(0, 17), treffer.length ? "" : "Nichts gefunden. Ändere die Suche.");
  } catch {
    if (bildwahl === wahl && wahl.suche === nr) zeigen(eigenes, "Die Suche klappt gerade nicht. Hast du Internet?");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("bild-form").addEventListener("submit", (e) => {
    e.preventDefault();
    $("bild-suche").blur();
    bilderAnbieten();
  });
  $("bild-liste").addEventListener("click", (e) => {
    const knopf = e.target.closest("[data-cover]");
    if (!knopf) return;
    bildMerken(bildwahl.lied.key, { url: knopf.dataset.cover, selbst: true });
    $("bild-dialog").close();
  });
  $("bild-zu").addEventListener("click", () => $("bild-dialog").close());
  $("bild-dialog").addEventListener("close", () => { bildwahl = null; $("bild-liste").innerHTML = ""; });
});
