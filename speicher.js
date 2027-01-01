"use strict";

// ---------- Speicherstand im App-Ordner ----------
// Am PC legt .claude/vorschau-server.ps1 diese Dinge im Ordner "Speicherstand" ab, damit sie in
// jedem Browser gleich sind. Der Browser behält eine Kopie. Ohne diesen Server, etwa am iPhone,
// gilt nur die Kopie im Browser. Auf ein anderes Gerät kommt alles mit sicherung.js.
const IM_ORDNER = ["lernstand", "pianos", "lieder", "ordner-korrekturen", "versionen", "kategorien", "bilder", "design", "fortschritt"];
const roh = (name) => { try { return localStorage.getItem("klavier." + name); } catch { return null; } };
const abgleich = () => ({ gesehen: {}, offen: {}, ...laden("abgleich", {}) });
// gesehen: Stand der Datei, den dieser Browser kennt. offen: hier geändert, noch nicht im Ordner

function abgleichMerken(name, gesehen, offen) {
  const a = abgleich();
  if (gesehen !== undefined) a.gesehen[name] = gesehen;
  a.offen[name] = offen;
  speichern("abgleich", a);
}

// Nacheinander, damit sich Lesen und Schreiben nicht überholen
let ordnerReihe = Promise.resolve();
const einreihen = (tun) => (ordnerReihe = ordnerReihe.then(tun).catch(() => { /* kein Server mit Ordner */ }));

// Nach jeder Änderung im Browser aufrufen
function imOrdnerAblegen(name) {
  if (liederAmGeraet || !IM_ORDNER.includes(name)) return; // am iPhone verlässt nichts das Gerät
  abgleichMerken(name, undefined, true);
  einreihen(async () => { if (!(await standSenden(name))) await standHolen(); });
}

// false: Ein anderer Browser war schneller, erst zusammenführen
async function standSenden(name) {
  const text = roh(name);
  if (text === null || !abgleich().offen[name]) return true;
  const antwort = await fetch(`Speicherstand/${name}.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Klavier-Stand": abgleich().gesehen[name] || "neu" },
    body: text,
    keepalive: text.length < 30000, // kommt auch an, wenn der Browser gerade geschlossen wird
  });
  if (antwort.status === 409) return false;
  if (!antwort.ok) return true; // bleibt offen und wird beim nächsten Abgleich gesendet
  abgleichMerken(name, (await antwort.json()).stand, roh(name) !== text);
  return true;
}

const speicherAbgleichen = () => einreihen(standHolen);

async function standHolen() {
  if (liederAmGeraet) return standUebernehmen();
  const antwort = await fetch("Speicherstand/", { cache: "no-store" });
  if (antwort.ok && antwort.headers.get("content-type")?.includes("json")) {
    const staende = await antwort.json();
    for (const name of IM_ORDNER) {
      const stand = staende[name];
      const { gesehen, offen } = abgleich();
      if (!stand) {
        if (roh(name) === null) continue;
        abgleichMerken(name, "", true);
      } else if (stand !== gesehen[name]) {
        const datei = await fetch(`Speicherstand/${name}.json`, { cache: "no-store" });
        if (!datei.ok) continue;
        let wert;
        try { wert = JSON.parse(await datei.text()); } catch { continue; } // beschädigt: nichts überschreiben
        const hier = laden(name, null);
        // Nur zusammenführen, wenn dieser Browser etwas hat, das noch nie im Ordner war
        const beides = hier !== null && (gesehen[name] === undefined || offen[name] || abgleich().offen[name]);
        try {
          localStorage.setItem("klavier." + name, JSON.stringify(beides ? staendeVereinen(name, wert, hier) : wert));
        } catch { continue; }
        abgleichMerken(name, stand, beides);
      }
      await standSenden(name);
    }
  }
  standUebernehmen();
}

function staendeVereinen(name, ordner, hier) {
  if (name === "lernstand") {
    const alles = structuredClone(ordner);
    for (const [funktion, werte] of Object.entries(hier)) {
      const ziel = (alles[funktion] ||= {});
      for (const [id, wert] of Object.entries(werte)) ziel[id] = Math.max(ziel[id] || 0, wert);
    }
    return alles;
  }
  if (name === "design") return hier;
  if (name === "fortschritt") return fortschrittVereinen(ordner, hier);
  if (name === "ordner-korrekturen" || name === "versionen" || name === "bilder") return { ...ordner, ...hier };
  if (name === "kategorien") {
    const beide = (feld) => [...(ordner[feld] || []), ...(hier[feld] || [])];
    return {
      favoriten: [...new Set(beide("favoriten"))],
      liste: [...new Map(beide("liste").map((x) => [x.id, x])).values()],
      lieder: { ...ordner.lieder, ...hier.lieder },
      namen: { ...ordner.namen, ...hier.namen },
    };
  }
  const kennung = (x) => x.id || JSON.stringify(x);
  const eigene = new Map(hier.map((x) => [kennung(x), x]));
  const alles = ordner.map((x) => eigene.get(kennung(x)) || x);
  const da = new Set(ordner.map(kennung));
  return [...alles, ...hier.filter((x) => !da.has(kennung(x)))];
}

// Bringt die laufende App auf den Stand der Kopie im Browser
const uebernommen = {};
function standUebernehmen() {
  let neu = false;
  for (const name of IM_ORDNER) {
    const text = roh(name);
    if (name === "versionen") continue; // wird erst beim Öffnen eines Liedes gelesen
    if (text === null || text === uebernommen[name]) continue;
    uebernommen[name] = text;
    const wert = laden(name, null);
    if (wert === null) continue;
    if (name === "lernstand") {
      if (JSON.stringify(lernstand) === text) continue;
      for (const funktion of Object.keys(lernstand)) delete lernstand[funktion];
      Object.assign(lernstand, wert);
      if (modus) smartZeigen();
    } else if (name === "pianos") {
      if (JSON.stringify(pianos) === text) continue;
      pianos = wert;
    } else if (name === "lieder") {
      if (JSON.stringify(eigeneLieder) === text) continue;
      eigeneLieder = wert;
      liederEintragen();
    } else if (name === "design") {
      if (wert.id === design) continue;
      designSetzen(wert.id);
    } else if (name === "kategorien") liederEintragen(); // darin stehen auch umbenannte Lieder
    else if (!["bilder", "fortschritt"].includes(name)) ordnerVeraltet = true;
    neu = true;
  }
  if (neu && !modus) bereichZeigen();
}
