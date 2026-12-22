import {
  type BoardComment,
  type BoardDocument,
  type BoardFrame,
  type BoardOwner,
  type BoardTopicView,
  EMPTY_BOARD_DOCUMENT,
} from "@t3tools/contracts";
import { useRef, useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";

const KEPT_VERSIONS = 5;

/**
 * The Board document, kept in the primary server's settings so every client of that server sees
 * the same canvas. Writes show at once; the server's copy takes over once it has the last one.
 */
export function useBoardStore() {
  const saved = usePrimarySettings((settings) => settings.board) ?? EMPTY_BOARD_DOCUMENT;
  const update = useUpdatePrimarySettings();
  const [pending, setPending] = useState<BoardDocument | null>(null);
  const writes = useRef(0);
  const board = pending ?? saved;
  // The last value written and not yet saved, so changes made before a re-render build on it.
  const unsaved = useRef<BoardDocument | null>(null);

  const change = (next: (current: BoardDocument) => BoardDocument) => {
    const value = next(unsaved.current ?? board);
    unsaved.current = value;
    setPending(value);
    const write = ++writes.current;
    const settle = () => {
      if (write !== writes.current) return;
      unsaved.current = null;
      setPending(null);
    };
    update({ board: value }, { onSaved: settle, onFailed: settle });
  };

  return {
    board,
    addTopic: (title: string, owner: BoardOwner, frame: BoardFrame) =>
      change((current) => ({
        ...current,
        topics: [...current.topics, { id: randomUUID(), title, owner, frame, versions: [] }],
      })),
    removeTopic: (topicId: string) =>
      change((current) => ({
        ...current,
        topics: current.topics.filter((topic) => topic.id !== topicId),
        comments: current.comments.filter((comment) => comment.topicId !== topicId),
      })),
    move: (id: string, frame: BoardFrame) =>
      change((current) => ({
        ...current,
        topics: current.topics.map((topic) => (topic.id === id ? { ...topic, frame } : topic)),
        comments: current.comments.map((comment) =>
          comment.id === id ? { ...comment, frame } : comment,
        ),
      })),
    addComment: (comment: Omit<BoardComment, "id" | "askedAt">) =>
      change((current) => ({
        ...current,
        comments: [
          ...current.comments,
          { ...comment, id: randomUUID(), askedAt: new Date().toISOString() },
        ],
      })),
    /** The card leaves the Board; the answer stays in the bot's thread. */
    dismissComment: (commentId: string) =>
      change((current) => ({
        ...current,
        comments: current.comments.filter((comment) => comment.id !== commentId),
      })),
    /** The answer becomes its topic's next version; the card stays where it is. */
    saveComment: (commentId: string, view: BoardTopicView) =>
      change((current) => {
        const comment = current.comments.find((candidate) => candidate.id === commentId);
        if (!comment?.topicId) return current;
        const savedAt = new Date().toISOString();
        return {
          ...current,
          topics: current.topics.map((topic) =>
            topic.id === comment.topicId
              ? { ...topic, versions: [...topic.versions, { view, savedAt }].slice(-KEPT_VERSIONS) }
              : topic,
          ),
          comments: current.comments.map((candidate) =>
            candidate.id === commentId ? { ...candidate, savedAt } : candidate,
          ),
        };
      }),
    setDesk: (desk: BoardOwner | null) => change((current) => ({ ...current, desk })),
  };
}

export type BoardStore = ReturnType<typeof useBoardStore>;
