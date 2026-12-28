import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH } from "./orchestrationV2.ts"; // microcode
import { ThreadLinkedPullRequest } from "./threadPullRequest.ts";
import { ThreadTitleRegeneration } from "./threadTitle.ts";

export function hasOnlyPairedSurrogates(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const nextCodeUnit = value.charCodeAt(index + 1);
      if (index + 1 >= value.length || nextCodeUnit < 0xdc00 || nextCodeUnit > 0xdfff) {
        return false;
      }
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

const ThreadMetadataTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(512)).annotate({
  description: "New concise display title. Required only when action is rename.",
});

const ThreadMetadataInstructions = Schema.NullOr(
  Schema.String.check(Schema.isMaxLength(THREAD_CUSTOM_INSTRUCTIONS_MAX_LENGTH)),
).annotate({
  description:
    "Standing custom instructions for this thread (max 16000 chars). Pass null or empty string to clear. Required when action is set_instructions.",
});

const ThreadMetadataClientRequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(256))
  .check(
    Schema.makeFilter((value) =>
      hasOnlyPairedSurrogates(value)
        ? true
        : "clientRequestId must contain valid paired Unicode surrogates.",
    ),
  )
  .annotate({ description: "Stable idempotency key to reuse when retrying this mutation." });

// microcode: set_instructions lets a thread (self-only) maintain its standing custom instructions.
export const ThreadMetadataMcpAction = Schema.Literals([
  "rename",
  "regenerate_title",
  "set_instructions",
]);
export type ThreadMetadataMcpAction = typeof ThreadMetadataMcpAction.Type;

export const ThreadMetadataMcpUpdateInput = Schema.Struct({
  threadId: Schema.optional(ThreadId),
  action: ThreadMetadataMcpAction,
  title: Schema.optional(ThreadMetadataTitle),
  instructions: Schema.optional(ThreadMetadataInstructions),
  expectedInstructions: Schema.optional(Schema.NullOr(Schema.String)),
  expectedVersion: Schema.optional(NonNegativeInt),
  clientRequestId: Schema.optional(ThreadMetadataClientRequestId),
}).check(
  Schema.makeFilter((input) => {
    if (input.action === "rename") {
      return input.title !== undefined && input.instructions === undefined
        ? true
        : "rename requires title and does not accept instructions.";
    }
    if (input.action === "set_instructions") {
      return input.instructions !== undefined && input.title === undefined
        ? true
        : "set_instructions requires instructions and does not accept title.";
    }
    return input.title === undefined && input.instructions === undefined
      ? true
      : "regenerate_title does not accept title or instructions.";
  }),
);
export type ThreadMetadataMcpUpdateInput = typeof ThreadMetadataMcpUpdateInput.Type;

export const ThreadMetadataMcpUpdateResult = Schema.Struct({
  threadId: ThreadId,
  action: ThreadMetadataMcpAction,
  commandId: CommandId,
  sequence: NonNegativeInt,
  title: Schema.String,
  customInstructions: Schema.optional(Schema.NullOr(Schema.String)), // microcode
  customInstructionsVersion: Schema.optional(NonNegativeInt), // microcode
  titleRegeneration: Schema.NullOr(ThreadTitleRegeneration),
  linkedPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
  updatedAt: IsoDateTime,
});
export type ThreadMetadataMcpUpdateResult = typeof ThreadMetadataMcpUpdateResult.Type;
