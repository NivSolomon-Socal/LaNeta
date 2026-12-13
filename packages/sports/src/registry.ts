import { SportsError } from "./errors";
import type { SportsFeed, SportsProvider } from "./provider";

/**
 * Maps vendor ids to providers. Vendors come from configuration (see
 * parseVendors), never from code: adding a vendor a provider already serves is
 * a config change.
 */
export interface SportsRegistry {
  readonly vendors: readonly string[];
  readonly defaultVendor: string;
  /** The vendor's provider; the default vendor when none is given. 400 for unknown vendors. */
  provider(vendor?: string | null): SportsProvider;
  /** The vendor's raw-feed capability. 501 when its provider has none. */
  feed(vendor?: string | null): SportsFeed;
}

export interface SportsRegistryOptions {
  vendors: readonly string[];
  /** Defaults to the first vendor. */
  defaultVendor?: string;
  /** Builds the provider for a vendor (called once per vendor, on first use). */
  providerFor: (vendor: string) => SportsProvider;
}

const VENDOR_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export class SportsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SportsConfigError";
  }
}

/** Vendor ids from a comma-separated list: trimmed, lowercased, deduplicated. */
export function parseVendors(raw: string | undefined): string[] {
  const vendors = [...new Set((raw ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean))];
  for (const vendor of vendors) {
    if (!VENDOR_ID.test(vendor)) {
      throw new SportsConfigError(`Invalid vendor id "${vendor}": use lowercase letters, digits, _ or - (max 32)`);
    }
  }
  return vendors;
}

export function createSportsRegistry({ vendors, defaultVendor, providerFor }: SportsRegistryOptions): SportsRegistry {
  if (vendors.length === 0) throw new SportsConfigError("No sports vendors configured");
  const fallback = defaultVendor?.trim().toLowerCase() || vendors[0]!;
  if (!vendors.includes(fallback)) {
    throw new SportsConfigError(`Default vendor "${fallback}" is not one of: ${vendors.join(", ")}`);
  }

  const providers = new Map<string, SportsProvider>();

  function resolve(requested: string | null | undefined): { vendor: string; provider: SportsProvider } {
    const vendor = requested?.trim().toLowerCase() || fallback;
    if (!vendors.includes(vendor)) {
      throw new SportsError(400, `Unknown vendor "${vendor.slice(0, 32)}". Allowed values: ${vendors.join(", ")}`);
    }
    let provider = providers.get(vendor);
    if (!provider) {
      provider = providerFor(vendor);
      providers.set(vendor, provider);
    }
    return { vendor, provider };
  }

  return {
    vendors: [...vendors],
    defaultVendor: fallback,
    provider: (vendor) => resolve(vendor).provider,
    feed(requested) {
      const { vendor, provider } = resolve(requested);
      if (!provider.feed) throw new SportsError(501, `This endpoint is not available for vendor "${vendor}"`);
      return provider.feed;
    },
  };
}
