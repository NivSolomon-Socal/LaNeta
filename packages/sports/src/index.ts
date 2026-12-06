export { SportsError, type SportsErrorDetails } from "./errors";
export type { SportsBody, SportsFeed, SportsProvider, TopEventsOptions } from "./provider";
export {
  createSportsRegistry,
  parseVendors,
  SportsConfigError,
  type SportsRegistry,
  type SportsRegistryOptions,
} from "./registry";
// Providers
export {
  createSportsServiceClient,
  type SportsServiceClient,
  type SportsServiceClientOptions,
} from "./sports-service/client";
export { createSportsServiceProvider } from "./sports-service/provider";
