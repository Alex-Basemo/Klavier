"use strict";

// ---------- Sicherung ----------
// Eine einzige Datei mit allem, was die App sich merkt, und allen Notendateien. Beim Laden wird
// nichts gelöscht: Was auf dem Gerät schon da ist, bleibt, und der Rest kommt dazu.
let sicherungText = "";     // Meldung unter den Knöpfen
let sicherungFehler = false;
let sicherungLaeuft = false;
let sicherungBereit = null; // fertige Datei, die das iPhone erst nach noch einem Antippen herausgibt

const sicherungAbschnitt = () => `<div class="pianos"><h2>Sicherung</h2>
    <p>Lernstand, Highscores, Lieder und alles andere in einer Datei. So geht nichts verloren, und du kannst auf ein anderes Gerät umziehen.</p>
    <div class="sicherung"><button type="button" class="chip" id="sicherung-speichern">Sicherung speichern</button>
      <button type="button" class="chip" id="sicherung-laden">Sicherung laden</button></div>
    <p id="sicherung-text" aria-live="polite"></p></div>`;

function sicherungMelden(text = sicherungText, fehler = false) {
  sicherungText = text;
  sicherungFehler = fehler;
  const feld = $("sicherung-text"); // nur in den Einstellungen da
  if (!feld) return;
  feld.textContent = text;
  feld.className = fehler ? "falsch" : "";
  for (const id of ["sicherung-speichern", "sicherung-laden"]) $(id).disabled = sicherungLaeuft;
}

function alsText(puffer) {
  const bytes = new Uint8Array(puffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const ausText = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));

// Alle Notendateien: [{ name, stand, inhalt }]
async function notendateien() {
  const liste = await liedordner("", { cache: "no-store" });
  if (!liste.ok || !liste.headers.get("content-type")?.includes("json")) return [];
  return Promise.all((await liste.json()).map(async ({ name, stand }) => {
    const datei = await liedordner(encodeURIComponent(name), { cache: "no-store" });
    if (!datei.ok) throw new Error(`${name} fehlt`);
    return { name, stand, inhalt: alsText(await datei.arrayBuffer()) };
  }));
}

async function sicherungBauen() {
  await ordnerLesen(); // der neueste Stand, auch aus anderen Browsern
  const stand = Object.fromEntries(IM_ORDNER.map((name) => [name, laden(name, null)]).filter(([, wert]) => wert !== null));
  const inhalt = { art: "klavier-sicherung", fassung: 1, erstellt: new Date().toISOString(), stand, dateien: await notendateien() };
  const jetzt = new Date();
  const tag = [jetzt.getFullYear(), jetzt.getMonth() + 1, jetzt.getDate()].map((x) => String(x).padStart(2, "0")).join("-");
  return new File([JSON.stringify(inhalt)], `Klavier-Sicherung ${tag}.json`, { type: "application/json" });
}

// Am iPhone über "Teilen", dort lässt sich die Datei etwa in iCloud ablegen. Sonst ein Download
async function sicherungAbgeben(datei) {
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [datei] })) {
    try {
      await navigator.share({ files: [datei] });
    } catch (e) {
      if (e.name === "AbortError") return sicherungMelden("Nicht gespeichert.");
      if (e.name !== "NotAllowedError") throw e;
      sicherungBereit = datei; // das Packen hat zu lange gedauert
      return sicherungMelden("Die Sicherung ist fertig. Tippe noch einmal auf „Sicherung speichern“.");
    }
  } else {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(datei);
    link.download = datei.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  sicherungMelden(`„${datei.name}“ ist gespeichert.`);
}

async function sicherungSpeichern() {
  const bereit = sicherungBereit;
  sicherungBereit = null;
  if (bereit) return sicherungAbgeben(bereit);
  sicherungMelden("Einen Moment …");
  await sicherungAbgeben(await sicherungBauen());
}

async function sicherungLesen(datei) {
  let s;
  try { s = JSON.parse(await datei.text()); } catch { /* keine Sicherung */ }
  if (s?.art !== "klavier-sicherung" || typeof s.stand !== "object" || !s.stand || !Array.isArray(s.dateien)) {
    throw new LiedFehler("Das ist keine Sicherung dieser App.");
  }
  if (s.fassung !== 1) throw new LiedFehler("Diese Sicherung stammt aus einer neueren Fassung der App.");
  const liste = (name) => ["pianos", "lieder"].includes(name);
  for (const name of Object.keys(s.stand)) {
    const wert = s.stand[name];
    if (!IM_ORDNER.includes(name) || !wert || typeof wert !== "object" || Array.isArray(wert) !== liste(name)) delete s.stand[name];
  }
  s.dateien = s.dateien.filter((d) => /^[^./\\][^/\\]*(\/[^./\\][^/\\]*)?\.(musicxml|mxl|xml)$/i.test(d?.name) && typeof d.inhalt === "string");
  return s;
}

async function sicherungLaden(datei) {
  sicherungMelden("Einen Moment …");
  const s = await sicherungLesen(datei);
  await ordnerLesen();

  // Zuerst die Noten. Was es mit genau diesem Inhalt schon gibt, kommt nicht doppelt dazu
  const da = await notendateien();
  const neu = new Set();
  const nicht = [];
  const umbenannt = [];
  const staende = new Map(); // Kennung des Lieds -> [Stand in der Sicherung, Stand auf diesem Gerät]
  for (const d of s.dateien) {
    const gleiche = da.filter((x) => x.inhalt === d.inhalt);
    const gleich = gleiche.find((x) => x.name === d.name) || gleiche[0];
    const alt = `ordner-${encodeURIComponent(d.name)}`;
    let ablage = gleich && { id: `ordner-${encodeURIComponent(gleich.name)}`, stand: gleich.stand };
    if (!gleich) {
      const [name, ordner = ""] = d.name.split("/").reverse();
      try { ablage = await inOrdnerLegen(name, new Blob([ausText(d.inhalt)]), ordner); } catch { ablage = null; }
      if (!ablage) { nicht.push(d.name); continue; }
      neu.add(d.name.split("/")[0].replace(/\.[^.]*$/, ""));
    }
    if (ablage.id !== alt) umbenannt.push([alt, ablage.id]);
    staende.set(ablage.id, [d.stand, ablage.stand]);
  }

  // Lernstand und Highscores hängen an der Kennung des Lieds
  const stand = JSON.parse(umbenannt.reduce((text, [alt, id]) => text.replaceAll(alt, id), JSON.stringify(s.stand)));
  // Eine Korrektur gilt nur für genau die Datei, zu der sie gehört
  for (const [id, k] of Object.entries(stand["ordner-korrekturen"] || {})) {
    const [damals, jetzt] = staende.get(id) || [];
    if (k?.stand === damals && jetzt) k.stand = jetzt;
    else delete stand["ordner-korrekturen"][id];
  }

  for (const [name, wert] of Object.entries(stand)) {
    const hier = laden(name, null);
    const text = JSON.stringify(hier === null ? wert : staendeVereinen(name, wert, hier));
    if (text === roh(name)) continue;
    try {
      localStorage.setItem("klavier." + name, text);
    } catch {
      throw new LiedFehler("Der Speicher ist voll. Es ist nicht alles angekommen.");
    }
    imOrdnerAblegen(name);
  }
  standUebernehmen();
  ordnerVeraltet = true; // auch Lieder neu zeigen, an denen sich nur eine Korrektur geändert hat
  await ordnerLesen();
  const lieder = neu.size ? `${neu.size === 1 ? "Ein Lied ist" : `${neu.size} Lieder sind`} neu dazugekommen.` : "Neue Lieder waren nicht dabei.";
  if (nicht.length) return sicherungMelden(`Die Sicherung ist geladen, aber nicht ganz. Es fehlt: ${nicht.join(", ")}.`, true);
  sicherungMelden(`Die Sicherung ist geladen. ${lieder}`);
}

// Nur eins zur gleichen Zeit, und jeder Fehler wird gezeigt
async function sicherungAusfuehren(tun) {
  if (sicherungLaeuft) return;
  sicherungLaeuft = true;
  let fehler = null;
  try {
    await tun();
  } catch (e) {
    if (!(e instanceof LiedFehler)) console.error(e);
    fehler = e instanceof LiedFehler ? e.message : "Das hat nicht geklappt. Versuch es noch einmal.";
  }
  sicherungLaeuft = false;
  sicherungMelden(fehler ?? sicherungText, fehler !== null || sicherungFehler);
}

document.addEventListener("DOMContentLoaded", () => {
  $("pianos").addEventListener("click", (e) => {
    if (e.target.id === "sicherung-speichern") sicherungAusfuehren(sicherungSpeichern);
    if (e.target.id === "sicherung-laden") $("sicherung-datei").click();
  });
  $("sicherung-datei").addEventListener("change", (e) => {
    const [datei] = e.target.files;
    e.target.value = "";
    if (datei) sicherungAusfuehren(() => sicherungLaden(datei));
  });
  $("profil").addEventListener("click", () => { if (!sicherungLaeuft) sicherungMelden(""); });
});
