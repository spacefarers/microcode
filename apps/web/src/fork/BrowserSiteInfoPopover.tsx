import type {
  DesktopPreviewSitePermissionDecision,
  DesktopPreviewSitePermissions,
} from "@t3tools/contracts";
import { Globe, Lock, ShieldAlert, Trash2, X } from "lucide-react";
import { useState } from "react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";

import { previewBridge } from "~/components/preview/previewBridge";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

const PERMISSION_ROWS: ReadonlyArray<{ readonly key: string; readonly label: string | Msg }> = [
  { key: "media:camera", label: msg("Camera") },
  { key: "media:microphone", label: msg("Microphone") },
  { key: "geolocation", label: msg("Location") },
  { key: "clipboard-read", label: msg("Clipboard") },
  { key: "notifications", label: msg("Notifications") },
  { key: "local-network", label: msg("Local network") },
];

type SecurityState = "https" | "local" | "http" | "other";

const classifySecurity = (rawUrl: string): { state: SecurityState; host: string } => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return { state: "https", host: parsed.host };
    if (parsed.protocol === "http:") {
      const host = parsed.hostname;
      const isLocal =
        host === "localhost" ||
        host.endsWith(".localhost") ||
        host === "[::1]" ||
        /^127\.\d+\.\d+\.\d+$/.test(host);
      return { state: isLocal ? "local" : "http", host: parsed.host };
    }
    return { state: "other", host: parsed.host || rawUrl };
  } catch {
    return { state: "other", host: rawUrl };
  }
};

interface Props {
  readonly url: string;
  readonly runtimeTabId: string | null;
  readonly disabled?: boolean;
}

export function BrowserSiteInfoPopover({ url, runtimeTabId, disabled }: Props) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<DesktopPreviewSitePermissions | null>(null);
  const [clearing, setClearing] = useState(false);

  const security = classifySecurity(url);
  if (!url || security.state === "other") return null;

  const refreshPermissions = () => {
    if (!runtimeTabId || !previewBridge?.getSitePermissions) return;
    void previewBridge
      .getSitePermissions(runtimeTabId)
      .then((next) => setInfo(next))
      .catch(() => setInfo(null));
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) refreshPermissions();
  };

  const cyclePermission = (
    key: string,
    current: DesktopPreviewSitePermissionDecision | undefined,
  ) => {
    if (!runtimeTabId || !previewBridge?.setSitePermission) return;
    const next: DesktopPreviewSitePermissionDecision | null =
      current === undefined ? "allow" : current === "allow" ? "block" : null;
    void previewBridge
      .setSitePermission(runtimeTabId, key, next)
      .then((updated) => setInfo(updated))
      .catch(() => undefined);
  };

  const handleRevokeProtocol = (protocol: string) => {
    if (!runtimeTabId || !previewBridge?.revokeExternalProtocol) return;
    void previewBridge
      .revokeExternalProtocol(runtimeTabId, protocol)
      .then((updated) => setInfo(updated))
      .catch(() => undefined);
  };

  const handleClearOrigin = () => {
    if (!runtimeTabId || !previewBridge?.clearOriginData) return;
    setClearing(true);
    void previewBridge
      .clearOriginData(runtimeTabId)
      .then(() => refreshPermissions())
      .catch(() => undefined)
      .finally(() => setClearing(false));
  };

  const tooltipLabel =
    security.state === "https"
      ? gt`Connection is secure · Site settings`
      : security.state === "local"
        ? gt`Local server · Site settings`
        : gt`Not secure (HTTP) · Site settings`;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                type="button"
                disabled={disabled}
                aria-label={tooltipLabel}
              />
            }
          />
        }
        label={tooltipLabel}
      >
        {security.state === "https" ? (
          <Lock className="size-3.5 text-muted-foreground" />
        ) : security.state === "http" ? (
          <ShieldAlert className="size-3.5 text-warning" />
        ) : (
          <Globe className="size-3.5 text-muted-foreground" />
        )}
      </SharedTooltipTrigger>

      <PopoverPopup align="start" width="md" padding="compact" sideOffset={6}>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            {security.state === "https" ? (
              <Lock className="mt-0.5 size-4 shrink-0 text-success" />
            ) : security.state === "http" ? (
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
            ) : (
              <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-foreground">{security.host}</div>
              <div className="text-2xs text-muted-foreground">
                {security.state === "https" ? (
                  <T>Connection is secure (HTTPS)</T>
                ) : security.state === "local" ? (
                  <T>Local loopback connection</T>
                ) : (
                  <T>Connection is not secure (HTTP)</T>
                )}
              </div>
            </div>
          </div>

          {runtimeTabId && previewBridge?.getSitePermissions ? (
            <>
              <Separator />
              <div className="flex flex-col gap-1.5">
                <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
                  <T>Permissions</T>
                </div>
                {PERMISSION_ROWS.map((row) => {
                  const decision = info?.permissions[row.key];
                  return (
                    <div key={row.key} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-foreground">{m(row.label)}</span>
                      <Button
                        variant={
                          decision === "block"
                            ? "ghost-destructive"
                            : decision === "allow"
                              ? "secondary"
                              : "ghost-muted"
                        }
                        size="xs"
                        type="button"
                        onClick={() => cyclePermission(row.key, decision)}
                      >
                        {decision === "allow"
                          ? gt`Allow`
                          : decision === "block"
                            ? gt`Block`
                            : gt`Ask`}
                      </Button>
                    </div>
                  );
                })}
              </div>

              {info && info.externalProtocols.length > 0 ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-1.5">
                    <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
                      <T>Allowed external apps</T>
                    </div>
                    {info.externalProtocols.map((protocol) => (
                      <div
                        key={protocol}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate font-mono text-2xs text-foreground">
                          {protocol}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          type="button"
                          aria-label={gt`Revoke ${{ protocol }}`}
                          onClick={() => handleRevokeProtocol(protocol)}
                        >
                          <X className="size-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}

              {info?.clientCertificateFingerprint ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-0.5 text-2xs text-muted-foreground">
                    <span className="font-medium uppercase tracking-wider">
                      <T>Client certificate</T>
                    </span>
                    <span className="truncate font-mono">{info.clientCertificateFingerprint}</span>
                  </div>
                </>
              ) : null}

              <Separator />
              <Button
                variant="outline"
                size="xs"
                type="button"
                disabled={clearing}
                onClick={handleClearOrigin}
                className="w-full"
              >
                <Trash2 className="size-3" />
                <T>Clear cookies & site data</T>
              </Button>
            </>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
