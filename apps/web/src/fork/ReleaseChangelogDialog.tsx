import { useGT } from "gt-react";
import { useState } from "react";

import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { APP_VERSION } from "~/branding";
import type { ReleaseChangelog } from "@t3tools/shared/fork/releaseChangelog";

const STORAGE_KEY = "microcode:release-changelog-seen";

function readChangelog(): ReleaseChangelog {
  const value = import.meta.env.MICROCODE_RELEASE_CHANGELOG as ReleaseChangelog | undefined;
  return (
    value ?? {
      id: APP_VERSION,
      version: APP_VERSION,
      bullets: [],
      remaining: 0,
    }
  );
}

function readSeenId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function shouldShowChangelog(changelog: ReleaseChangelog): boolean {
  if (import.meta.env.DEV || typeof window === "undefined") return false;
  if (!changelog.id || changelog.bullets.length === 0) return false;
  return readSeenId() !== changelog.id;
}

function writeSeenId(id: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode can refuse storage; the popup still dismisses for this session.
  }
}

export function ReleaseChangelogDialog() {
  const gt = useGT();
  const changelog = readChangelog();
  const [open, setOpen] = useState(() => shouldShowChangelog(changelog));

  const dismiss = () => {
    writeSeenId(changelog.id);
    setOpen(false);
  };

  if (!open) return null;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`What's new`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <ul className="list-disc space-y-2 ps-5 text-sm leading-6 text-foreground">
            {changelog.bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
          {changelog.remaining > 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {gt`${{ count: changelog.remaining }} more`}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button data-testid="dismiss-release-changelog" onClick={dismiss}>{gt({
            context: "button, closes the changelog",
          })`Got it`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
