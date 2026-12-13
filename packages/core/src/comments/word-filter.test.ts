import { DEFAULT_BANNED_WORDS, RETIRED_BANNED_WORDS } from "@laneta/db";
import { describe, expect, it } from "vitest";
import { buildMatcher, findBannedWord, normalizeForFilter } from "./word-filter";

// The seeded list, compiled without a database.
const matcher = buildMatcher(DEFAULT_BANNED_WORDS.map((entry) => entry.word));
const blocked = (text: string) => findBannedWord(text, matcher) !== null;

describe("normalizeForFilter", () => {
  it("lower-cases, removes accents but keeps ñ, and replaces look-alikes", () => {
    expect(normalizeForFilter("P3ND3J0 $1N 5ENTIDO @ 4 7")).toBe("pendejo sin sentido a a t");
    expect(normalizeForFilter("Muérete, CABRÓN")).toBe("muerete, cabron");
    expect(normalizeForFilter("coño")).toBe("coño");
  });

  it("folds full-width letters, drops invisible characters and squeezes spaces", () => {
    expect(normalizeForFilter("ｐｕｔａ")).toBe("puta");
    expect(normalizeForFilter("pu​ta")).toBe("puta");
    expect(normalizeForFilter("  hijo \n de\tputa ")).toBe("hijo de puta");
    expect(normalizeForFilter("I’ll")).toBe("i'll");
  });
});

describe("the seeded list", () => {
  it("has no duplicates and none of the retired words", () => {
    const words = DEFAULT_BANNED_WORDS.map((entry) => entry.word);
    expect(new Set(words).size).toBe(words.length);
    for (const word of RETIRED_BANNED_WORDS) expect(words).not.toContain(word);
  });

  it("compiles every entry", () => {
    expect(matcher.entries).toHaveLength(DEFAULT_BANNED_WORDS.length);
  });

  it("matches every entry written plainly", () => {
    for (const { word } of DEFAULT_BANNED_WORDS) {
      const text = word.replace(/\*$/, "");
      expect(findBannedWord(`a ver: ${text} y ya`, matcher), word).not.toBeNull();
    }
  });
});

describe("blocking", () => {
  it.each([
    "eres un pendejo",
    "PENDEJAS todas",
    "qué pendejada de árbitro",
    "p3nd3j0",
    "p e n d e j o",
    "p.u.t.a",
    "h-d-p",
    "puuuuuta madre",
    "cabrón",
    "CABRONES",
    "¡hijo de puta!",
    "hijo  de   puta",
    "hijueputa",
    "chinga tu madre",
    "vete a la chingada",
    "a la verga",
    "culero",
    "maricón",
    "muérete, ojalá te mueras",
    "te voy a matar",
    "sé dónde vives",
    "suicídate",
    "fuuuck this",
    "f u c k",
    "motherfucker",
    "you are a b1tch",
    "kill yourself",
    "I’ll kill you",
    "nigga",
    "faggots",
    "filho da puta",
    "escríbeme por whatsapp",
    "únete: t.me/picksgratis",
    "info en wa.me/5215555555555",
    "bit.ly/xyz",
    "mi onlyfans",
    "únete a mi grupo vip",
    "ｐｕｔａ",
    "pu​ta",
    "eres un estúpido",
    "idiotas todos",
    "qué boludo",
  ])("blocks %j", (text) => {
    expect(blocked(text)).toBe(true);
  });

  // Joined-up forms: whole-word matching doesn't find a listed phrase inside one word.
  it.each([
    "laputamadre",
    "LA PUTAMADRE ya",
    "lareputamadre del árbitro",
    "tuputamadre",
    "putaqueteparió",
    "hijadeputa",
    "hijodelagranputa",
    "chingadamadre",
    "un verguero de goles",
    "holyshit what a goal",
    "this match is a shitshow",
    "mothafucka",
    "muthafuckin ref",
    "filhodaputa",
    "putaquepariu",
    "vaisefoder",
  ])("blocks the joined-up form %j", (text) => {
    expect(blocked(text)).toBe(true);
  });

  it("returns the entry that matched", () => {
    expect(findBannedWord("eres un pendejo", matcher)).toBe("pendej*");
    expect(findBannedWord("qué partido", matcher)).toBeNull();
  });
});

describe("ordinary comments pass", () => {
  // Sports talk that a substring filter, or a careless list, would refuse.
  it.each([
    "Qué cálculo tan ridículo del VAR",
    "Mi perro también ve los partidos del América",
    "El partido está retrasado por la lluvia",
    "Hubo un retardo en la transmisión",
    "Golazo de Raúl Jiménez en el minuto 90",
    "La jota de Chivas no apareció",
    "Indio Brandi tiene que jugar",
    "Dick Advocaat dirigió a Curazao",
    "Apuesta segura: gana el América 2-1",
    "El que apostó al Cruz Azul gana dinero hoy",
    "Va a costar, pero el Toluca puede ganar 3-0",
    "Los culés celebraron el clásico",
    "Ese penal fue un regalo, qué vergüenza",
    "Tengo un cono naranja para entrenar",
    "Que buen forro tiene la chamarra",
    "Vamos a computar las estadísticas",
    "Scunthorpe United won 2-0",
    "Pass the ball to Dickson",
    "Classic Shitake mushroom", // not "shit": whole words only
    "Su defensa es muy estable, cuidado con el contraataque",
    "Pumas vs Tigres, ¡qué partidazo!",
    "Chingón el gol de Henry Martín",
    "Puntaje: 7 de 10",
    "Messi 10 / Neymar 11 / Suárez 9",
    "No es penal, el balón le pegó en el muslo",
    "Ese portero es un muro",
    "a y o son vocales",
    "Hoy juega Puebla contra Necaxa",
    "Computadora, computación",
    "El técnico se va a la Serie A",
    "Qué putt tan largo en el golf",
    "La afición está muy caliente hoy",
    "Qué estupidez de jugada",
    "Es una idiotez cambiar al portero",
    "Qué boludez de penal",
    "Esa expulsión es una pelotudez",
    "There's a chink in their armour",
    "Imbecilidad total del VAR",
    "Golazo de Kike García",
    "Qué vergüenza de defensa",
    "Holy cow, what a save",
    "Show de goles en el Azteca",
    "Le metió un puñal al Atlas en el 90",
    "Te mato con este pronóstico: 2-0",
    "Muérete de envidia, ganamos",
    "Paki Sánchez la rompió"
  ])("passes %j", (text) => {
    expect(findBannedWord(text, matcher)).toBeNull();
  });
});

describe("custom entries", () => {
  it("a trailing * matches longer words; without it only the whole word", () => {
    const custom = buildMatcher(["gol*", "pase"]);
    expect(findBannedWord("goleada", custom)).toBe("gol*");
    expect(findBannedWord("el pase", custom)).toBe("pase");
    expect(findBannedWord("pasear", custom)).toBeNull();
    expect(findBannedWord("autogol", custom)).toBeNull();
  });

  it("an entry ending in a non-letter has no word boundary on that side", () => {
    const custom = buildMatcher(["t.me/", "100%"]);
    expect(findBannedWord("t.me/canal", custom)).toBe("t.me/");
    expect(findBannedWord("ioo% seguro", custom)).toBe("100%");
  });

  it("escapes regex characters and ignores empty entries", () => {
    const custom = buildMatcher(["a+b", "(x)", "*", "  ", ""]);
    expect(custom.entries.map((entry) => entry.word)).toEqual(["a+b", "(x)"]);
    expect(findBannedWord("a+b", custom)).toBe("a+b");
    expect(findBannedWord("aab", custom)).toBeNull();
  });

  it("an empty list blocks nothing", () => {
    expect(findBannedWord("puta", buildMatcher([]))).toBeNull();
  });

  it("checks a 500-character comment against the full list quickly", () => {
    const text = "el partido estuvo muy parejo y el arbitraje fue malo ".repeat(10).slice(0, 500);
    const started = performance.now();
    for (let i = 0; i < 100; i += 1) findBannedWord(text, matcher);
    expect((performance.now() - started) / 100).toBeLessThan(20);
  });
});
