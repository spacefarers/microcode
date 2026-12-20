import { describe, expect, it } from "vite-plus/test";

import {
  MACOS_MANAGED_PREFERENCES_PATH,
  managedPolicyPath,
  WINDOWS_POLICY_KEY,
} from "../managedPolicyFile.ts";

// A policy an administrator deployed for T3 Code must never apply to Microcode, and the reverse.
describe("managed policy names", () => {
  it("never shares T3 Code's policy locations", () => {
    expect(managedPolicyPath("linux")).toBe("/etc/microcode/policy.json");
    expect(managedPolicyPath("darwin")).toBe("/Library/Application Support/Microcode/policy.json");
    expect(managedPolicyPath("win32")).toBe("C:\\Program Files\\Microcode\\policy.json");
    expect(WINDOWS_POLICY_KEY).toBe("HKLM\\SOFTWARE\\Policies\\Microcode");
    for (const location of [
      managedPolicyPath("linux"),
      managedPolicyPath("darwin"),
      managedPolicyPath("win32"),
      WINDOWS_POLICY_KEY,
      MACOS_MANAGED_PREFERENCES_PATH,
    ]) {
      expect(location).not.toMatch(/t3code|t3tools/i);
    }
  });
});
