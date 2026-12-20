// microcode: Microcode is in neither the App Store nor Google Play, and has no Android build. The
// iPhone app installs through AltStore or SideStore; each link adds the fork's source to that app.
import { iosAddSourceLink } from "@t3tools/shared/fork/releaseMirror";

import { AppleIcon } from "../components/Icons";

export const MOBILE_APP_STORES = [
  { label: "AltStore", store: "AltStore", url: iosAddSourceLink("altstore"), Icon: AppleIcon },
  { label: "SideStore", store: "SideStore", url: iosAddSourceLink("sidestore"), Icon: AppleIcon },
];
