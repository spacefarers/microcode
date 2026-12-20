import { CLI_COMMAND, PUBLIC_APP_ORIGIN } from "@t3tools/shared/productIdentity";
import { T, Var } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: install the CLI, then run `command`. The installer is shown
 * because the browser showing this is often not the computer being set up.
 */
// microcode: the fork's installer from its own origin. Microcode ships no Windows CLI, so upstream's
// PowerShell installer line is left out.
export function InstallT3Commands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">macOS, Linux</p>
      <CommandBlock command={`curl -fsSL ${PUBLIC_APP_ORIGIN}/install.sh | sh`} />
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>
          Skip the install if you already have{" "}
          <code className="font-mono">
            <Var>{CLI_COMMAND}</Var>
          </code>
          . If{" "}
          <code className="font-mono">
            <Var>{CLI_COMMAND}</Var>
          </code>{" "}
          is not found after installing, add the folder the installer names to your PATH.
        </T>
      </p>
    </div>
  );
}
