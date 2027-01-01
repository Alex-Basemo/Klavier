"use strict";

// ---------- Ordner "Lieder" ----------
// Am PC liegt er auf der Festplatte, .claude/vorschau-server.ps1 liest und schreibt ihn. Am iPhone
// gibt es diesen Server nicht. Dort liegen dieselben Dateien im Speicher des Geräts (IndexedDB),
// denn der einfache Speicher (localStorage) ist für viele Lieder zu klein.
let liederAmGeraet = !["localhost", "127.0.0.1"].includes(location.hostname);

// Wie fetch("Lieder/...") am PC: pfad "" liefert die Liste der Dateien mit ihrem Stand
async function liedordner(pfad, { method = "GET", headers = {}, body, cache } = {}) {
  if (!liederAmGeraet) return fetch(`Lieder/${pfad}`, { method, headers, body, cache });
  const name = decodeURIComponent(pfad);
  const json = (wert) => new Response(JSON.stringify(wert), { headers: { "Content-Type": "application/json" } });
  const status = (nr) => new Response(null, { status: nr });
  const inhalt = method === "POST" ? await new Response(body).arrayBuffer() : null;
  return geraeteordner(method === "GET" ? "readonly" : "readwrite", async (staende, dateien) => {
    if (method === "GET" && !name) {
      const [namen, werte] = [await staende("getAllKeys"), await staende("getAll")];
      return json(namen.map((n, i) => ({ name: n, stand: werte[i] })));
    }
    const stand = await staende("get", name);
    if (method === "GET") return stand ? new Response(await dateien("get", name)) : status(404);
    if (method === "POST") {
      if (stand) return status(409);
      const neu = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await dateien("put", inhalt, name);
      await staende("put", neu, name);
      return json({ stand: neu });
    }
    if (!stand) return status(404);
    if (stand !== headers["X-Klavier-Stand"]) return status(409);
    await dateien("delete", name);
    await staende("delete", name);
    return status(200);
  });
}

// Safari trennt die Verbindung manchmal im Hintergrund, deshalb wird sie jedes Mal neu geöffnet
async function geraeteordner(art, tun) {
  const fertig = (anfrage) => new Promise((gut, schlecht) => {
    anfrage.onsuccess = () => gut(anfrage.result);
    anfrage.onerror = () => schlecht(anfrage.error);
  });
  const oeffnen = indexedDB.open("klavier-lieder", 1);
  oeffnen.onupgradeneeded = () => ["staende", "dateien"].forEach((name) => oeffnen.result.createObjectStore(name));
  const db = await fertig(oeffnen);
  try {
    const vorgang = db.transaction(["staende", "dateien"], art);
    const ende = new Promise((gut, schlecht) => {
      vorgang.oncomplete = gut;
      vorgang.onabort = vorgang.onerror = () => schlecht(vorgang.error); // zum Beispiel ist der Speicher voll
    });
    ende.catch(() => { /* wird unten gemeldet */ });
    const lager = (name) => (was, ...werte) => fertig(vorgang.objectStore(name)[was](...werte));
    const ergebnis = await tun(lager("staende"), lager("dateien"));
    await ende; // erst jetzt ist wirklich alles gespeichert
    return ergebnis;
  } finally {
    db.close();
  }
}
