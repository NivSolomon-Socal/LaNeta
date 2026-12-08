import type { PrismaClient } from "../generated/prisma/client";

/**
 * Same list as laneta-server/prisma/seeds/bannedWords.js. Matched as
 * substrings of the normalised comment text by @laneta/core/comments.
 * "language" is informational only ("es", "en" or "both").
 */
export const DEFAULT_BANNED_WORDS: readonly { word: string; language: "es" | "en" | "both" }[] = [
  // Spanish slurs and profanity
  ...[
    "puta", "puto", "put@", "pendejo", "pendeja", "chinga", "chingada", "chingado", "chingate", "pinche",
    "verga", "vergudo", "culero", "culera", "marica", "maricon", "joto", "jota", "cabron", "cabrona",
    "mierda", "mierdero", "hijo de puta", "hijueputa", "hdp", "hpta", "malparido", "malparida", "gonorrea",
    "mamaguevo", "mamabicho", "mamon", "mamona", "ojete", "huevon", "guevon", "culo", "coño", "cono",
    "zorra", "zorrita", "piruja", "ramera", "putita", "perro", "perra", "naco", "naca", "puñal", "punal",
    "puñetas", "baboso", "babosa", "idiota", "imbecil", "estupido", "estupida", "tarado", "tarada",
    "mogolico", "retrasado", "subnormal", "boludo", "pelotudo", "pelotuda", "forro", "conchudo", "conchuda",
    "concha de tu madre", "ctm", "conchetumare", "weon", "weona", "aweonao", "sacowea", "csm", "chucha",
    "chupar", "chupame", "chupaverga", "tragasable", "come mierda", "te voy a matar", "te mato",
    "voy a matarte",
  ].map((word) => ({ word, language: "es" as const })),
  // English slurs and profanity
  ...["fuck", "shit", "asshole", "bitch", "cunt", "dick", "retard", "kill yourself", "kys", "stfu"].map(
    (word) => ({ word, language: "en" as const }),
  ),
  // Slurs
  { word: "nigger", language: "both" },
  { word: "nigga", language: "both" },
  { word: "faggot", language: "both" },
  { word: "fag", language: "both" },
  { word: "negro de mierda", language: "es" },
  { word: "indio", language: "es" },
  // Spam patterns
  { word: "buy now", language: "both" },
  { word: "click here", language: "both" },
  { word: "free money", language: "both" },
  { word: "dinero gratis", language: "es" },
  { word: "haz clic aqui", language: "es" },
  { word: "compra ahora", language: "es" },
  { word: "gana dinero", language: "es" },
  { word: "whatsapp", language: "both" },
  { word: "telegram.me", language: "both" },
  { word: "t.me/", language: "both" },
];

// Idempotent: existing words (and admins' isActive changes) are left alone.
export async function seedBannedWords(db: PrismaClient): Promise<void> {
  for (const entry of DEFAULT_BANNED_WORDS) {
    await db.bannedWord.upsert({ where: { word: entry.word }, update: {}, create: entry });
  }
}
