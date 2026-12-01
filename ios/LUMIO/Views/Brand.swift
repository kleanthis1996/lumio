import SwiftUI

/// The LUMIO logo: the original symbol and wordmark (Assets: LumioSymbol, LumioWordmark).
struct LumioLogo: View {
    var height: CGFloat = 34

    var body: some View {
        HStack(spacing: height * 0.18) {
            Image("LumioSymbol")
                .resizable()
                .interpolation(.high)
                .scaledToFit()
                .frame(width: height * 1.25, height: height * 1.25)
            Image("LumioWordmark")
                .resizable()
                .interpolation(.high)
                .scaledToFit()
                .frame(height: height * 0.56)
        }
        .accessibilityElement()
        .accessibilityLabel("LUMIO")
    }
}

/// The night-sky background of every screen: deep indigo with a violet glow at the top, and
/// on the welcome and profile screens a glowing planet horizon at the bottom.
struct ScreenBackground: View {
    var planet = false

    var body: some View {
        ZStack {
            Theme.midnight
            RadialGradient(colors: [Theme.violet.opacity(0.30), .clear], center: UnitPoint(x: 0.85, y: 0.0), startRadius: 10, endRadius: 520)
            RadialGradient(colors: [Theme.electric.opacity(0.16), .clear], center: UnitPoint(x: 0.1, y: 0.55), startRadius: 10, endRadius: 600)
            // The thin glowing horizon arc.
            GeometryReader { geo in
                Circle()
                    .trim(from: 0.55, to: 0.95)
                    .stroke(LinearGradient(colors: [.clear, Theme.accent.opacity(0.8), Theme.ice, .clear], startPoint: .leading, endPoint: .trailing), lineWidth: 2)
                    .frame(width: geo.size.width * 1.6, height: geo.size.width * 1.6)
                    .position(x: geo.size.width * 1.05, y: geo.size.width * 0.95)
                    .blur(radius: 0.6)
                    .shadow(color: Theme.violet.opacity(0.8), radius: 12)
            }
            if planet { PlanetHorizon() }
        }
        .ignoresSafeArea()
    }
}

/// A dark planet rising at the bottom of the screen, its rim lit violet.
struct PlanetHorizon: View {
    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let d = w * 1.9
            ZStack {
                Ellipse()
                    .fill(RadialGradient(colors: [Theme.violet.opacity(0.55), .clear], center: .center, startRadius: 0, endRadius: d * 0.55))
                    .frame(width: d * 1.1, height: d * 0.5)
                    .position(x: w / 2, y: geo.size.height - d * 0.02)
                    .blur(radius: 30)
                Circle()
                    .fill(LinearGradient(colors: [Color(red: 22 / 255, green: 20 / 255, blue: 58 / 255), Theme.midnight], startPoint: .top, endPoint: .bottom))
                    .overlay(Circle().stroke(LinearGradient(colors: [Theme.ice, Theme.accent, Theme.violet.opacity(0.2)], startPoint: .top, endPoint: .bottom), lineWidth: 3))
                    .shadow(color: Theme.violet, radius: 24)
                    .frame(width: d, height: d)
                    .position(x: w / 2, y: geo.size.height + d / 2 - geo.size.height * 0.2)
            }
        }
        .allowsHitTesting(false)
    }
}

/// Profile pictures: a fixed set (stored in the LUMIO account as a short name), the same images
/// as on the TVs (Assets: avatar-<id>; Twemoji by Twitter, CC BY 4.0) on a soft gradient, or the
/// first letter when none was chosen.
struct ProfileAvatar: View {
    let name: String
    let avatar: String?
    var size: CGFloat = 120
    var selected = false

    static let choices: [(id: String, emoji: String, colors: [Color])] = [
        ("astronaut", "🧑‍🚀", [Color(red: 0.24, green: 0.2, blue: 0.62), Color(red: 0.42, green: 0.3, blue: 0.9)]),
        ("fox", "🦊", [Color(red: 0.36, green: 0.24, blue: 0.62), Color(red: 0.62, green: 0.38, blue: 0.86)]),
        ("bear", "🐻", [Color(red: 0.86, green: 0.52, blue: 0.24), Color(red: 0.66, green: 0.36, blue: 0.18)]),
        ("owl", "🦉", [Color(red: 0.2, green: 0.3, blue: 0.56), Color(red: 0.36, green: 0.5, blue: 0.82)]),
        ("cat", "🐱", [Color(red: 0.92, green: 0.62, blue: 0.4), Color(red: 0.86, green: 0.42, blue: 0.5)]),
        ("panda", "🐼", [Color(red: 0.3, green: 0.6, blue: 0.5), Color(red: 0.2, green: 0.4, blue: 0.5)]),
        ("lion", "🦁", [Color(red: 0.95, green: 0.7, blue: 0.3), Color(red: 0.85, green: 0.45, blue: 0.2)]),
        ("unicorn", "🦄", [Color(red: 0.9, green: 0.5, blue: 0.8), Color(red: 0.55, green: 0.4, blue: 0.95)]),
        ("robot", "🤖", [Color(red: 0.35, green: 0.45, blue: 0.6), Color(red: 0.2, green: 0.25, blue: 0.4)]),
        ("rocket", "🚀", [Color(red: 0.15, green: 0.15, blue: 0.4), Color(red: 0.5, green: 0.3, blue: 0.8)]),
    ]

    static func valid(_ id: String?) -> String? {
        guard let id, choices.contains(where: { $0.id == id }) else { return nil }
        return id
    }

    var body: some View {
        let choice = Self.choices.first { $0.id == avatar }
        let radius = size * 0.24
        ZStack {
            RoundedRectangle(cornerRadius: radius)
                .fill(LinearGradient(colors: choice?.colors ?? [Theme.indigo, Theme.violet.opacity(0.7)], startPoint: .topLeading, endPoint: .bottomTrailing))
            if let choice {
                Image("avatar-\(choice.id)")
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
                    .frame(width: size * 0.78, height: size * 0.78)
            } else {
                Text(String(name.prefix(1)).uppercased())
                    .font(.system(size: size * 0.42, weight: .semibold))
                    .foregroundStyle(Theme.text)
            }
        }
        .frame(width: size, height: size)
        .overlay(RoundedRectangle(cornerRadius: radius).stroke(selected ? Theme.ice : Color.white.opacity(0.12), lineWidth: selected ? 3 : 1))
        .shadow(color: selected ? Theme.violet.opacity(0.9) : .black.opacity(0.3), radius: selected ? 18 : 8)
        .accessibilityHidden(true)
    }
}

/// A frosted panel: rows of Settings, the tab bar.
struct GlassPanel<Content: View>: View {
    var cornerRadius: CGFloat = 22
    @ViewBuilder var content: Content

    var body: some View {
        content
            .background(Theme.navy.opacity(0.72), in: RoundedRectangle(cornerRadius: cornerRadius))
            .overlay(RoundedRectangle(cornerRadius: cornerRadius).stroke(Color.white.opacity(0.09), lineWidth: 1))
    }
}

/// Round profile picture with the first letter.
struct ProfileCircle: View {
    let name: String
    var size: CGFloat = 46

    var body: some View {
        ZStack {
            Circle().fill(LinearGradient(colors: [Theme.indigo, Theme.violet.opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing))
            Circle().stroke(Theme.accent.opacity(0.7), lineWidth: 1.5)
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .semibold))
                .foregroundStyle(Theme.text)
        }
        .frame(width: size, height: size)
        .accessibilityLabel(name)
    }
}

/// Large light "Play" pill.
struct PlayPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.weight(.semibold))
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 28)
            .frame(minHeight: 54)
            .background(LinearGradient(colors: [Color.white, Theme.ice], startPoint: .top, endPoint: .bottom), in: Capsule())
            .shadow(color: Theme.violet.opacity(0.5), radius: configuration.isPressed ? 4 : 14)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
    }
}

/// Outlined glass pill: My List, Trailer.
struct OutlinePillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.weight(.medium))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 24)
            .frame(minHeight: 54)
            .background(Theme.navy.opacity(configuration.isPressed ? 0.9 : 0.55), in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.22), lineWidth: 1))
    }
}

/// A row title with a chevron, as in "Continue Watching ›".
struct SectionTitle: View {
    let title: String
    var showsChevron = false

    var body: some View {
        HStack(spacing: 8) {
            Text(title).font(.title2.weight(.bold)).foregroundStyle(Theme.text)
            if showsChevron { Image(systemName: "chevron.right").font(.headline.weight(.semibold)).foregroundStyle(Theme.text.opacity(0.85)) }
        }
    }
}

/// A poster only (the artwork carries the title), rounded with a soft edge.
struct PosterTile: View {
    let meta: MetaPreview
    var width: CGFloat = 170

    var body: some View {
        ZStack {
            RemoteImage(url: meta.poster)
            if meta.poster == nil {
                Text(meta.name).font(.headline).foregroundStyle(Theme.text).multilineTextAlignment(.center).padding(10)
            }
        }
        .frame(width: width, height: width * 1.5)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.white.opacity(0.10), lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 8, y: 4)
        .accessibilityElement()
        .accessibilityLabel(meta.name)
    }
}

/// The film's original title logo, or its name in large letters when there is no logo.
struct TitleLogo: View {
    let meta: MetaPreview
    var maxWidth: CGFloat = 420
    var maxHeight: CGFloat = 150

    var body: some View {
        if let logo = meta.logo {
            AsyncImage(url: logo) { phase in
                if case .success(let image) = phase {
                    image.resizable().scaledToFit()
                        .shadow(color: .black.opacity(0.6), radius: 10)
                } else {
                    name
                }
            }
            .frame(maxWidth: maxWidth, maxHeight: maxHeight, alignment: .leading)
            .accessibilityLabel(meta.name)
        } else {
            name
        }
    }

    private var name: some View {
        Text(meta.name)
            .font(.system(size: 52, weight: .bold))
            .tracking(1)
            .foregroundStyle(Theme.text)
            .lineLimit(3)
            .minimumScaleFactor(0.6)
            .shadow(color: .black.opacity(0.6), radius: 10)
            .frame(maxWidth: maxWidth, alignment: .leading)
    }
}

enum AppTab: Hashable, CaseIterable {
    case home, discover, search, myList, profile

    var title: String {
        switch self {
        case .home: return tr("tab.home")
        case .discover: return tr("tab.discover")
        case .search: return tr("tab.search")
        case .myList: return tr("tab.myList")
        case .profile: return tr("tab.profile")
        }
    }

    var icon: String {
        switch self {
        case .home: return "house.fill"
        case .discover: return "square.grid.2x2"
        case .search: return "magnifyingglass"
        case .myList: return "plus"
        case .profile: return "person"
        }
    }
}

/// Which tab is open; screens use it for the search and profile buttons in their headers.
@MainActor
final class Router: ObservableObject {
    @Published var tab: AppTab = .home
    /// Bumped when the open tab is tapped again: that tab goes back to its first page.
    @Published private(set) var resets: [AppTab: Int] = [:]

    /// A request from Home to open Discover on a kind and genre; Discover takes it once.
    @Published var discoverRequest: (type: String, genre: String?)?

    func openDiscover(type: String, genre: String?) {
        discoverRequest = (type, genre)
        tab = .discover
    }

    func select(_ tab: AppTab) {
        if tab == self.tab {
            resets[tab, default: 0] += 1
        } else {
            self.tab = tab
        }
    }
}

/// The floating glass tab bar at the bottom.
struct FloatingTabBar: View {
    @ObservedObject var router: Router

    private var selection: AppTab { router.tab }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases, id: \.self) { tab in
                Button {
                    router.select(tab)
                } label: {
                    VStack(spacing: 4) {
                        Image(systemName: tab.icon).font(.system(size: 22, weight: .semibold))
                        Text(tab.title).font(.footnote.weight(.semibold))
                    }
                    .foregroundStyle(selection == tab ? Theme.text : Theme.text.opacity(0.75))
                    .frame(maxWidth: .infinity, minHeight: 60)
                    .background {
                        if selection == tab {
                            // A soft violet light rising from under the tab. Blurred, so it fades
                            // out by itself and has no edge to be cut.
                            Ellipse()
                                .fill(Theme.violet.opacity(0.85))
                                .frame(width: 120, height: 54)
                                .blur(radius: 22)
                                .offset(y: 16)
                                .allowsHitTesting(false)
                        }
                    }
                    .overlay(alignment: .bottom) {
                        if selection == tab {
                            Capsule()
                                .fill(LinearGradient(colors: [.clear, Theme.ice, .clear], startPoint: .leading, endPoint: .trailing))
                                .frame(width: 56, height: 3)
                                .shadow(color: Theme.accent, radius: 6)
                                .offset(y: 7)
                        }
                    }
                }
                .accessibilityAddTraits(selection == tab ? .isSelected : [])
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Theme.indigo.opacity(0.92), in: Capsule())
        // The light stays inside the bar's rounded shape, as in the design.
        .clipShape(Capsule())
        .overlay(Capsule().stroke(LinearGradient(colors: [Theme.accent.opacity(0.75), Theme.violet.opacity(0.35), Color.white.opacity(0.08), Theme.violet.opacity(0.3)], startPoint: .leading, endPoint: .trailing), lineWidth: 1.2))
        .shadow(color: Theme.violet.opacity(0.35), radius: 18)
        .shadow(color: .black.opacity(0.5), radius: 20, y: 8)
        .frame(maxWidth: 820)
        .padding(.horizontal, 24)
    }
}

/// Frosted dark glass that fades out: solid towards `from`, clear at the other end. Used behind
/// the pinned header and where the Home banner meets the rest of the page.
struct FrostFade: View {
    var from: Edge = .top
    var darkness: Double = 0.68

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial)
            Theme.midnight.opacity(darkness)
        }
        .mask(
            LinearGradient(stops: [
                .init(color: .black, location: 0),
                .init(color: .black.opacity(0.85), location: 0.55),
                .init(color: .black.opacity(0), location: 1),
            ], startPoint: from == .top ? .top : .bottom, endPoint: from == .top ? .bottom : .top)
        )
        .environment(\.colorScheme, .dark)
        .allowsHitTesting(false)
    }
}

/// How far a page has scrolled (0 at the top), measured by a ScrollOffsetReader.
struct ScrollOffsetKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// Put first inside a scroll view whose coordinate space is named `space`.
struct ScrollOffsetReader: View {
    let space: String

    var body: some View {
        GeometryReader { g in
            Color.clear.preference(key: ScrollOffsetKey.self, value: -g.frame(in: .named(space)).minY)
        }
        .frame(height: 0)
    }
}

/// The header pinned at the top of a page, on a soft dark fade so it stays readable over pictures.
struct PinnedHeader<Content: View>: View {
    let scrolled: Bool
    let topInset: CGFloat
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(.top, topInset)
            .padding(.bottom, 10)
            .background {
                // Frosted dark glass behind the header, reaching well below it: clearly there,
                // but the picture still shows through; a little stronger once scrolled.
                FrostFade(from: .top, darkness: scrolled ? 0.82 : 0.68)
                    .padding(.bottom, -90)
                    .animation(.easeOut(duration: 0.25), value: scrolled)
            }
    }
}

/// The header on Home and the title page: logo, search and the profile.
struct TopBar: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var router: Router
    var back: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 18) {
            if let back {
                Button(action: back) {
                    Image(systemName: "chevron.left").font(.title2.weight(.semibold)).foregroundStyle(Theme.text)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(tr("common.back"))
            }
            LumioLogo(height: 34)
            Spacer()
            Button { router.select(.search) } label: {
                Image(systemName: "magnifyingglass").font(.title2.weight(.medium)).foregroundStyle(Theme.text)
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(tr("tab.search"))
            Button { router.select(.profile) } label: {
                ProfileCircle(name: model.profile?.name ?? "L", size: 46)
            }
            .accessibilityLabel(tr("tab.profile"))
        }
        .padding(.horizontal, 28)
        .padding(.top, 8)
    }
}
