import type { SecretCardItem } from "@t3tools/client-runtime/state/bot-secret-card";
import type { EnvironmentId } from "@t3tools/contracts";

import { SecretRequestCard } from "../components/chat/SecretRequestCard";

/** The forms of open secret cards, for the end of the conversation. */
export function OpenSecretCards(props: {
  environmentId: EnvironmentId;
  cards: readonly SecretCardItem[];
}) {
  return (
    <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 pb-2">
      {props.cards.map((item) => (
        <SecretRequestCard
          key={item.id}
          environmentId={props.environmentId}
          item={item}
          visibility="local"
        />
      ))}
    </div>
  );
}
