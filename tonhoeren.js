"use strict";

// ---------- Töne aus einer Aufnahme heraushören ----------
// Anders als beim Mitspielen ist hier nicht bekannt, was gespielt wird. Das übernimmt das
// Modell "Basic Pitch" von Spotify (Ordner tonerkennung, Apache-Lizenz 2.0). Es rechnet auf
// diesem Gerät und sagt für jeden Augenblick und jede Taste, ob sie klingt und ob sie gerade
// angeschlagen wurde.
const HOER_RATE = 22050;
const HOER_SCHRITT = 256;              // Abstand zweier Zeilen in Abtastwerten
const HOER_FENSTER = 2 * HOER_RATE - HOER_SCHRITT;
const HOER_RAND = 15;                  // Zeilen am Fensterrand, die ungenau sind
const HOER_SPRUNG = HOER_FENSTER - 2 * HOER_RAND * HOER_SCHRITT;
const TASTEN = 88;                     // Taste 0 ist das tiefe A (Ton 21)

let hoermodell = null;

function skriptLaden(adresse) {
  return new Promise((fertig, fehler) => {
    const s = document.createElement("script");
    s.src = adresse;
    s.onload = fertig;
    s.onerror = () => { s.remove(); fehler(new Error(`${adresse} fehlt`)); };
    document.head.append(s);
  });
}

// Wird erst geladen, wenn man es braucht
function hoermodellLaden() {
  hoermodell ||= (async () => {
    if (!window.tf) await skriptLaden("tonerkennung/tensorflow.js");
    await tf.ready();
    return tf.loadGraphModel("tonerkennung/model.json");
  })().catch((e) => { hoermodell = null; throw e; });
  return hoermodell;
}

// Ergebnis: { zahl, zeiten, klang, anschlag }. klang und anschlag haben je Zeile 88 Werte von 0 bis 1
async function aufnahmeHoeren(daten, fortschritt = () => {}) {
  const modell = await hoermodellLaden();
  const fenster = Math.max(1, Math.ceil(daten.length / HOER_SPRUNG));
  const klang = [];
  const anschlag = [];
  const zeiten = [];
  let zeilen = 0;
  for (let w = 0; w < fenster; w++) {
    const ab = w * HOER_SPRUNG - HOER_RAND * HOER_SCHRITT;
    const stueck = new Float32Array(HOER_FENSTER);
    const von = Math.max(0, ab);
    stueck.set(daten.subarray(von, Math.max(von, Math.min(daten.length, ab + HOER_FENSTER))), von - ab);
    const ein = tf.tensor3d(stueck, [1, HOER_FENSTER, 1]);
    const aus = modell.execute(ein, ["Identity_1", "Identity_2"]);
    const [k, a] = await Promise.all(aus.map((t) => t.data()));
    tf.dispose([ein, ...aus]);
    // Die Zeilen überlappen: nur die aus der Mitte nehmen, die zu diesem Fenster gehören
    const bis = (w + 1) * HOER_SPRUNG;
    for (let z = HOER_RAND; z < k.length / TASTEN; z++) {
      const platz = ab + z * HOER_SCHRITT;
      if (platz >= bis || platz >= daten.length) break;
      if (zeilen && platz / HOER_RATE <= zeiten[zeilen - 1] + 0.004) continue;
      zeiten.push(platz / HOER_RATE);
      klang.push(k.slice(z * TASTEN, (z + 1) * TASTEN));
      anschlag.push(a.slice(z * TASTEN, (z + 1) * TASTEN));
      zeilen++;
    }
    fortschritt((w + 1) / fenster);
  }
  const zusammen = (liste) => {
    const alles = new Float32Array(liste.length * TASTEN);
    liste.forEach((zeile, i) => alles.set(zeile, i * TASTEN));
    return alles;
  };
  return { zahl: zeilen, zeiten: Float64Array.from(zeiten), klang: zusammen(klang), anschlag: zusammen(anschlag) };
}

// Macht daraus einzelne Töne: [{ midi, von, bis, sicher }]
function gehoerteToene(gehoert) {
  const { zahl, klang, anschlag } = gehoert;
  const mittel = (taste, von, bis) => {
    let summe = 0;
    for (let z = von; z < bis; z++) summe += z >= 0 && z < zahl ? klang[z * TASTEN + taste] : 0;
    return summe / (bis - von);
  };
  const alle = anschlaegeSuchen(gehoert);
  for (const t of alle) {
    const taste = t.midi - 21;
    t.kraft = 0;
    for (let z = Math.max(0, t.zeile - 2); z < Math.min(zahl, t.zeile + 3); z++) t.kraft = Math.max(t.kraft, anschlag[z * TASTEN + taste]);
    t.nachher = mittel(taste, t.zeile + 2, t.zeile + 9);
    t.vorher = mittel(taste, t.zeile - 7, t.zeile - 2);
  }
  const echt = alle.filter((t) => {
    if (t.nachher < 0.36 || (t.kraft < 0.5 && t.nachher < 0.55)) return false;
    // Ein Ton, der noch klingt, wird leicht für neu angeschlagen gehalten, wenn andere dazukommen
    if (t.vorher > 0.4 && t.kraft < 0.65 && t.nachher - t.vorher < 0.15) return false;
    if (t.vorher > 0.25 && t.kraft < 0.6 && t.nachher - t.vorher < 0.35) return false;
    // Obertöne eines tieferen Tons klingen schwach mit
    const tiefer = alle.find((x) => [12, 19, 24, 28, 31].includes(t.midi - x.midi) && x.von < t.von + 0.05 && x.bis > t.von + 0.03 && x.nachher > t.nachher);
    return !tiefer || t.nachher >= 0.5;
  });
  // Ein aussortierter Anschlag hat den vorigen Ton zu früh beendet: Er klingt weiter
  const weg = new Set(alle.filter((t) => !echt.includes(t)));
  for (const t of echt) {
    let weiter;
    while ((weiter = [...weg].find((w) => w.midi === t.midi && Math.abs(w.von - t.bis) < 0.03))) { t.bis = weiter.bis; weg.delete(weiter); }
  }
  return echt.map((t) => ({ midi: t.midi, von: t.von, bis: t.bis, kraft: t.kraft, sicher: t.kraft >= 0.6 && t.nachher >= 0.5 }));
}

function anschlaegeSuchen({ zahl, zeiten, klang, anschlag }, { ab = 0.35, still = 0.3 } = {}) {
  const toene = [];
  // Springt der Klang plötzlich an, ist das auch ein Anschlag, selbst wenn das Modell zögert
  const start = new Float32Array(anschlag);
  let groessterSprung = 0;
  const sprung = new Float32Array(zahl * TASTEN);
  for (let i = 2 * TASTEN; i < sprung.length; i++) {
    sprung[i] = Math.max(0, Math.min(klang[i] - klang[i - TASTEN], klang[i] - klang[i - 2 * TASTEN]));
    groessterSprung = Math.max(groessterSprung, sprung[i]);
  }
  for (let i = 0; i < start.length; i++) start[i] = Math.max(start[i], groessterSprung ? (0.9 * sprung[i]) / groessterSprung : 0);

  for (let taste = 0; taste < TASTEN; taste++) {
    const wert = (z) => klang[z * TASTEN + taste];
    let offen = null;
    let stille = 0;
    const schliessen = (z) => {
      if (offen && z - offen.zeile >= 5) toene.push({ midi: taste + 21, zeile: offen.zeile, von: zeiten[offen.zeile], bis: zeiten[z] });
      offen = null;
    };
    for (let z = 0; z < zahl; z++) {
      const i = z * TASTEN + taste;
      const spitze = start[i] >= ab && start[i] >= (start[i - TASTEN] || 0) && start[i] > (start[i + TASTEN] || 0);
      if (spitze) {
        // Sehr kurz hintereinander kann man dieselbe Taste nicht anschlagen
        if (offen && z - offen.zeile < 6) {
          if (start[i] > offen.kraft) offen.kraft = start[i];
          continue;
        }
        let klingt = 0;
        for (let j = z + 1; j < Math.min(zahl, z + 9); j++) klingt = Math.max(klingt, wert(j));
        if (klingt < still) continue;
        schliessen(z);
        offen = { zeile: z, kraft: start[i] };
        stille = 0;
      } else if (offen) {
        stille = wert(z) < still ? stille + 1 : 0;
        if (stille >= 8) schliessen(z - 7);
      }
    }
    schliessen(zahl - 1);
  }
  return toene.sort((a, b) => a.von - b.von || a.midi - b.midi);
}
