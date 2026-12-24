import { useNavigation, type StaticScreenProps } from "@react-navigation/native";

import { ThreadRouteScreen } from "../features/threads/ThreadRouteScreen";

/** One reply thread of a bot, with the conversation's own list and composer. */
export function BotRepliesScreen(
  props: StaticScreenProps<{
    readonly environmentId: string;
    readonly threadId: string;
    readonly replyTo: string;
  }>,
) {
  const navigation = useNavigation();
  return (
    <ThreadRouteScreen
      route={props.route}
      inspectorPresentation={{ page: true, onBack: () => navigation.goBack() }}
    />
  );
}
