import type { PrismaClient } from "../generated/prisma/client";
import type { RewardTaskType } from "../generated/prisma/enums";

/**
 * Default reward tasks and stations, same values as laneta-server's
 * prisma/seeds/rewardSeeds.js.
 *
 * Change from laneta-server: it upserted these on every server start and
 * overwrote name, points, limits and isActive, so admin edits were reverted on
 * each deploy. Here missing rows are created and existing rows are never
 * touched. Run with `pnpm db:seed` (and by the test setup).
 */
export const DEFAULT_REWARD_TASKS: ReadonlyArray<{
  type: RewardTaskType;
  name: string;
  description: string;
  rules?: string;
  points: number;
  maxPerUser: number | null;
  cooldownHours: number | null;
  sortOrder: number;
  isActive: boolean;
}> = [
  { type: "referral", name: "Referir un amigo", description: "Invita a un amigo a unirse a Laneta", points: 1, maxPerUser: null, cooldownHours: null, sortOrder: 0, isActive: false },
  { type: "email_reply", name: "Responder un email", description: "Responde a un email de Laneta", points: 0.5, maxPerUser: 5, cooldownHours: 24, sortOrder: 1, isActive: false }, // nothing awards it (inbound email dropped)
  { type: "feedback", name: "Enviar feedback", description: "Comparte tu opinion sobre Laneta", points: 0.1, maxPerUser: 1, cooldownHours: null, sortOrder: 2, isActive: true },
  { type: "social_follow", name: "Seguir en redes sociales", description: "Sigue a Laneta en redes sociales", points: 0.1, maxPerUser: 5, cooldownHours: null, sortOrder: 3, isActive: true },
  { type: "comment", name: "Comentar en un evento", description: "Publica un comentario en un evento deportivo", points: 0.01, maxPerUser: null, cooldownHours: 1, sortOrder: 4, isActive: true },
  { type: "telegram_join", name: "Unirse a Telegram", description: "Unete a la comunidad de Laneta en Telegram", points: 0.1, maxPerUser: 1, cooldownHours: null, sortOrder: 5, isActive: false },
  { type: "caliente_signup", name: "Registrarse en Caliente", description: "Crea una cuenta en Caliente", points: 3, maxPerUser: 1, cooldownHours: null, sortOrder: 6, isActive: true },
  { type: "caliente_fd", name: "Primer deposito en Caliente", description: "Realiza tu primer deposito en Caliente", points: 5, maxPerUser: 1, cooldownHours: null, sortOrder: 7, isActive: true },
  {
    type: "upload_post",
    name: "Comparte tu post sobre Laneta",
    description: "Publica sobre Laneta en tus redes y gana puntos tras la aprobación del equipo",
    points: 50,
    maxPerUser: 1,
    cooldownHours: null,
    sortOrder: 8,
    isActive: true,
    rules: [
      "Publica sobre Laneta en una o más redes sociales (Instagram, TikTok, Facebook, X, YouTube ).",
      "Menciona a @laneta o usa el hashtag #laneta en el contenido.",
      "La publicación debe ser pública para que el equipo pueda revisarla.",
      "Pega el enlace directo a cada publicación (no al perfil).",
      "Recibirás 50 puntos solo después de la aprobación del equipo.",
      "Si la publicación no cumple las reglas, podrás volver a enviar otra.",
    ].join("\n"),
  },
];

export const DEFAULT_REWARD_STATIONS = [
  { name: "Estacion 1 · 100 MXN", description: "Tarjeta de regalo de 100 MXN", pointsRequired: 100, prizeName: "100 MXN prepaid card", sortOrder: 0 },
  { name: "Estacion 2 · 300 MXN", description: "Tarjeta de regalo de 300 MXN", pointsRequired: 300, prizeName: "300 MXN prepaid card", sortOrder: 1 },
  { name: "Estacion 3 · 1,000 MXN", description: "Tarjeta de regalo de 1,000 MXN", pointsRequired: 1000, prizeName: "1,000 MXN prepaid card", sortOrder: 2 },
  { name: "Estacion 4 · 5,000 MXN", description: "Tarjeta de regalo de 5,000 MXN", pointsRequired: 5000, prizeName: "5,000 MXN prepaid card", sortOrder: 3 },
  { name: "Estacion 5 · 10,000 MXN", description: "Tarjeta de regalo de 10,000 MXN", pointsRequired: 10000, prizeName: "10,000 MXN prepaid card", sortOrder: 4 },
] as const;

// Create-only and race-safe (skipDuplicates on the unique type / pointsRequired),
// so two test workspaces can seed the same database at once.
export async function seedRewards(db: PrismaClient): Promise<void> {
  await db.rewardTask.createMany({
    data: DEFAULT_REWARD_TASKS.map((task) => ({ ...task, rules: task.rules ?? null })),
    skipDuplicates: true,
  });
  await db.rewardStation.createMany({ data: [...DEFAULT_REWARD_STATIONS], skipDuplicates: true });
}
