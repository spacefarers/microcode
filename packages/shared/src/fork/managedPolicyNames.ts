// microcode: where an administrator deploys Microcode's managed policy. No name is T3 Code's
// (`/etc/t3code`, `T3Code` folders, `HKLM\SOFTWARE\Policies\T3Tools\T3Code`, `t3code.admx`), so a
// T3 Code policy never applies to Microcode and the templates can share a PolicyDefinitions store.
import { PRODUCT_NAME, SERVICE_NAME } from "../productIdentity.ts";

/** The product name with only letters and digits, valid in paths, registry keys and ADMX ids. */
const PRODUCT_KEY = PRODUCT_NAME.replace(/[^A-Za-z0-9]/g, "");

export const MANAGED_POLICY_NAMES = {
  /** Folder under `/Library/Application Support` and `C:\Program Files`. */
  folder: PRODUCT_KEY,
  /** Folder under `/etc` on Linux. */
  linuxDir: SERVICE_NAME,
  /** Machine registry key that Group Policy and Intune write to, relative to HKLM. */
  windowsSubkey: `SOFTWARE\\Policies\\${PRODUCT_KEY}`,
  /** ADMX target namespace; it must be unique in a PolicyDefinitions store. */
  admxNamespace: `${PRODUCT_KEY}.Policies.${PRODUCT_KEY}`,
  admxPrefix: SERVICE_NAME,
  /** ADMX category id, also the stem of its `SUPPORTED_` definition. */
  admxCategory: PRODUCT_KEY,
  /** `<name>.admx` and `<locale>/<name>.adml`. */
  admxFileName: SERVICE_NAME,
} as const;
