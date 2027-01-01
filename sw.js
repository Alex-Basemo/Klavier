"use strict";

// ---------- Start ohne Internet ----------
// Läuft nur in der veröffentlichten App, nicht in der Vorschau am PC. Beim ersten Öffnen wird die
// ganze App auf dem Gerät abgelegt und kommt danach immer von dort. Gibt es im Internet eine neue
// Fassung, wird sie im Hintergrund geholt. FASSUNG und DATEIEN trägt .claude/veroeffentlichen.sh ein.
const FASSUNG = "db540978ac";
const DATEIEN = ["anhoeren.js", "app.js", "balken.js", "bilder.js", "design.js", "designs.css", "designs/fruehling-breit.svg", "designs/fruehling.svg", "designs/herbst-breit.svg", "designs/herbst.svg", "designs/labor-breit.svg", "designs/labor.svg", "designs/sommer-breit.svg", "designs/sommer.svg", "designs/tor-breit.svg", "designs/tor.svg", "designs/turm-breit.svg", "designs/turm.svg", "designs/wald-breit.svg", "designs/wald.svg", "designs/winter-breit.svg", "designs/winter.svg", "fallansicht.js", "fortschritt.js", "icon-180.png", "icon-512.png", "index.html", "kategorien.js", "klang/A0.mp3", "klang/A1.mp3", "klang/A2.mp3", "klang/A3.mp3", "klang/A4.mp3", "klang/A5.mp3", "klang/A6.mp3", "klang/A7.mp3", "klang/C1.mp3", "klang/C2.mp3", "klang/C3.mp3", "klang/C4.mp3", "klang/C5.mp3", "klang/C6.mp3", "klang/C7.mp3", "klang/C8.mp3", "klang/Ds1.mp3", "klang/Ds2.mp3", "klang/Ds3.mp3", "klang/Ds4.mp3", "klang/Ds5.mp3", "klang/Ds6.mp3", "klang/Ds7.mp3", "klang/Fs1.mp3", "klang/Fs2.mp3", "klang/Fs3.mp3", "klang/Fs4.mp3", "klang/Fs5.mp3", "klang/Fs6.mp3", "klang/Fs7.mp3", "korrektur.js", "lieder.js", "liedimport.js", "liedordner.js", "liedsmart.js", "manifest.webmanifest", "mehrklang.js", "metronom.js", "mikrofon.js", "mitschrift.js", "notenblatt.js", "notenwerte.js", "piano.js", "sicherung.js", "speicher.js", "stuecke.js", "style.css", "tastensehen.js", "tonhoeren.js", "video.js"];
const LAGER = `klavier-app-${FASSUNG}`;

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const lager = await caches.open(LAGER);
  await lager.addAll(DATEIEN.map((datei) => new Request(datei, { cache: "reload" }))); // alles oder nichts
  await self.skipWaiting();
})()));

self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith("klavier-app-") && name !== LAGER) await caches.delete(name);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return; // etwa die Cover
  e.respondWith((async () => {
    const lager = await caches.open(LAGER);
    const da = await lager.match(request.mode === "navigate" ? "index.html" : request, { ignoreSearch: true });
    return da || fetch(request);
  })());
});
