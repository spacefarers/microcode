import Foundation

/// Decodes compact shell rows and interned id tables. Unknown fields stay put.
public enum CompactWire {
  public static func expandShellStreamItem(_ value: Any) -> Any {
    guard var item = value as? [String: Any] else { return value }
    if let ids = item["ids"] as? [Any] {
      expandIds(in: &item, ids: ids, containerKey: item["kind"] as? String == "snapshot" ? "snapshot" : nil)
    }
    let compact = item["compactShell"] != nil
    if compact {
      if var snapshot = item["snapshot"] as? [String: Any] {
        expandSnapshot(&snapshot)
        item["snapshot"] = snapshot
      }
      if var thread = item["thread"] as? [String: Any] {
        expandThread(&thread)
        item["thread"] = thread
      }
      if var project = item["project"] as? [String: Any] {
        expandProject(&project)
        item["project"] = project
      }
    }
    return item
  }

  public static func expandShellSnapshot(_ value: Any) -> Any {
    guard var snapshot = value as? [String: Any] else { return value }
    if let ids = snapshot["ids"] as? [Any] {
      expandIds(in: &snapshot, ids: ids, containerKey: nil)
    }
    if snapshot["compactShell"] != nil {
      expandSnapshot(&snapshot)
    }
    return snapshot
  }

  public static func expandThreadSnapshot(_ value: Any) -> Any {
    guard var snapshot = value as? [String: Any] else { return value }
    if let ids = snapshot["ids"] as? [Any] {
      expandIds(in: &snapshot, ids: ids, containerKey: "projection")
    }
    return snapshot
  }

  public static func expandThreadStreamItem(_ value: Any) -> Any {
    guard var item = value as? [String: Any] else { return value }
    if item["kind"] as? String == "snapshot", let ids = item["ids"] as? [Any] {
      expandIds(in: &item, ids: ids, containerKey: "projection")
    }
    return item
  }

  private static func expandSnapshot(_ snapshot: inout [String: Any]) {
    if var projects = snapshot["projects"] as? [[String: Any]] {
      for index in projects.indices { expandProject(&projects[index]) }
      snapshot["projects"] = projects
    }
    for key in ["threads", "archivedThreads"] {
      if var threads = snapshot[key] as? [[String: Any]] {
        for index in threads.indices { expandThread(&threads[index]) }
        snapshot[key] = threads
      }
    }
  }

  static func expandThread(_ row: inout [String: Any]) {
    let nullKeys = [
      "branch", "worktreePath", "forkedFrom", "activeProviderThreadId", "latestRunId",
      "latestRunRequestedAt", "latestRunStartedAt", "latestRunCompletedAt", "activeRunId",
      "activityRunStartedAt", "activityRunStatus", "lastError", "lastErrorClass", "lastErrorCode",
      "usageLimitResetAt", "latestVisibleMessage", "latestUserMessageAt",
      "latestUserAuthoredMessageAt", "goal", "archivedAt", "settledOverride", "settledAt",
      "unsettledAt", "snoozedUntil", "snoozedAt", "limitRecovery", "pinnedAt", "autoSettleDisabledAt",
      "pinOrderKey", "lastVisitedAt", "opens", "titleRegeneration", "lastTitleRegeneration", "deletedAt",
    ]
    for key in nullKeys where row[key] == nil { row[key] = NSNull() }
    let defaults: [(String, Any)] = [
      ("createdBy", "user"),
      ("creationSource", "web"),
      ("runtimeMode", "full-access"),
      ("interactionMode", "default"),
      ("latestRunStopRequested", false),
      ("latestRunBackgroundWake", false),
      ("latestRunQuiet", false),
      ("blockedOnThreadWait", false),
      ("status", "idle"),
      ("pendingGuestMessageCount", 0),
      ("hasActionableProposedPlan", false),
      ("itemCount", 0),
    ]
    for (key, fallback) in defaults where row[key] == nil { row[key] = fallback }
    for key in ["pendingBackgroundTasks", "providerInstanceHistory"] where row[key] == nil {
      row[key] = [Any]()
    }
    if row["providerInstanceId"] == nil, let model = row["modelSelection"] as? [String: Any] {
      row["providerInstanceId"] = model["instanceId"]
    }
    if row["visibleItemCount"] == nil { row["visibleItemCount"] = row["itemCount"] ?? 0 }
    if row["updatedAt"] == nil { row["updatedAt"] = row["settledAt"] ?? row["createdAt"] }
    if row["lineage"] == nil {
      row["lineage"] = [
        "rootThreadId": row["id"] as Any,
        "parentThreadId": NSNull(),
        "relationshipToParent": NSNull(),
        "depth": 0,
        "sideChat": false,
      ]
    } else if var lineage = row["lineage"] as? [String: Any] {
      if lineage["sideChat"] == nil { lineage["sideChat"] = false }
      row["lineage"] = lineage
    }
  }

  static func expandProject(_ row: inout [String: Any]) {
    if row["defaultModelSelection"] == nil { row["defaultModelSelection"] = NSNull() }
    if row["scripts"] == nil { row["scripts"] = [Any]() }
    if row["updatedAt"] == nil { row["updatedAt"] = row["createdAt"] }
  }

  private static func expandIds(in container: inout [String: Any], ids: [Any], containerKey: String?) {
    if let containerKey, var nested = container[containerKey] as? [String: Any] {
      expandIds(in: &nested, ids: ids, containerKey: nil)
      container[containerKey] = nested
      return
    }
    for (key, value) in container {
      if let array = value as? [Any] {
        container[key] = array.map { record -> Any in
          guard var object = record as? [String: Any] else { return record }
          expandRecordIds(&object, ids: ids)
          return object
        }
      } else if var object = value as? [String: Any] {
        expandRecordIds(&object, ids: ids)
        container[key] = object
      }
    }
  }

  private static func expandRecordIds(_ record: inout [String: Any], ids: [Any]) {
    for (key, value) in record {
      if isIdKey(key), let index = intIndex(value), ids.indices.contains(index) {
        record[key] = ids[index]
      } else if isIdListKey(key), var list = value as? [Any] {
        for i in list.indices {
          if let index = intIndex(list[i]), ids.indices.contains(index) {
            list[i] = ids[index]
          }
        }
        record[key] = list
      } else if (key == "item" || key == "pendingRuntimeRequest"), var nested = value as? [String: Any] {
        expandRecordIds(&nested, ids: ids)
        record[key] = nested
      }
    }
  }

  private static func isIdKey(_ key: String) -> Bool { key == "id" || key.hasSuffix("Id") }
  private static func isIdListKey(_ key: String) -> Bool { key.hasSuffix("Ids") }

  private static func intIndex(_ value: Any) -> Int? {
    if let value = value as? Int { return value }
    if let value = value as? Double { return Int(value) }
    if let value = value as? NSNumber { return value.intValue }
    return nil
  }
}
