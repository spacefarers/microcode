import type { SecretCardItem } from "@t3tools/client-runtime/state/bot-secret-card";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ColorValue } from "react-native";

import { PendingSecretRequestForm } from "../features/threads/SecretRequestCard";

/** The forms of open secret cards, for the end of the conversation. */
export function OpenSecretCards(props: {
  environmentId: EnvironmentId;
  cards: readonly SecretCardItem[];
  iconColor: ColorValue;
}) {
  return props.cards.map((item) => (
    <PendingSecretRequestForm
      key={item.id}
      environmentId={props.environmentId}
      item={item}
      iconColor={props.iconColor}
    />
  ));
}
