import { handleGeniusPostback } from "@/lib/genius";

export const dynamic = "force-dynamic";

/** GET /api/webhooks/genius/signup — Genius postback for a Caliente signup: awards caliente_signup once (see handleGeniusPostback). */
export async function GET(req: Request): Promise<Response> {
  return handleGeniusPostback(req, "caliente_signup");
}
