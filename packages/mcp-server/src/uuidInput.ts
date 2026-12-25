import { z } from "zod";

/**
 * Input schema for identifiers that the REST routes only accept as a UUID:
 * lowercase, compact (32 hex digits) or hyphenated. Do not use it for fields
 * that may also hold a slug or a name.
 */
export const uuidInputSchema = z
  .string()
  .regex(
    /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
    "Expected a compact or canonical UUID",
  );
