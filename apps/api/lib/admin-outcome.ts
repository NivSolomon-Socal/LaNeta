type Ctx = { params: Promise<Record<string, string | string[]>> };

/** A route param as a string ("" when missing). */
export async function routeParam(ctx: Ctx, name: string): Promise<string> {
  const value = (await ctx.params)[name];
  return typeof value === "string" ? value : "";
}
