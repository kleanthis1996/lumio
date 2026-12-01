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
            MainTabs()
                .onAppear { if model.profile != nil { model.startSync() } }
        }
    }
}

/// The five tabs with LUMIO's floating tab bar.
struct MainTabs: View {
    @StateObject private var router = Router()
    @StateObject private var catalogs = CatalogStore()
    @StateObject private var cast = CastService()
    @State private var showRemote = false

    var body: some View {
        ZStack(alignment: .bottom) {
            ScreenBackground()
            Group {
                switch router.tab {
                case .home: HomeView()
                case .discover: DiscoverView()
                case .search: SearchView()
                case .myList: MyListView()
                case .profile: SettingsView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Tapping the open tab again starts it afresh: back to its first page.
            .id("\(router.tab)-\(router.resets[router.tab] ?? 0)")
            VStack(spacing: 12) {
                CastBar { showRemote = true }
                FloatingTabBar(router: router)
            }
            .padding(.bottom, 6)
        }
        .environmentObject(router)
        .environmentObject(catalogs)
        .environmentObject(cast)
        .onAppear { cast.start() }
        .onDisappear { cast.stop() }
        .sheet(isPresented: $showRemote) { CastRemote().environmentObject(cast) }
        .onChange(of: cast.active) { _, tv in if tv != nil { showRemote = true } }
        .ignoresSafeArea(.keyboard)
    }
}
