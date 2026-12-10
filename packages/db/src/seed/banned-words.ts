import type { PrismaClient } from "../generated/prisma/client";

type Language = "es" | "en" | "pt" | "both";

/**
 * Banned words and phrases for comments, checked before a comment is saved
 * (@laneta/core/comments word filter). A blocked comment never reaches AI
 * moderation, so a wide list saves model calls.
 *
 * Matching (see word-filter.ts): whole words or phrases; a trailing `*` also
 * matches longer words starting with it ("pendej*" → pendejo, pendejas,
 * pendejada). Accents, look-alike characters (@, 4, 0, 1, 3, 5, 7, $),
 * spaced-out letters ("p u t a") and stretched letters ("puuuta") are
 * handled by the filter, so the list doesn't repeat those spellings.
 *
 * Only clear insults, slurs, sexual vulgarity, threats and spam belong here:
 * a match refuses the comment outright. Words that are often harmless in
 * sports talk ("perro", "retrasado", "coger", "polla", "porra", "chingón",
 * "retardo") are left to AI moderation, and insults are listed by their exact
 * forms where a `*` would also catch nouns ("estupidez", "idiotez", "boludez").
 *
 * Starts from laneta-server/prisma/seeds/bannedWords.js; RETIRED_BANNED_WORDS
 * lists the entries of that list taken out.
 */
const LIST: Record<Language, Record<string, readonly string[]>> = {
  es: {
    insults: [
      "pendej*", "pinche", "pinches", "culero", "culera", "culeros", "culeras", "culo", "culos", "culito",
      "cabron*", "mierd*", "come mierda", "comemierda*", "cara de verga", "caraverga", "cara de culo",
      "malparid*", "malnacid*", "gonorrea", "gonorreas", "mamaguev*", "mamahuev*", "mamabicho*",
      "mamon", "mamona", "mamones", "mamonas", "mamaverga*", "ojete", "ojetes",
      "huevon", "huevona", "huevones", "huevonas", "guevon", "guevona", "guevones", "webon", "webona", "webones",
      "baboso", "babosa", "babosos", "babosas", "idiota", "idiotas", "imbecil", "imbeciles",
      "estupido", "estupida", "estupidos", "estupidas", "tarado", "tarada", "tarados", "taradas",
      "mogolico", "mogolica", "mogolicos", "mogolicas",
      "subnormal", "subnormales", "retrasado mental", "retrasada mental", "retrasados mentales",
      "boludo", "boluda", "boludos", "boludas", "pelotudo", "pelotuda", "pelotudos", "pelotudas", "conchud*", "cojudo", "cojuda", "cojudos", "cojudas", "cerote", "cerotes",
      "gilipollas", "soplapollas", "lameculos", "cornudo", "cornuda", "cornudos", "cornudas",
      "naco", "naca", "nacos", "nacas", "zorra", "zorras", "zorrita", "zorritas", "perra", "perras",
      "piruja", "pirujas", "ramera", "rameras", "puñetas", "puñeta", "puñetero", "puñetera",
      "pajero", "pajera", "pajeros", "pajeras", "pajillero", "pajillera",
      "weon", "weona", "weones", "weonas", "aweonao", "aweonado", "aweonada", "sacowea",
      "culiao", "culiado", "culiada", "culiaos", "chucha", "chuchatumadre",
    ],
    "family insults": [
      "hijo de puta", "hija de puta", "hijos de puta", "hijas de puta", "hijo de perra", "hija de perra",
      "hijos de perra", "hijo de su puta madre", "hijueput*", "hijoput*", "hijodeput*", "jueputa",
      "hdp", "hdpm", "hpta", "ptm", "ptmr", "puta madre", "putamadre",
      // Joined-up forms: whole-word matching doesn't find "puta madre" inside them.
      "laputamadre", "lareputamadre", "reputamadre", "tuputamadre", "putaquetepario", "laputaquetepario",
      "hijadeput*", "hijodelagranputa", "hijadelagranputa", "chingadamadre",
      "chinga tu madre", "chingatumadre", "chingue a su madre", "chinguen a su madre",
      "concha de tu madre", "concha tu madre", "concha de su madre", "concha de tu hermana",
      "conchetumare", "conchatumare", "conchesumadre", "ctm", "csm",
      "te voy a partir la madre", "te parto la madre", "te voy a romper la madre",
    ],
    "sexual and vulgar": [
      "puta", "putas", "put@", "puto", "putos", "putita", "putitas", "putito", "putazo", "putazos", "putiza",
      "putear", "puteada", "puteado", "putero", "putisima", "putisimo", "putona", "putonas",
      "chingad*", "chinga", "chingas", "chingar", "chingarte", "chingarse", "chingate", "chingues", "chinguen",
      "verga", "vergas", "verguero", "vergueros", "vergudo", "vergota", "vergotas", "vergazo", "vergazos", "a la verga", "alv",
      "coño", "coños", "panocha", "panochas",
      "chupame", "chupala", "chupamela", "chupenla", "chupaverga*", "chupapija*", "chupapito*",
      "mamala", "mamamela", "me la pelas", "me la mamas", "me la chupas", "pelame la verga",
      "tragasable*", "tragaleche*", "follar", "follame", "te voy a coger", "te cojo",
    ],
    slurs: [
      "marica", "maricas", "maricon*", "joto", "jotos", "jotito", "jotitos", "jotillo",
      "tortillera", "tortilleras", "marimacha", "marimachas", "bollera", "bolleras", "travelo", "travelos",
      "negro de mierda", "negra de mierda", "pinche negro", "pinche negra", "indio de mierda", "india de mierda",
      "pinche indio", "pinche india", "sudaca", "sudacas", "mayate", "mayates", "mono de mierda",
      "simio de mierda", "judio de mierda", "chino de mierda", "gringo de mierda",
    ],
    "threats and self-harm": [
      "te voy a matar", "voy a matarte", "te matare", "los voy a matar", "te vamos a matar",
      "ojala te mueras", "ojala se muera", "ojala te maten",
      "se donde vives", "te voy a violar", "violarte",
      "matate", "suicidate", "cortate las venas", "date un tiro", "pegate un tiro", "ahorcate",
      "tirate de un puente",
    ],
    spam: [
      "dinero gratis", "dinero facil", "ganar dinero facil", "duplica tu dinero", "inversion segura",
      "haz clic aqui", "haz click aqui", "compra ahora", "grupo vip", "canal vip", "pronosticos vip", "picks vip",
      "grupo de telegram", "canal de telegram", "unete a mi grupo", "escribeme al", "escribeme por",
      "mandame mensaje", "manda mensaje al", "mandame dm", "link en mi perfil", "link en bio",
      "visita mi perfil", "sigueme en", "gana desde casa", "trabaja desde casa", "prestamos rapidos",
    ],
  },
  en: {
    profanity: [
      "fuck*", "motherfuck*", "stfu", "gtfo", "shit", "shits", "shitty", "shithead*", "bullshit", "dipshit",
      "horseshit", "holyshit", "shitshow", "shithole", "shitholes", "batshit", "apeshit", "chickenshit",
      "mothafuck*", "muthafuck*", "piece of shit", "asshole*", "arsehole*", "bitch*", "son of a bitch", "sonofabitch",
      "cunt*", "dickhead*", "cocksucker*", "pussy", "pussies", "whore*", "slut*",
      "bastard", "bastards", "twat*", "wanker*", "jackass", "dumbass*", "retard", "retards", "retarded", "cuck", "cucks",
    ],
    "threats and self-harm": [
      "kill yourself", "kill urself", "kys", "go die", "neck yourself", "hope you die",
      "i will kill you", "i'll kill you", "ill kill you",
    ],
    slurs: [
      "tranny", "trannies", "spic", "spics", "wetback*", "beaner*", "chinks", "kikes",
      "dyke", "dykes", "towelhead*", "raghead*", "gook*",
    ],
    spam: ["free money", "buy now", "click here", "dm me", "link in bio", "follow me", "check my profile"],
  },
  pt: {
    profanity: [
      "caralho", "filho da puta", "filha da puta", "filhodaputa", "filhadaputa", "fdp", "vai se foder", "vai tomar no cu", "tomar no cu",
      "vaisefoder", "vaitomarnocu", "foda-se", "fodase", "buceta", "bucetas", "arrombado", "arrombada", "cuzao", "merda", "puta que pariu", "putaquepariu",
    ],
    slurs: ["viado", "viados"],
  },
  both: {
    slurs: ["nigger*", "nigga*", "faggot*", "fag", "fags"],
    "spam links": [
      "whatsapp", "wa.me", "chat.whatsapp", "t.me/", "telegram.me", "bit.ly", "tinyurl", "discord.gg",
      "onlyfans", "only fans",
    ],
  },
};

export const DEFAULT_BANNED_WORDS: readonly { word: string; language: Language }[] = Object.entries(LIST).flatMap(
  ([language, groups]) => Object.values(groups).flatMap((words) => words.map((word) => ({ word, language: language as Language }))),
);

/**
 * Entries of laneta-server's list taken out: with whole-word matching they
 * refuse ordinary comments ("mi perro", "partido retrasado", the letter
 * "jota", a "cono", "Indio" as a name, "forro" = lining, "chupar", "gana
 * dinero" on a betting site, Dick Advocaat, "a chink in the armour", "le metió
 * un puñal", "te mato con este pronóstico"). Left to AI
 * moderation. The seed turns them off in databases that came from laneta-server.
 */
export const RETIRED_BANNED_WORDS: readonly string[] = [
  "perro", "jota", "indio", "cono", "forro", "chupar", "retrasado", "punal", "puñal", "te mato", "gana dinero",
  "dick", "chink",
];

/**
 * Idempotent: adds missing words and leaves existing rows alone (so an admin's
 * isActive change stays), except that retired words are turned off.
 */
export async function seedBannedWords(db: PrismaClient): Promise<void> {
  for (const entry of DEFAULT_BANNED_WORDS) {
    await db.bannedWord.upsert({ where: { word: entry.word }, update: {}, create: entry });
  }
  await db.bannedWord.updateMany({ where: { word: { in: [...RETIRED_BANNED_WORDS] }, isActive: true }, data: { isActive: false } });
}
