// microcode: self-hosted Node relay. Every setting the Worker got from Alchemy bindings comes from
// the environment here; see infra/relay/deploy/relay.env.example for the documented list.
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as RelayConfiguration from "../Config.ts";

export class RelayEnvError extends Schema.TaggedError<RelayEnvError>()("RelayEnvError", {
  message: Schema.String,
}) {}

const nonBlank = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** `NAME`, or the contents of the file named by `NAME_FILE` (for multi-line PEM keys under systemd). */
export const optionalSecret = Effect.fn("RelayEnv.optionalSecret")(function* (name: string) {
  const direct = yield* Config.option(Config.Redacted(name));
  if (Option.isSome(direct) && nonBlank(Redacted.value(direct.value))) {
    return Option.some(Redacted.make(Redacted.value(direct.value).trim()));
  }
  const file = nonBlank(Option.getOrUndefined(yield* Config.option(Config.String(`${name}_FILE`))));
  if (file === undefined) return Option.none<Redacted.Redacted<string>>();
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs
    .readFileString(file)
    .pipe(
      Effect.mapError(
        (cause) => new RelayEnvError({ message: `Cannot read ${name}_FILE (${file}): ${cause}` }),
      ),
    );
  return nonBlank(text) === undefined
    ? Option.none<Redacted.Redacted<string>>()
    : Option.some(Redacted.make(text.trim()));
});

const requiredSecret = Effect.fn("RelayEnv.requiredSecret")(function* (name: string) {
  const value = yield* optionalSecret(name);
  if (Option.isNone(value)) {
    return yield* new RelayEnvError({ message: `${name} (or ${name}_FILE) is required` });
  }
  return value.value;
});

const optionalString = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map((value) => nonBlank(Option.getOrUndefined(value))),
  );

const normalizeDomain = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/gu, "");

export interface CloudflareTunnelSettings {
  readonly accountId: string;
  readonly apiToken: Redacted.Redacted<string>;
  readonly zoneId: string;
  readonly baseDomain: string;
  readonly namespace: string;
}

/** Managed tunnels are on only when every Cloudflare setting is present; a partial set is an error. */
const loadCloudflareTunnels = Effect.gen(function* () {
  const accountId = yield* optionalString("CLOUDFLARE_ACCOUNT_ID");
  const apiToken = yield* optionalSecret("CLOUDFLARE_API_TOKEN");
  const zoneId = yield* optionalString("CLOUDFLARE_ZONE_ID");
  const zoneName = yield* optionalString("CLOUDFLARE_ZONE_NAME");
  const baseDomainSetting = yield* optionalString("RELAY_TUNNEL_BASE_DOMAIN");
  const namespace = (yield* optionalString("RELAY_TUNNEL_NAMESPACE")) ?? "microcode";
  const present = {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: Option.getOrUndefined(apiToken),
    CLOUDFLARE_ZONE_ID: zoneId,
    "RELAY_TUNNEL_BASE_DOMAIN or CLOUDFLARE_ZONE_NAME": baseDomainSetting ?? zoneName,
  };
  const missing = Object.entries(present)
    .filter(([, value]) => value === undefined)
    .map(([key]) => key);
  if (missing.length === Object.keys(present).length) return undefined;
  if (missing.length > 0) {
    return yield* new RelayEnvError({
      message: `Managed tunnels are partly configured; also set ${missing.join(", ")}`,
    });
  }
  const baseDomain = normalizeDomain(baseDomainSetting ?? zoneName ?? "");
  if (zoneName !== undefined) {
    const zone = normalizeDomain(zoneName);
    if (baseDomain !== zone && !baseDomain.endsWith(`.${zone}`)) {
      return yield* new RelayEnvError({
        message: `RELAY_TUNNEL_BASE_DOMAIN (${baseDomain}) is not inside CLOUDFLARE_ZONE_NAME (${zone})`,
      });
    }
    if (baseDomain !== zone) {
      // Hostnames are `<namespace>-<hash>.<base domain>`; Universal SSL only covers `*.<zone>`.
      yield* Effect.logWarning(
        "Managed tunnel hostnames sit two levels below the zone; Cloudflare Universal SSL does not cover them without Advanced Certificate Manager",
        { baseDomain, zone },
      );
    }
  }
  return {
    accountId: accountId ?? "",
    apiToken: Option.getOrThrow(apiToken),
    zoneId: zoneId ?? "",
    baseDomain,
    namespace,
  } satisfies CloudflareTunnelSettings;
});

/** APNs is optional: unset credentials boot the relay with iOS push disabled. */
const loadApns = Effect.gen(function* () {
  const enabled = yield* Config.Boolean("APNS_ENABLED").pipe(Config.withDefault(true));
  if (!enabled) return null;
  const teamId = yield* optionalString("APNS_TEAM_ID");
  const keyId = yield* optionalString("APNS_KEY_ID");
  const privateKey = yield* optionalSecret("APNS_PRIVATE_KEY");
  const present = {
    APNS_TEAM_ID: teamId,
    APNS_KEY_ID: keyId,
    APNS_PRIVATE_KEY: Option.getOrUndefined(privateKey),
  };
  const missing = Object.entries(present)
    .filter(([, value]) => value === undefined)
    .map(([key]) => key);
  if (missing.length === Object.keys(present).length) return null;
  if (missing.length > 0) {
    return yield* new RelayEnvError({
      message: `APNs is partly configured; also set ${missing.join(", ")} or set APNS_ENABLED=false`,
    });
  }
  return {
    teamId: teamId ?? "",
    keyId: keyId ?? "",
    privateKey: Option.getOrThrow(privateKey),
    bundleId: (yield* optionalString("APNS_BUNDLE_ID")) ?? "com.spacefarers.microcode",
    environment: yield* Config.schema(RelayConfiguration.ApnsEnvironment, "APNS_ENVIRONMENT").pipe(
      Config.withDefault("production" as const),
    ),
  } satisfies RelayConfiguration.ApnsCredentials;
});

export interface NodeRelaySettings {
  readonly host: string;
  readonly port: number;
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly databasePoolMax: number;
  readonly migrateOnBoot: boolean;
  readonly migrationsDir: string | undefined;
  readonly dataDir: string;
  readonly cronEnabled: boolean;
  readonly cloudflare: CloudflareTunnelSettings | undefined;
  readonly relay: RelayConfiguration.RelayConfiguration["Service"];
}

export const loadDatabaseSettings = Effect.gen(function* () {
  return {
    databaseUrl: yield* requiredSecret("DATABASE_URL"),
    databasePoolMax: yield* Config.Int("DATABASE_POOL_MAX").pipe(Config.withDefault(10)),
    migrationsDir: yield* optionalString("RELAY_MIGRATIONS_DIR"),
  };
});

export const loadNodeRelaySettings = Effect.gen(function* () {
  const publicOrigin = yield* Config.URL("RELAY_PUBLIC_ORIGIN");
  if (publicOrigin.protocol !== "https:" && publicOrigin.hostname !== "localhost") {
    yield* Effect.logWarning("RELAY_PUBLIC_ORIGIN is not https; clients require an HTTPS relay", {
      origin: publicOrigin.origin,
    });
  }
  const cloudflare = yield* loadCloudflareTunnels;
  const legacyTunnelGraceMinutes = Option.getOrUndefined(
    yield* RelayConfiguration.legacyTunnelGraceMinutesConfig,
  );
  const clerkWebhookSigningSecret = Option.getOrUndefined(
    yield* optionalSecret("CLERK_WEBHOOK_SIGNING_SECRET"),
  );
  const apnsDeliveryJobSigningSecret = yield* requiredSecret(
    "RELAY_APNS_DELIVERY_JOB_SIGNING_SECRET",
  );
  const relay = RelayConfiguration.RelayConfiguration.of({
    relayIssuer: publicOrigin.origin,
    apns: yield* loadApns,
    // FCM (Android) is off in this build.
    apnsDeliveryJobSigningSecret,
    clerkSecretKey: yield* requiredSecret("CLERK_SECRET_KEY"),
    clerkPublishableKey: yield* Config.NonEmptyString("CLERK_PUBLISHABLE_KEY"),
    clerkJwtAudience: yield* Config.NonEmptyString("CLERK_JWT_AUDIENCE").pipe(
      Config.withDefault("t3-code-relay"),
    ),
    ...(clerkWebhookSigningSecret ? { clerkWebhookSigningSecret } : {}),
    cloudMintPrivateKey: yield* requiredSecret("RELAY_CLOUD_MINT_PRIVATE_KEY"),
    cloudMintPublicKey: Redacted.value(yield* requiredSecret("RELAY_CLOUD_MINT_PUBLIC_KEY")),
    managedEndpointBaseDomain: cloudflare?.baseDomain,
    managedEndpointNamespace: cloudflare?.namespace,
    managedEndpointCleanupMode: yield* RelayConfiguration.managedEndpointCleanupModeConfig,
    legacyManagedEndpointCleanupMode:
      yield* RelayConfiguration.legacyManagedEndpointCleanupModeConfig,
    ...(legacyTunnelGraceMinutes === undefined ? {} : { legacyTunnelGraceMinutes }),
    // Derived, so an existing host needs no new secret; a changed key only empties the cache.
    managedEndpointConnectorTokenKey: Redacted.make(
      `connector-token-key:${Redacted.value(apnsDeliveryJobSigningSecret)}`,
    ),
    // The T3 Chat plan link is disabled in this build.
  });
  const database = yield* loadDatabaseSettings;
  return {
    host: (yield* optionalString("RELAY_HOST")) ?? "127.0.0.1",
    port: yield* Config.Port("RELAY_PORT").pipe(Config.withDefault(8787)),
    ...database,
    migrateOnBoot: yield* Config.Boolean("RELAY_MIGRATE_ON_BOOT").pipe(Config.withDefault(true)),
    dataDir: (yield* optionalString("RELAY_DATA_DIR")) ?? "/var/lib/microcode-relay",
    cronEnabled: yield* Config.Boolean("RELAY_CRON_ENABLED").pipe(Config.withDefault(true)),
    cloudflare,
    relay,
  } satisfies NodeRelaySettings;
});
