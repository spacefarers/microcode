// Self-hosted Node entrypoint for the relay. Composes the same runtime as src/worker.ts from Node
// boundaries: local Postgres, in-process queues and crons, SQLite hook inboxes, in-memory rate
// limits, and Cloudflare tunnels through an API token. Telemetry export, mobile telemetry
// forwarding, R2 source maps, Cloudflare Email and the T3 Chat link are left out.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Headers from "effect/http/Headers";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer takes a node:http server factory.
import * as NodeHttp from "node:http";

import * as AccountEmails from "../accounts/AccountEmails.ts";
import * as ApnsDeliveries from "../agentActivity/ApnsDeliveries.ts";
import * as ApnsDeliveryQueue from "../agentActivity/ApnsDeliveryQueue.ts";
import * as FcmDeliveryQueueConsumer from "../agentActivity/FcmDeliveryQueueConsumer.ts";
import * as FcmDeliveryQueueSender from "../agentActivity/FcmDeliveryQueueSender.ts";
import * as ClerkHttpClient from "../auth/ClerkHttpClient.ts";
import * as IdentityProvider from "../auth/IdentityProvider.ts";
import * as RelayConfiguration from "../Config.ts";
import * as CloudflareApiPause from "../environments/CloudflareApiPause.ts";
import * as ManagedEndpointReleaseQueue from "../environments/ManagedEndpointReleaseQueue.ts";
import * as MobileTelemetry from "../mobileTelemetry/MobileTelemetry.ts";
import * as RelayRuntime from "../runtime.ts";
import * as Cloudflare from "./cloudflare.ts";
import * as Database from "./database.ts";
import * as RelayEnv from "./env.ts";
import * as HookInbox from "./hookInbox.ts";
import * as OutboundHttp from "./httpClient.ts";
import * as InProcessQueue from "./queues.ts";
import * as RateLimits from "./rateLimits.ts";
import * as Schedule from "./schedule.ts";

// Queue settings follow src/worker.ts. APNs waits 1 s for a batch, not 5 s: an in-process batch
// costs nothing, and the wait is notification latency.
const APNS_QUEUE = {
  name: "apns-delivery",
  batchSize: 10,
  maxWaitMillis: 1_000,
  maxRetries: 5,
  retryDelaySeconds: 30,
  maxConcurrency: 2,
} satisfies InProcessQueue.InProcessQueueOptions;
const FCM_QUEUE = {
  name: "fcm-delivery",
  batchSize: 100,
  maxWaitMillis: 1_000,
  maxRetries: 5,
  retryDelaySeconds: 30,
} satisfies InProcessQueue.InProcessQueueOptions;
const TUNNEL_RELEASE_QUEUE = {
  name: "tunnel-release",
  batchSize: 20,
  maxWaitMillis: 5_000,
  maxRetries: 5,
  retryDelaySeconds: 60,
  maxConcurrency: 3,
} satisfies InProcessQueue.InProcessQueueOptions;

/** /v1/mobile/observe accepts and drops app telemetry: nothing is forwarded anywhere. */
const layerMobileTelemetryDisabled = Layer.succeed(
  MobileTelemetry.MobileTelemetry,
  MobileTelemetry.MobileTelemetry.of({
    handle: Effect.fn("relay.mobile_telemetry.discard")(() =>
      Effect.succeed(HttpServerResponse.empty({ status: 204 })),
    ),
  }),
);

/** Cloudflare Email Sending is not available here; deletion notices are logged, not sent. */
const layerAccountEmailsDisabled = (relayIssuer: string) =>
  AccountEmails.layer({
    from: `noreply@${new URL(relayIssuer).hostname}`,
    send: (message) =>
      Effect.logInfo("Account email is disabled on this relay; not sending", {
        subject: message.subject,
      }),
  });

type QueueSenders =
  | ApnsDeliveryQueue.ApnsDeliveryQueueSender
  | FcmDeliveryQueueSender.FcmDeliveryQueueSender
  | ManagedEndpointReleaseQueue.ManagedEndpointReleaseQueueSender;

const makeLayerRuntime = (
  settings: RelayEnv.NodeRelaySettings,
  layerDb: ReturnType<typeof Database.layer>,
  layerQueues: Layer.Layer<QueueSenders>,
) => {
  const layerBase = Layer.mergeAll(
    layerDb,
    OutboundHttp.layer(),
    RelayConfiguration.layer(settings.relay),
    RelayRuntime.layerWebcrypto,
    NodeServices.layer,
  );
  const layerBoundaries = Layer.mergeAll(
    Cloudflare.layer(settings.cloudflare).pipe(Layer.provide(CloudflareApiPause.layer)),
    HookInbox.layer(settings.dataDir),
    layerAccountEmailsDisabled(settings.relay.relayIssuer),
    layerQueues,
    IdentityProvider.layerClerk.pipe(Layer.provide(ClerkHttpClient.layer)),
  ).pipe(Layer.provideMerge(layerBase));
  return RelayRuntime.layerRelayRuntime.pipe(Layer.provideMerge(layerBoundaries));
};

type RuntimeServices = Layer.Success<ReturnType<typeof makeLayerRuntime>>;

const startQueues = Effect.fn("RelayNode.startQueues")(function* (
  runtime: Deferred.Deferred<Context.Context<RuntimeServices>>,
) {
  const withRuntime = <A, E>(effect: Effect.Effect<A, E, RuntimeServices>) =>
    Effect.flatMap(Deferred.await(runtime), (context) => Effect.provide(effect, context));
  const apns = yield* InProcessQueue.make(APNS_QUEUE, (messages) =>
    withRuntime(
      ApnsDeliveries.ApnsDeliveries.use((deliveries) =>
        deliveries.processBatch(Stream.fromIterable(messages)),
      ),
    ),
  );
  const fcm = yield* InProcessQueue.make(FCM_QUEUE, (messages) =>
    withRuntime(FcmDeliveryQueueConsumer.processBatch(Stream.fromIterable(messages))),
  );
  const tunnelRelease = yield* InProcessQueue.make(TUNNEL_RELEASE_QUEUE, (messages) =>
    withRuntime(ManagedEndpointReleaseQueue.processBatch(Stream.fromIterable(messages))),
  );
  return Layer.mergeAll(
    Layer.succeed(
      ApnsDeliveryQueue.ApnsDeliveryQueueSender,
      ApnsDeliveryQueue.ApnsDeliveryQueueSender.of({ send: apns.send }),
    ),
    Layer.succeed(
      FcmDeliveryQueueSender.FcmDeliveryQueueSender,
      FcmDeliveryQueueSender.FcmDeliveryQueueSender.of({ send: fcm.send }),
    ),
    Layer.succeed(
      ManagedEndpointReleaseQueue.ManagedEndpointReleaseQueueSender,
      ManagedEndpointReleaseQueue.ManagedEndpointReleaseQueueSender.of({
        sendBatch: tunnelRelease.sendBatch,
      }),
    ),
  );
});

// Same schedules as the Worker's cron triggers. The database-health sample is PlanetScale and
// Hyperdrive specific and is left out.
const startCrons = Effect.fn("RelayNode.startCrons")(function* (
  runtime: Context.Context<RuntimeServices>,
) {
  yield* Schedule.everyMinutes(
    "tunnel-reaper",
    1,
    RelayRuntime.runRelayCronTunnelReaper.pipe(Effect.provide(runtime)),
  );
  yield* Schedule.everyMinutes(
    "prune-expired-state",
    5,
    Effect.all(
      [
        RelayRuntime.runRelayCronPrune,
        RelayRuntime.runRelayCronAccountDeletions,
        RelayRuntime.runRelayCronIdleLiveActivities,
      ],
      { concurrency: 5, discard: true },
    ).pipe(Effect.provide(runtime)),
  );
});

// Caddy terminates TLS, so Node sees http://127.0.0.1:8787/... DPoP proofs sign the public URL
// (htu), so requests take their scheme and host from RELAY_PUBLIC_ORIGIN, as on the Worker.
const withPublicOrigin = <E, R>(
  httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  publicOrigin: string,
) => {
  const origin = new URL(publicOrigin);
  const protocol = origin.protocol === "https:" ? "https" : "http";
  return Effect.updateService(httpEffect, HttpServerRequest.HttpServerRequest, (request) =>
    request.modify({ protocol, headers: Headers.set(request.headers, "host", origin.host) }),
  );
};

// Untraced: request fibers inherit the serving fiber's span, and each request must start its own trace.
const serveRelay = Effect.fnUntraced(function* (scope: Scope.Scope) {
  const settings = yield* RelayEnv.loadNodeRelaySettings;
  const layerDb = Database.layer(settings);
  if (settings.migrateOnBoot) {
    yield* Database.runMigrations(settings).pipe(Effect.provide(layerDb));
  }

  const runtimeReady = yield* Deferred.make<Context.Context<RuntimeServices>>();
  const layerQueues = yield* startQueues(runtimeReady);
  const runtime = yield* Layer.buildWithScope(
    makeLayerRuntime(settings, layerDb, layerQueues),
    scope,
  );
  yield* Deferred.succeed(runtimeReady, runtime);
  if (settings.cronEnabled) yield* startCrons(runtime);

  const layerApp = RelayRuntime.layerRelayHttpApp.pipe(
    Layer.provide(Layer.mergeAll(RateLimits.layer, layerMobileTelemetryDisabled)),
    Layer.provide(Layer.succeedContext(runtime)),
  );
  const httpEffect = yield* RelayRuntime.makeRelayHttpEffect(layerApp);
  const server = yield* Layer.buildWithScope(
    NodeHttpServer.layer(() => NodeHttp.createServer(), {
      host: settings.host,
      port: settings.port,
    }),
    scope,
  );
  yield* HttpServer.serveEffect()(
    withPublicOrigin(Effect.provide(httpEffect, runtime), settings.relay.relayIssuer),
  ).pipe(
    // The relay's own request span applies redaction; skip the server's duplicate.
    Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true),
    Effect.provide(server),
  );
  yield* Effect.logInfo("Relay listening", {
    host: settings.host,
    port: settings.port,
    relayIssuer: settings.relay.relayIssuer,
    apns: settings.relay.apns === null ? "disabled" : settings.relay.apns.environment,
    managedTunnels: settings.cloudflare?.baseDomain ?? "disabled",
    clerkWebhook: settings.relay.clerkWebhookSigningSecret === undefined ? "disabled" : "enabled",
  });
  return yield* Effect.never;
});

export const serve = Effect.scope.pipe(Effect.flatMap(serveRelay), Effect.scoped);

export const migrateOnly = Effect.gen(function* () {
  const settings = yield* RelayEnv.loadDatabaseSettings;
  yield* Database.runMigrations(settings).pipe(Effect.provide(Database.layer(settings)));
});

const pem = (label: string, der: ArrayBuffer) => {
  const lines = Base64.encode(new Uint8Array(der)).match(/.{1,64}/gu) ?? [];
  return `-----BEGIN ${label}-----\\n${lines.join("\\n")}\\n-----END ${label}-----`;
};

/** Prints fresh relay signing secrets as env lines (PEM newlines escaped). */
export const keygen = Effect.gen(function* () {
  const subtle = globalThis.crypto.subtle;
  const pair = yield* Effect.promise(
    () =>
      subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>,
  );
  const privateKey = yield* Effect.promise(() => subtle.exportKey("pkcs8", pair.privateKey));
  const publicKey = yield* Effect.promise(() => subtle.exportKey("spki", pair.publicKey));
  const jobSecret = Base64Url.encode(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  yield* Console.log(`RELAY_CLOUD_MINT_PRIVATE_KEY="${pem("PRIVATE KEY", privateKey)}"`);
  yield* Console.log(`RELAY_CLOUD_MINT_PUBLIC_KEY="${pem("PUBLIC KEY", publicKey)}"`);
  yield* Console.log(`RELAY_APNS_DELIVERY_JOB_SIGNING_SECRET=${jobSecret}`);
});

const command = Command.make("microcode-relay", {}, () => serve).pipe(
  Command.withDescription("Run the self-hosted T3 Connect relay."),
  Command.withSubcommands([
    Command.make("migrate", {}, () => migrateOnly).pipe(
      Command.withDescription("Apply Postgres migrations and exit."),
    ),
    Command.make("keygen", {}, () => keygen).pipe(
      Command.withDescription("Print new relay signing secrets for relay.env."),
    ),
  ]),
);

const layerLogging = Layer.unwrap(
  Effect.map(Config.LogLevel("RELAY_LOG_LEVEL").pipe(Config.withDefault("Info")), (level) =>
    Layer.mergeAll(
      Logger.layer([Logger.consoleLogFmt]),
      Layer.succeed(References.MinimumLogLevel, level),
    ),
  ),
);

if (import.meta.main) {
  OutboundHttp.keepBuiltinFetchOnHttp1(process.versions.undici);
  // Clerk's SDK reports usage to Clerk for development instances unless this is set.
  process.env.CLERK_TELEMETRY_DISABLED = "1";
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.mergeAll(layerLogging, NodeServices.layer)),
    NodeRuntime.runMain,
  );
}
