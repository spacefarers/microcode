import Foundation

public actor RpcSession {
  public enum Event: Sendable {
    case connected
    case disconnected(String)
    case chunk(requestId: RpcRequestID, values: [AnySendable])
    case exitSuccess(requestId: RpcRequestID, value: AnySendable)
    case exitFailure(requestId: RpcRequestID, message: String)
  }

  private var task: URLSessionWebSocketTask?
  private var nextId = 1
  private var pending: [RpcRequestID: CheckedContinuation<AnySendable, Error>] = [:]
  private var streams: [RpcRequestID: AsyncStream<[AnySendable]>.Continuation] = [:]
  private var framePending = ""
  private var receiveLoop: Task<Void, Never>?
  private var pingLoop: Task<Void, Never>?
  private var intentionalClose = false
  private var connectionID = 0
  private let session: URLSession
  private var eventHandler: (@Sendable (Event) -> Void)?

  public init(session: URLSession = .shared) {
    self.session = session
  }

  public func setEventHandler(_ handler: @escaping @Sendable (Event) -> Void) {
    eventHandler = handler
  }

  public func connect(url: URL, headers: [String: String] = [:]) async throws {
    await close()
    intentionalClose = false
    connectionID += 1
    let id = connectionID
    var request = URLRequest(url: url)
    for (key, value) in headers {
      request.setValue(value, forHTTPHeaderField: key)
    }
    let task = session.webSocketTask(with: request)
    // Older servers still send whole frames, so stay above URLSession's 1 MiB default.
    task.maximumMessageSize = 128 * 1024 * 1024
    self.task = task
    task.resume()
    receiveLoop = Task { await self.receiveForever(connectionID: id) }
    pingLoop = Task { await self.pingForever() }
    eventHandler?(.connected)
  }

  public func close() async {
    intentionalClose = true
    framePending = ""
    receiveLoop?.cancel()
    pingLoop?.cancel()
    receiveLoop = nil
    pingLoop = nil
    task?.cancel(with: .goingAway, reason: nil)
    task = nil
    for (_, continuation) in pending {
      continuation.resume(throwing: MicrocodeError.transport("Socket closed."))
    }
    pending.removeAll()
    for (_, continuation) in streams {
      continuation.finish()
    }
    streams.removeAll()
  }

  public func request(tag: String, payload: AnySendable) async throws -> AnySendable {
    guard let object = payload.value as? [String: Any] else {
      throw MicrocodeError.rpc("RPC payload must be an object.")
    }
    let id = RpcRequestID.number(nextId)
    nextId += 1
    let frame = try RpcCodec.encodeRequest(id: id, tag: tag, payload: object)
    try await send(frame)
    return try await withCheckedThrowingContinuation { continuation in
      pending[id] = continuation
    }
  }

  public func subscribe(tag: String, payload: AnySendable) async throws -> (RpcRequestID, AsyncStream<[AnySendable]>) {
    guard let object = payload.value as? [String: Any] else {
      throw MicrocodeError.rpc("RPC payload must be an object.")
    }
    let id = RpcRequestID.number(nextId)
    nextId += 1
    let frame = try RpcCodec.encodeRequest(id: id, tag: tag, payload: object)
    let stream = AsyncStream<[AnySendable]> { continuation in
      streams[id] = continuation
    }
    try await send(frame)
    return (id, stream)
  }

  public func interrupt(_ requestId: RpcRequestID) async {
    let object: [String: Any] = [
      "_tag": "Interrupt",
      "requestId": requestId.jsonValue,
      "interruptors": [Int](),
    ]
    if let data = try? JSONSerialization.data(withJSONObject: object),
      let text = String(data: data, encoding: .utf8)
    {
      try? await send(text)
    }
    streams[requestId]?.finish()
    streams[requestId] = nil
  }

  private func send(_ text: String) async throws {
    guard let task else { throw MicrocodeError.transport("Socket is not connected.") }
    try await task.send(.string(text))
  }

  private func receiveForever(connectionID: Int) async {
    while !Task.isCancelled {
      guard connectionID == self.connectionID, let task else { return }
      do {
        let message = try await task.receive()
        let text: String
        switch message {
        case .string(let value): text = value
        case .data(let data): text = String(data: data, encoding: .utf8) ?? ""
        @unknown default: continue
        }
        await handleFrame(text)
      } catch {
        guard connectionID == self.connectionID, !intentionalClose else { return }
        eventHandler?(.disconnected(error.localizedDescription))
        await close()
        return
      }
    }
  }

  private func pingForever() async {
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(10))
      try? await send(RpcCodec.encodePing())
    }
  }

  private func handleFrame(_ raw: String) async {
    let joined = SocketFrameParts.join(previous: framePending, frame: raw)
    framePending = joined.pending
    guard let complete = joined.complete else { return }
    guard let messages = try? RpcCodec.decode(complete) else { return }
    for message in messages {
      await handle(message)
    }
  }

  private func handle(_ message: RpcMessage) async {
    switch message {
    case .ping:
      try? await send(RpcCodec.encodePong())
    case .pong, .unknown, .request, .interrupt, .eof, .ack, .defect:
      break
    case .chunk(let requestId, let valuesJSON):
      let raw = (try? JSONSerialization.jsonObject(with: valuesJSON) as? [Any]) ?? []
      let values = raw.map(AnySendable.init)
      streams[requestId]?.yield(values)
      eventHandler?(.chunk(requestId: requestId, values: values))
      try? await send(RpcCodec.encodeAck(requestId))
    case .exitSuccess(let requestId, let valueJSON):
      let value = AnySendable((try? JSONSerialization.jsonObject(with: valueJSON)) ?? NSNull())
      if let continuation = pending.removeValue(forKey: requestId) {
        continuation.resume(returning: value)
      }
      streams[requestId]?.finish()
      streams[requestId] = nil
      eventHandler?(.exitSuccess(requestId: requestId, value: value))
    case .exitFailure(let requestId, let causeJSON):
      let cause = String(data: causeJSON, encoding: .utf8) ?? "RPC failed"
      if let continuation = pending.removeValue(forKey: requestId) {
        continuation.resume(throwing: MicrocodeError.rpc(cause))
      }
      streams[requestId]?.finish()
      streams[requestId] = nil
      eventHandler?(.exitFailure(requestId: requestId, message: cause))
    }
  }
}
