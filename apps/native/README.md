# Native Swift clients

Development Mac and iOS apps for Microcode. They talk to the existing Node server over the same pairing, DPoP, HTTP, and Effect RPC websocket as web, Electron, and React Native. They do not replace those shipping apps.

Open `Microcode.xcworkspace` on a Mac with Xcode. The shared package is `MicrocodeCore`; both apps own their chrome.

Build and test from this folder:

```
swift test
xcodebuild -workspace Microcode.xcworkspace -scheme MicrocodeMac -destination 'platform=macOS' build
xcodebuild -workspace Microcode.xcworkspace -scheme MicrocodeiOS -destination 'platform=iOS Simulator,name=iPhone 16' build
```

Pair with a URL printed by `microcode pair` or the local server. Do not commit pairing URLs, screenshots, or credentials.
