import Foundation

/// Mirrors `apps/mobile/src/features/threads/thread-inspector-navigation.ts`.
/// Opening Agents, Files, Git, or a file preview must keep the current chats.
public enum InspectorNavigation {
  public static func agentsOpenPlan(sideChatOpen: Bool) -> String {
    sideChatOpen ? "overlay" : "pane"
  }

  public static func filesOrGitKeepsSideChat(sideChatOpen: Bool) -> Bool {
    sideChatOpen
  }

  public static func fileOpensInInspector(inspectorFits: Bool, routeIsThread: Bool) -> Bool {
    inspectorFits && routeIsThread
  }

  public static func filePreviewKeepsSideChat(sideChatOpen: Bool) -> Bool {
    sideChatOpen
  }

  public static func compactPushesTool() -> Bool { true }

  /// iPad split columns. Side chat shares the content column, so the unused
  /// inspector chooser is hidden until a tool opens. Both chats plus a tool
  /// hide the thread list so the transcripts stay readable.
  public static func splitColumnPlan(sideChatOpen: Bool, inspectorOpen: Bool) -> String {
    if sideChatOpen && inspectorOpen { return "chatsAndTool" }
    if sideChatOpen { return "chats" }
    return "all"
  }
}
