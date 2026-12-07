import { verifyToken } from "@clerk/backend";

/** Returns the Clerk user id for a valid session token, else null. Same key rules as apps/api. */
export type TokenVerifier = (token: string) => Promise<string | null>;

export const clerkTokenVerifier: TokenVerifier = async (token) => {
  const jwtKey = process.env.CLERK_JWT_KEY?.trim();
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!jwtKey && !secretKey) {
    console.error("[auth] neither CLERK_JWT_KEY nor CLERK_SECRET_KEY is set");
    return null;
  }
  const parties = (process.env.CLERK_AUTHORIZED_PARTIES ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  try {
    const payload = await verifyToken(token, {
      ...(jwtKey ? { jwtKey } : { secretKey: secretKey as string }),
      authorizedParties: parties.length > 0 ? parties : undefined,
    });
    return payload.sub ?? null;
  } catch (error) {
    console.warn("[auth] token verification failed:", (error as Error).message);
    return null;
  }
};
