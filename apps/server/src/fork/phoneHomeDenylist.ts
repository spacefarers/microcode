// microcode: the denylist moved to packages/shared/src/fork/phoneHomeDenylist.ts so the desktop
// main process can enforce it too. This re-export only keeps scripts/fork/check-no-phone-home.ts
// working; delete it once that script imports the shared file.
export * from "../../../../packages/shared/src/fork/phoneHomeDenylist.ts";
