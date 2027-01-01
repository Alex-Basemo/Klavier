"use strict";

// ---------- Design ----------
// Farben stehen in designs.css, die Bilder im Ordner "designs". Diese Datei lädt als erste,
// damit die App gleich in den richtigen Farben erscheint.
const DESIGNS = [
  ["fruehling", "Frühling"],
  ["sommer", "Sommer"],
  ["herbst", "Herbst"],
  ["winter", "Winter"],
  ["wald", "Magischer Wald"],
  ["turm", "Zauberturm"],
  ["labor", "Alchemistenküche"],
  ["tor", "Runentor"],
];
let design = "wald";
let spielfarben = null;

function designSetzen(id) {
  design = DESIGNS.some(([d]) => d === id) ? id : "wald";
  document.documentElement.dataset.design = design;
  spielfarben = null;
  const himmel = getComputedStyle(document.documentElement).getPropertyValue("--himmel").trim();
  if (himmel) document.querySelector('meta[name="theme-color"]').content = himmel;
}

// Farben für die fallenden Balken, die auf eine Zeichenfläche gemalt werden
function spielfarbe(name) {
  if (!spielfarben) {
    const stil = getComputedStyle(document.documentElement);
    spielfarben = Object.fromEntries(["buehne", "bahn", "spur", "spur-c", "takt", "takt-zahl", "lack", "kante"]
      .map((n) => [n, stil.getPropertyValue("--" + n).trim()]));
  }
  return spielfarben[name];
}

const designKarte = () => ({
  id: "design",
  titel: "Design",
  text: DESIGNS.find(([id]) => id === design)[1],
  bild: `<image href="designs/${design}.svg" x="-56" y="-14" width="160" height="104"/>`,
});

const designsBauen = () => DESIGNS.map(([id, name]) => `<button type="button" data-design="${id}" aria-pressed="${id === design}">
    <img src="designs/${id}.svg" alt="" width="375" height="244">
    <svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="13"/><path d="M7.500 13.500l3.800 3.800 7.200-8"/></svg>
    <strong>${name}</strong>
  </button>`).join("");

try { designSetzen(JSON.parse(localStorage.getItem("klavier.design"))?.id); } catch { designSetzen("wald"); }
