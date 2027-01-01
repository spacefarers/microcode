import Testing

@testable import MicrocodeCore

@Test func foldedDuoKeepsThePhoneStack() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 466,
      height: 678,
      horizontalRegular: false,
      foldable: true,
      safeTrailing: 84
    )
  )
  #expect(plan.shell == .compact)
  #expect(plan.inspectorBesideChat == false)
  #expect(plan.sideChatBesideMain == false)
}

@Test func unfoldedDuoPortraitFloatsTheThreadList() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 669,
      height: 951,
      horizontalRegular: true,
      foldable: true
    )
  )
  #expect(plan.shell == .floatingSidebar)
  #expect(plan.listWidth == 350)
  #expect(plan.inspectorBesideChat == false)
  #expect(plan.sideChatBesideMain == true)
}

@Test func unfoldedDuoLandscapeKeepsColumnsAndAFilePane() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 951,
      height: 669,
      horizontalRegular: true,
      foldable: true,
      safeTrailing: 84
    )
  )
  #expect(plan.shell == .columns)
  #expect(plan.inspectorBesideChat == true)
  #expect(plan.sideChatBesideMain == true)
  #expect(plan.collapseListForSideChat == true)
}

@Test func sideChatHidesTheListWhenBothChatsNeedTheWidth() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 760,
      height: 700,
      horizontalRegular: true,
      foldable: false
    )
  )
  #expect(plan.shell == .columns)
  #expect(plan.sideChatBesideMain == false)
  #expect(plan.collapseListForSideChat == true)
}

@Test func bookFoldPutsTheListOnTheCrease() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 951,
      height: 669,
      horizontalRegular: true,
      foldable: true,
      division: WorkspaceDivision(x: 466, y: 0, width: 20, height: 669)
    )
  )
  #expect(plan.shell == .columns)
  #expect(plan.listWidth == 466)
  #expect(plan.listGap == 20)
  #expect(plan.inspectorBesideChat == false)
}

@Test func laptopFoldDoesNotOpenASideFilePane() {
  let plan = WorkspaceLayout.plan(
    WorkspaceLayoutInput(
      width: 669,
      height: 951,
      horizontalRegular: true,
      foldable: true,
      division: WorkspaceDivision(x: 0, y: 466, width: 669, height: 20)
    )
  )
  #expect(plan.shell == .floatingSidebar)
  #expect(plan.inspectorBesideChat == false)
}

@Test func phoneAndIPadKeepTheirUsualShells() {
  let phone = WorkspaceLayout.plan(
    WorkspaceLayoutInput(width: 393, height: 852, horizontalRegular: false, foldable: false)
  )
  let pad = WorkspaceLayout.plan(
    WorkspaceLayoutInput(width: 1024, height: 1366, horizontalRegular: true, foldable: false)
  )
  #expect(phone.shell == .compact)
  #expect(pad.shell == .columns)
  #expect(pad.inspectorBesideChat == true)
}
