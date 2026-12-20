// The production icon, as GitHub shows the T3 Code app, whatever this build's channel.
// microcode: Microcode's icon (BRAND_ASSET_PATHS.productionWebAppleTouchIconPng; a static import needs a literal).
import appIconUrl from "../../../../assets/microcode/prod/web-apple-touch-180.png";

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
