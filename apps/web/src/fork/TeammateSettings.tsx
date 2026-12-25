import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { isTeammate } from "@t3tools/shared/fork/teammate";
import { T, useGT } from "gt-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useVisibleThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { openNewTeammate } from "./BotInstructionsDialog";
import { setTeammateMode, teammateModeAtom, useTeammateView } from "./teammateMode";

export function TeammateSettings() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const enabled = useAtomValue(teammateModeAtom);
  const { defaultProjectRef } = useHandleNewThread();
  const id = defaultProjectRef?.environmentId ?? null;
  const canCreate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const supported = useTeammateView(id);
  const teammate = useVisibleThreadShells(enabled).find(({ group }) => isTeammate(group));
  return (
    <SettingsRow
      {...searchableSetting("teammate-view")}
      devicePreference
      description={gt`Show a teammate and its projects on this device. Turn this off to see the same conversations under Bots. Work continues in either view.`}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={setTeammateMode}
          aria-label={gt`Teammate view`}
        />
      }
    >
      {enabled && !teammate ? (
        supported && canCreate ? (
          <Button variant="outline" size="sm" onClick={openNewTeammate}>
            <T>New teammate</T>
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {id === null
              ? gt`Open a project to start a teammate.`
              : !supported
                ? gt`This server needs an update for teammate view.`
                : gt`You need permission to start threads on this server.`}
          </p>
        )
      ) : null}
    </SettingsRow>
  );
}
