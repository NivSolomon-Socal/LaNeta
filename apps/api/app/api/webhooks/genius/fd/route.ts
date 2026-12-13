import { handleGeniusPostback } from "@/lib/genius";

export const dynamic = "force-dynamic";

/** GET /api/webhooks/genius/fd — Genius postback for a Caliente first deposit: awards caliente_fd once (see handleGeniusPostback). */
export async function GET(req: Request): Promise<Response> {
  return handleGeniusPostback(req, "caliente_fd");
}
