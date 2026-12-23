import {
  AuthOrchestrationOperateScope,
  type BotQuestion,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useEnvironmentScope } from "../state/session";
import { useDismissBotQuestions } from "./botQuestions";

/** Closes the question a message asks, from the end of its "Needs you" line. */
export function DismissBotQuestion(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  question: BotQuestion;
}) {
  const { environmentId, threadId, question } = props;
  const gt = useGT();
  const dismiss = useDismissBotQuestions();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!canOperate) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Dismiss the question: ${{ text: question.text }}`}
      onPress={() => void dismiss(environmentId, threadId, [question.at])}
      hitSlop={12}
      className="ml-auto active:opacity-70"
    >
      <Text className="text-xs text-foreground-muted">{gt`Dismiss`}</Text>
    </Pressable>
  );
}
