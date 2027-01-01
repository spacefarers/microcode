import Foundation
import Testing

@testable import MicrocodeCore

@Test func rpcPingAndRequestRoundTrip() throws {
  let ping = try RpcCodec.decode(#"{"_tag":"Ping"}"#)
  #expect(ping == [.ping])
  let request = try RpcCodec.encodeRequest(
    id: .number(1),
    tag: "orchestration.dispatchCommand",
    payload: ["type": "thread.stop", "commandId": "c1", "threadId": "t1"]
  )
  let decoded = try RpcCodec.decode(request)
  guard case .request(let id, let tag, _, _) = decoded.first else {
    Issue.record("expected request")
    return
  }
  #expect(id == .number(1))
  #expect(tag == "orchestration.dispatchCommand")
}

@Test func rpcChunkAndExitDecode() throws {
  let chunk = try RpcCodec.decode(#"{"_tag":"Chunk","requestId":2,"values":[{"kind":"synchronized"}]}"#)
  guard case .chunk(let id, _) = chunk.first else {
    Issue.record("expected chunk")
    return
  }
  #expect(id == .number(2))
  let exit = try RpcCodec.decode(#"{"_tag":"Exit","requestId":3,"exit":{"_tag":"Success","value":{"sequence":9}}}"#)
  guard case .exitSuccess(let exitId, _) = exit.first else {
    Issue.record("expected exit")
    return
  }
  #expect(exitId == .number(3))
}

@Test func framePartsJoinAcrossMessages() {
  let first = SocketFrameParts.join(previous: "", frame: "\u{001e}{\"a\":")
  #expect(first.complete == nil)
  let second = SocketFrameParts.join(previous: first.pending, frame: "1}")
  #expect(second.complete == "{\"a\":1}")
}
