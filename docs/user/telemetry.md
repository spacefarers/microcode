# Telemetry and diagnostics

<!-- microcode: Microcode removes upstream telemetry; this page replaces T3 Code's. -->

Microcode sends no telemetry. There are no product usage events, crash reports, relay connection traces, or agent feedback reports, and no setting turns them on.

- **Product analytics** are removed from the server. Nothing is sent to T3, PostHog, or any other analytics service.
- **Crash reports and connection traces** are off in every app, and their switches are hidden.
- **Agent feedback** is off by default. If you turn it on, reports stay in the local database (`microcode feedback list`) and are never sent.
- **Link icons** in chat show a generic icon instead of asking Google's favicon service for each site.
- **Update checks** never ask npm or upstream's GitHub releases about T3 Code.

The server also blocks requests to these upstream endpoints at runtime and logs a `[microcode] egress guard blocked …` line if anything tries.

Requests you start still go where you send them: your providers (OpenAI, Anthropic, and others), tool downloads, and the model list, which refreshes from upstream's public repository while **Check for provider updates** is on.

## Export diagnostics to your own OpenTelemetry collector

You can send the server's own traces, metrics, and logs to a collector you run. Nothing is exported until you set an endpoint.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. Saved endpoints are sent without headers. For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`. Use `T3CODE_OTLP_PROTOCOL=http/protobuf` for protobuf. Hosted Axiom endpoints are blocked; point the export at your own collector.
