import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useHideTestFilesPreference() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const hideTestFiles =
    AsyncResult.isSuccess(preferences) && preferences.value.reviewHideTestFiles === true;
  return {
    hideTestFiles,
    toggle: () => {
      void savePreferences({ reviewHideTestFiles: !hideTestFiles });
    },
    showAll: () => {
      void savePreferences({ reviewHideTestFiles: false });
    },
  };
}
