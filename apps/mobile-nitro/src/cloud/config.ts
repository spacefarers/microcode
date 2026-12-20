// microcode: no hardcoded T3 Connect relay or Clerk instance. The relay URL keeps a
// never-resolving `.invalid` origin (RFC 6761) because importers parse it at module load.
export const CLERK_PUBLISHABLE_KEY = "";
export const CLERK_RELAY_JWT_TEMPLATE = "t3-relay";
export const RELAY_URL = "https://relay.invalid";
