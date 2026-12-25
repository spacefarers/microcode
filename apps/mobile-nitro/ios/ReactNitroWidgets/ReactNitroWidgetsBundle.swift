import SwiftUI
import WidgetKit

@main
struct ReactNitroWidgetsBundle: WidgetBundle {
  var body: some Widget {
    AgentActivityWidget()
    SubscriptionUsageWidget()
    HomeWidget()
    // microcode: iOS Live Activities are removed.
  }
}
