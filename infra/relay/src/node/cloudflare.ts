// Managed tunnels on Node: the same Alchemy tunnel and DNS clients the Worker binds, authorized
// with an API token from the environment instead of a token Alchemy mints at deploy time.
import * as Cloudflare from "@alchemy.run/cloudflare";
import { apiTokenCredentials, Credentials } from "@distilled.cloud/cloudflare/Credentials";
import * as zeroTrust from "@distilled.cloud/cloudflare/zero-trust";
import type * as Alchemy from "alchemy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ManagedEndpointProvider from "../environments/ManagedEndpointProvider.ts";
import type * as ManagedTunnelBinding from "../environments/ManagedTunnelBinding.ts";
import type { CloudflareTunnelSettings } from "./env.ts";

class ManagedTunnelsNotConfigured extends Schema.TaggedError<ManagedTunnelsNotConfigured>()(
  "ManagedTunnelsNotConfigured",
  {},
) {
  override get message(): string {
    return "Managed tunnels are not configured on this relay (set the CLOUDFLARE_* variables)";
  }
}

// The relay's Cloudflare gate provides this to every call; the token-authorized clients below
// never read it.
const nodeRuntimeContext: Alchemy.BaseRuntimeContext = {
  Type: "microcode.NodeRelay",
  id: "microcode-relay",
  env: {},
  get: () => Effect.undefined,
  set: (id) => Effect.succeed(id),
};

const makeClients = (settings: CloudflareTunnelSettings, httpClient: HttpClient.HttpClient) => {
  const context = Context.make(HttpClient.HttpClient, httpClient).pipe(
    Context.add(
      Credentials,
      Effect.succeed(
        apiTokenCredentials({ apiToken: settings.apiToken, accountId: settings.accountId }),
      ),
    ),
  );
  const authorize = <A, E>(effect: Effect.Effect<A, E, Credentials | HttpClient.HttpClient>) =>
    effect.pipe(Effect.provideContext(context));
  const auth: Cloudflare.Tunnel.TunnelAuth = {
    authorize,
    accountId: Effect.succeed(settings.accountId),
  };
  // Mirrors ManagedTunnelBinding's client: Alchemy's read-write client plus `disconnect`.
  const tunnelClient: ManagedTunnelBinding.ManagedTunnelClient = {
    ...Cloudflare.Tunnel.readWriteClient(auth),
    disconnect: Effect.fn("Cloudflare.Tunnel.disconnect")(function* (
      tunnelId: string,
      tunnelSecret: string,
    ) {
      const accountId = settings.accountId;
      yield* authorize(zeroTrust.patchTunnelCloudflared({ accountId, tunnelId, tunnelSecret }));
      yield* authorize(zeroTrust.deleteTunnelCloudflaredConnection({ accountId, tunnelId }));
    }),
  };
  const dnsClient = Cloudflare.DNS.dnsReadWriteClient(
    { authorize },
    Effect.succeed(settings.zoneId),
  );
  return { tunnelClient, dnsClient };
};

const unconfiguredTunnelClient = (
  operation: ManagedEndpointProvider.ManagedEndpointTunnelClientError["operation"],
) =>
  Effect.fail(
    new ManagedEndpointProvider.ManagedEndpointTunnelClientError({
      operation,
      cause: new ManagedTunnelsNotConfigured(),
    }),
  );

const unconfiguredDnsClient = (
  operation: ManagedEndpointProvider.ManagedEndpointDnsClientError["operation"],
) =>
  Effect.fail(
    new ManagedEndpointProvider.ManagedEndpointDnsClientError({
      operation,
      cause: new ManagedTunnelsNotConfigured(),
    }),
  );

/** Without Cloudflare settings the provider reports `ManagedEndpointProvisioningNotConfigured` first; these never run. */
const layerUnconfigured = Layer.mergeAll(
  ManagedEndpointProvider.layerTunnelClient({
    get: () => unconfiguredTunnelClient("get"),
    list: () => unconfiguredTunnelClient("list"),
    create: () => unconfiguredTunnelClient("create"),
    putConfiguration: () => unconfiguredTunnelClient("put-configuration"),
    getConfiguration: () => unconfiguredTunnelClient("get-configuration"),
    getToken: () => unconfiguredTunnelClient("get-token"),
    delete: () => unconfiguredTunnelClient("delete"),
    disconnect: () => unconfiguredTunnelClient("disconnect"),
  }),
  ManagedEndpointProvider.layerDnsClient({
    listRecords: () => unconfiguredDnsClient("list-records"),
    createRecord: () => unconfiguredDnsClient("create-record"),
    updateRecord: () => unconfiguredDnsClient("update-record"),
    deleteRecord: () => unconfiguredDnsClient("delete-record"),
  }),
);

/** Provides `ManagedEndpointTunnelClient` and `ManagedEndpointDnsClient`. */
export const layer = (settings: CloudflareTunnelSettings | undefined) =>
  settings === undefined
    ? layerUnconfigured
    : Layer.unwrap(
        Effect.gen(function* () {
          const httpClient = yield* HttpClient.HttpClient;
          const { tunnelClient, dnsClient } = makeClients(settings, httpClient);
          return ManagedEndpointProvider.layerCloudflareClients(
            tunnelClient,
            dnsClient,
            nodeRuntimeContext,
          );
        }),
      );
