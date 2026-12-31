import { ThreadFileScreen } from "../files/ThreadFilesRouteScreen";
import type { ThreadFilePreview } from "./thread-inspector-navigation";

/** The existing file screen, shown in the inspector so the conversation stays put. */
export function ThreadFileInspectorPreviewPane(props: {
  readonly preview: ThreadFilePreview;
  readonly onClose: () => void;
  readonly onBack?: () => void;
  readonly onOpenFile: (preview: ThreadFilePreview) => void;
}) {
  return (
    <ThreadFileScreen
      inspectorPreview={{
        onClose: props.onClose,
        ...(props.onBack ? { onBack: props.onBack } : {}),
        onOpenFile: (file) =>
          props.onOpenFile({
            environmentId: file.environmentId,
            threadId: file.threadId,
            path: file.path,
            ...(file.line === undefined ? {} : { line: file.line }),
            ...(props.preview.returnToFiles ? { returnToFiles: true } : {}),
          }),
      }}
      route={{
        params: {
          environmentId: props.preview.environmentId,
          threadId: props.preview.threadId,
          path: [...props.preview.path],
          ...(props.preview.line === undefined ? {} : { line: props.preview.line }),
        },
      }}
    />
  );
}
