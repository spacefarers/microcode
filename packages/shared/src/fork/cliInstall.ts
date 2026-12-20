// microcode: the fork publishes no npm package, so `npx t3` and `npm i -g t3` hints would install
// upstream T3 Code. Hints that install or pin the CLI point at the release mirror's installer.
import { PUBLIC_APP_ORIGIN } from "../productIdentity.ts";

const CLI_INSTALLER_URL = `${PUBLIC_APP_ORIGIN}/install.sh`;

/** The shell line that installs the CLI; `version` pins an exact release (scripts/install.sh). */
export const cliInstallCommand = (version?: string): string =>
  version === undefined
    ? `curl -fsSL ${CLI_INSTALLER_URL} | sh`
    : `curl -fsSL ${CLI_INSTALLER_URL} | T3CODE_VERSION=${version} sh`;
