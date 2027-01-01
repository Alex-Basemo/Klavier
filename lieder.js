"use strict";

// ---------- Fest eingebaute Lieder ----------
// Jeder Eintrag in rechts und links ist ein Takt. Schreibweise: Ton und Oktave, dann die Länge
// in Vierteln, z. B. "E4:1". Töne zusammen: "C3+E3+G3:4". C4 ist das mittlere C.
// B steht wie international (und in MusicXML) für das deutsche H.
const LIEDER = [
  {
    id: "ode",
    titel: "Ode an die Freude",
    von: "Ludwig van Beethoven",
    viertel: 4, // je Takt
    rechts: [
      "E4:1 E4:1 F4:1 G4:1", "G4:1 F4:1 E4:1 D4:1", "C4:1 C4:1 D4:1 E4:1", "E4:1.5 D4:.5 D4:2",
      "E4:1 E4:1 F4:1 G4:1", "G4:1 F4:1 E4:1 D4:1", "C4:1 C4:1 D4:1 E4:1", "D4:1.5 C4:.5 C4:2",
      "D4:1 D4:1 E4:1 C4:1", "D4:1 E4:.5 F4:.5 E4:1 C4:1", "D4:1 E4:.5 F4:.5 E4:1 D4:1", "C4:1 D4:1 G3:2",
      "E4:1 E4:1 F4:1 G4:1", "G4:1 F4:1 E4:1 D4:1", "C4:1 C4:1 D4:1 E4:1", "D4:1.5 C4:.5 C4:2",
    ],
    // Erst einzelne Töne, dann Akkorde
    links: [
      "C3:4", "G3:4", "C3:4", "C3:2 G3:2",
      "C3+E3+G3:4", "B2+D3+G3:4", "C3+E3+G3:4", "B2+D3+G3:2 C3+E3+G3:2",
      "G3:2 C3:2", "G3:2 C3:2", "G3:2 E3:2", "F3:2 B2+D3:2",
      "C3+E3+G3:4", "B2+D3+G3:4", "C3+E3+G3:4", "B2+D3+G3:2 C3+E3+G3:2",
    ],
  },
];
