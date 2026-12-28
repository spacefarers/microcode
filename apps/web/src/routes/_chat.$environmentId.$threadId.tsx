import { createFileRoute } from "@tanstack/react-router";

import { subjectFromUrl } from "../fork/teammateState"; // microcode

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  validateSearch: subjectFromUrl, // microcode: the page of a teammate
});
