import SwiftUI

@main
struct LUMIOApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .id(model.languageVersion)
        }
        .onChange(of: scenePhase) { _, phase in
            // Back in the app: pick up what other devices changed.
            if phase == .active, model.phase == .ready { Task { await model.syncNow() } }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        switch model.phase {
        case .signedOut:
            SignInView()
        case .choosingProfile:
            ProfilesView()
        case .ready:
            TabView {
                HomeView()
                    .tabItem { Label(tr("home.tab"), systemImage: "house.fill") }
                SettingsView()
                    .tabItem { Label(tr("settings.tab"), systemImage: "gearshape.fill") }
            }
            .onAppear { if model.profile != nil { model.startSync() } }
        }
    }
}
