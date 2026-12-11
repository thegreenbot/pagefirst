import { databaseConfigured } from "@/lib/db/client";
import { devMockEnabled } from "./mode";

/**
 * Theme config and presentation stay in memory when dev-mock is on and Postgres
 * is not configured (#263). A configured DATABASE_URL still uses Postgres.
 */
export function devMockMemory(): boolean {
  return devMockEnabled() && !databaseConfigured();
}
