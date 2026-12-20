// microcode: Microcode is in neither the App Store nor Google Play, and has no Android build. The
// iPhone app installs through AltStore or SideStore; each link adds the fork's source to that app.
import { IOS_ALTSTORE_SOURCE_URL } from "@t3tools/shared/fork/releaseMirror";

import { AppleIcon } from "../components/Icons";

const addSourceLink = (scheme: string) =>
  `${scheme}://source?url=${encodeURIComponent(IOS_ALTSTORE_SOURCE_URL)}`;

export const MOBILE_APP_STORES = [
  { label: "AltStore", store: "AltStore", url: addSourceLink("altstore"), Icon: AppleIcon },
  { label: "SideStore", store: "SideStore", url: addSourceLink("sidestore"), Icon: AppleIcon },
];
