import Foundation

public enum RpcRequestID: Hashable, Sendable, Codable {
  case string(String)
  case number(Int)

  public var jsonValue: Any {
    switch self {
    case .string(let value): return value
    case .number(let value): return value
    }
  }

  public static func parse(_ value: Any?) -> RpcRequestID? {
    if let value = value as? String { return .string(value) }
    if let value = value as? Int { return .number(value) }
    if let value = value as? Double { return .number(Int(value)) }
    if let value = value as? NSNumber { return .number(value.intValue) }
    return nil
  }
}

public enum RpcMessage: Equatable, Sendable {
  case request(id: RpcRequestID, tag: String, payload: Data, headers: [(String, String)])
  case ack(requestId: RpcRequestID)
  case interrupt(requestId: RpcRequestID)
  case ping
  case pong
  case eof
  case chunk(requestId: RpcRequestID, valuesJSON: Data)
  case exitSuccess(requestId: RpcRequestID, valueJSON: Data)
  case exitFailure(requestId: RpcRequestID, causeJSON: Data)
  case defect(Data)
  case unknown(String)

  public static func == (lhs: RpcMessage, rhs: RpcMessage) -> Bool {
    switch (lhs, rhs) {
    case (.ping, .ping), (.pong, .pong), (.eof, .eof):
      return true
    case (.ack(let a), .ack(let b)), (.interrupt(let a), .interrupt(let b)):
      return a == b
    case (.chunk(let a, let av), .chunk(let b, let bv)):
      return a == b && av == bv
    case (.exitSuccess(let a, let av), .exitSuccess(let b, let bv)):
      return a == b && av == bv
    case (.exitFailure(let a, let av), .exitFailure(let b, let bv)):
      return a == b && av == bv
    case (.unknown(let a), .unknown(let b)):
      return a == b
    default:
      return false
    }
  }
}

public enum RpcCodec {
  public static func encodeRequest(
    id: RpcRequestID,
    tag: String,
    payload: [String: Any],
    headers: [(String, String)] = []
  ) throws -> String {
    let object: [String: Any] = [
      "_tag": "Request",
      "id": id.jsonValue,
      "tag": tag,
      "payload": payload,
      "headers": headers.map { [$0.0, $0.1] },
    ]
    return String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8) ?? "{}"
  }

  public static func encodeAck(_ requestId: RpcRequestID) -> String {
    #"{"_tag":"Ack","requestId":\#(jsonLiteral(requestId))}"#
  }

  public static func encodePing() -> String { #"{"_tag":"Ping"}"# }
  public static func encodePong() -> String { #"{"_tag":"Pong"}"# }

  public static func decode(_ text: String) throws -> [RpcMessage] {
    let data = Data(text.utf8)
    let json = try JSONSerialization.jsonObject(with: data)
    let items: [Any] = (json as? [Any]) ?? [json]
    return try items.map(decodeOne)
  }

  private static func decodeOne(_ value: Any) throws -> RpcMessage {
    guard let object = value as? [String: Any], let tag = object["_tag"] as? String else {
      throw MicrocodeError.decode("RPC frame is missing _tag.")
    }
    switch tag {
    case "Ping": return .ping
    case "Pong": return .pong
    case "Eof": return .eof
    case "Ack":
      guard let id = RpcRequestID.parse(object["requestId"]) else {
        throw MicrocodeError.decode("Ack is missing requestId.")
      }
      return .ack(requestId: id)
    case "Interrupt":
      guard let id = RpcRequestID.parse(object["requestId"]) else {
        throw MicrocodeError.decode("Interrupt is missing requestId.")
      }
      return .interrupt(requestId: id)
    case "Request":
      guard let id = RpcRequestID.parse(object["id"]), let method = object["tag"] as? String else {
        throw MicrocodeError.decode("Request is missing id or tag.")
      }
      let payload = try JSONSerialization.data(withJSONObject: object["payload"] ?? [:])
      return .request(id: id, tag: method, payload: payload, headers: [])
    case "Chunk":
      guard let id = RpcRequestID.parse(object["requestId"]) else {
        throw MicrocodeError.decode("Chunk is missing requestId.")
      }
      let values = object["values"] ?? []
      return .chunk(requestId: id, valuesJSON: try JSONSerialization.data(withJSONObject: values))
    case "Exit":
      guard let id = RpcRequestID.parse(object["requestId"]), let exit = object["exit"] as? [String: Any],
        let exitTag = exit["_tag"] as? String
      else {
        throw MicrocodeError.decode("Exit is missing requestId or exit.")
      }
      if exitTag == "Success" {
        let value = exit["value"] ?? NSNull()
        return .exitSuccess(requestId: id, valueJSON: try JSONSerialization.data(withJSONObject: value))
      }
      return .exitFailure(
        requestId: id,
        causeJSON: try JSONSerialization.data(withJSONObject: exit["cause"] ?? [])
      )
    default:
      return .unknown(tag)
    }
  }

  private static func jsonLiteral(_ id: RpcRequestID) -> String {
    switch id {
    case .string(let value): return "\"\(value)\""
    case .number(let value): return "\(value)"
    }
  }
}

public enum SocketFrameParts {
  public static let prefix = "\u{001e}"
  public static let partReceivedPong = #"{"_tag":"Pong"}"#

  public static func join(previous: String, frame: String) -> (pending: String, complete: String?) {
    if frame.hasPrefix(prefix) {
      return (previous + String(frame.dropFirst(prefix.count)), nil)
    }
    if previous.isEmpty { return ("", frame) }
    return ("", previous + frame)
  }
}
