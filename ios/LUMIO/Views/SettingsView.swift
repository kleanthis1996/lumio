import SwiftUI

/// Profile tab: profiles, sync and every setting, in glass panels.
struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var confirmSignOut = false
    @State private var adding = false
    @State private var editing: CloudProfile?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    ScreenHeader(title: tr("settings.title"), subtitle: tr("settings.subtitle"))
                    if model.cloudSignedIn {
                        profiles
                        syncCard
                    }
                    GlassPanel {
                        VStack(spacing: 0) {
                            row(icon: "globe", title: tr("settings.language"), subtitle: tr("settings.languageHint")) {
                                LanguageSwitch()
                            }
                            divider
                            NavigationLink(value: SettingsPage.audio) {
                                row(icon: "headphones", title: tr("settings.audio"), subtitle: tr("settings.audioHint"), value: model.settings.audioLanguage == "el" ? tr("settings.audioGreek") : tr("settings.audioOriginal"))
                            }
                            divider
                            NavigationLink(value: SettingsPage.subtitles) {
                                row(icon: "captions.bubble", title: tr("settings.subtitles"), subtitle: tr("settings.subtitlesHint"), value: subtitleName)
                            }
                            divider
                            NavigationLink(value: SettingsPage.addons) {
                                row(icon: "puzzlepiece.extension", title: tr("settings.addons"), subtitle: tr("settings.addonsHint"), value: tr("settings.addonsInstalled", ["n": String(model.addons.count)]))
                            }
                        }
                    }
                    Text(tr("settings.playback")).font(.title2.weight(.bold)).foregroundStyle(Theme.text)
                    GlassPanel {
                        VStack(spacing: 0) {
                            row(icon: "clock.arrow.circlepath", title: tr("settings.continue"), subtitle: tr("settings.continueHint")) {
                                Toggle("", isOn: Binding(get: { model.settings.showContinue }, set: { model.setShowContinue($0) }))
                                    .labelsHidden()
                                    .tint(Theme.violet)
                            }
                            divider
                            NavigationLink(value: SettingsPage.quality) {
                                row(icon: "4k.tv", title: tr("settings.quality"), subtitle: tr("settings.qualityHint"), value: qualityName(model.settings.maxResolution))
                            }
                        }
                    }
                    Text(tr("settings.about")).font(.title2.weight(.bold)).foregroundStyle(Theme.text)
                    GlassPanel {
                        VStack(spacing: 0) {
                            row(icon: "info.circle", title: tr("settings.aboutLumio"), subtitle: tr("settings.notStremio"), value: tr("settings.version", ["v": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"]))
                            divider
                            Button {
                                confirmSignOut = true
                            } label: {
                                row(icon: "rectangle.portrait.and.arrow.right", title: tr("settings.signOut"), subtitle: tr("settings.signOutHint"), tint: Theme.danger)
                            }
                        }
                    }
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 130)
                .frame(maxWidth: 980)
                .frame(maxWidth: .infinity)
            }
            .background(ScreenBackground())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: SettingsPage.self) { page in
                SettingsDetail(page: page)
            }
            .task { await model.refreshProfiles() }
            .confirmationDialog(tr("settings.signOut"), isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button(tr("settings.signOut"), role: .destructive) { Task { await model.signOut() } }
                Button(tr("common.cancel"), role: .cancel) {}
            } message: {
                Text(tr("settings.signOutHint"))
            }
            .sheet(isPresented: $adding) {
                ProfileEditor(title: tr("profiles.add"), initialName: "", initialAvatar: "fox") { name, avatar in
                    _ = try await model.createProfile(name, avatar: avatar)
                    await model.refreshProfiles()
                }
            }
            .sheet(item: $editing) { p in
                ProfileEditor(title: tr("profiles.changePicture"), initialName: p.name, initialAvatar: p.avatar, nameEditable: false) { _, avatar in
                    try await model.setAvatar(avatar, for: p)
                }
            }
        }
    }

    /* ---------------------------------------------------------------- profiles */

    private var profiles: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(tr("settings.profiles")).font(.title2.weight(.bold)).foregroundStyle(Theme.text)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 22) {
                    ForEach(model.profiles) { p in
                        Button {
                            if p.id != model.profile?.id { Task { await model.select(p) } }
                        } label: {
                            VStack(spacing: 10) {
                                ProfileAvatar(name: p.name, avatar: p.avatar, size: 92, selected: p.id == model.profile?.id)
                                Text(p.name).font(.headline).foregroundStyle(Theme.text).lineLimit(1).frame(maxWidth: 110)
                            }
                        }
                        .contextMenu {
                            Button {
                                editing = p
                            } label: {
                                Label(tr("profiles.changePicture"), systemImage: "face.smiling")
                            }
                        }
                        .accessibilityLabel(p.name)
                        .accessibilityAddTraits(p.id == model.profile?.id ? .isSelected : [])
                    }
                    if model.profiles.count < 6 {
                        Button {
                            adding = true
                        } label: {
                            VStack(spacing: 10) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 92 * 0.22).fill(Theme.navy.opacity(0.7))
                                    RoundedRectangle(cornerRadius: 92 * 0.22).stroke(Color.white.opacity(0.18), lineWidth: 1)
                                    Image(systemName: "plus").font(.system(size: 34, weight: .medium)).foregroundStyle(Theme.ice)
                                }
                                .frame(width: 92, height: 92)
                                Text(tr("profiles.add")).font(.headline).foregroundStyle(Theme.text)
                            }
                        }
                    }
                }
                // Room for the selected profile's glow, which the row must not cut off.
                .padding(.vertical, 24)
                .padding(.horizontal, 24)
            }
            .scrollClipDisabled()
            .padding(.horizontal, -24)
            .padding(.vertical, -18)
        }
    }

    /* ---------------------------------------------------------------- sync */

    private var syncCard: some View {
        GlassPanel {
            HStack(spacing: 16) {
                icon("arrow.triangle.2.circlepath")
                VStack(alignment: .leading, spacing: 4) {
                    Text(tr("settings.sync")).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
                    Text(tr("settings.syncHint")).font(.subheadline).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 12)
                HStack(spacing: 6) {
                    Text(syncLine).font(.subheadline).foregroundStyle(model.syncFailed ? Theme.danger : Theme.text.opacity(0.85))
                    if !model.syncFailed && !model.syncing && model.lastSync != nil {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(Color(red: 111 / 255, green: 211 / 255, blue: 168 / 255))
                    }
                }
                Button {
                    Task { await model.syncNow() }
                } label: {
                    Text(tr("settings.syncNow"))
                        .font(.headline)
                        .foregroundStyle(Theme.text)
                        .padding(.horizontal, 22)
                        .frame(minHeight: 46)
                        .background(LinearGradient(colors: [Theme.violet, Theme.electric.opacity(0.8)], startPoint: .leading, endPoint: .trailing), in: Capsule())
                }
                .disabled(model.syncing)
            }
            .padding(18)
        }
    }

    private var syncLine: String {
        if model.syncing { return tr("settings.syncing") }
        if model.syncFailed { return tr("settings.syncFailed") }
        guard let t = model.lastSync else { return tr("settings.never") }
        if Date().timeIntervalSince1970 - t / 1000 < 60 { return tr("settings.justNow") }
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: model.language == .el ? "el_GR" : "en_GB")
        return tr("settings.lastSync", ["time": f.localizedString(for: Date(timeIntervalSince1970: t / 1000), relativeTo: Date())])
    }

    /* ---------------------------------------------------------------- rows */

    private var subtitleName: String {
        switch model.settings.subtitleLanguage {
        case "el": return tr("settings.subtitlesGreek")
        case "en": return tr("settings.subtitlesEnglish")
        case "off": return tr("settings.subtitlesOff")
        default: return tr("settings.subtitlesAutoShort")
        }
    }

    private var divider: some View {
        Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1).padding(.leading, 82)
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 20, weight: .medium))
            .foregroundStyle(Theme.text)
            .frame(width: 46, height: 46)
            .background(Theme.indigo.opacity(0.9), in: Circle())
            .overlay(Circle().stroke(Color.white.opacity(0.1), lineWidth: 1))
    }

    private func row(icon name: String, title: String, subtitle: String, value: String? = nil, tint: Color = Theme.text) -> some View {
        row(icon: name, title: title, subtitle: subtitle, tint: tint) {
            if let value {
                HStack(spacing: 10) {
                    Text(value).font(.body).foregroundStyle(Theme.text.opacity(0.85)).lineLimit(1)
                    Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                }
            }
        }
    }

    private func row<Accessory: View>(icon name: String, title: String, subtitle: String, tint: Color = Theme.text, @ViewBuilder accessory: () -> Accessory) -> some View {
        HStack(spacing: 18) {
            icon(name)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.title3.weight(.semibold)).foregroundStyle(tint)
                Text(subtitle).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(2).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 12)
            accessory()
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    private func qualityName(_ value: Int) -> String {
        switch value {
        case 1080: return "1080p"
        case 720: return "720p"
        default: return tr("settings.qualityAuto")
        }
    }
}

/// Ελληνικά | English.
struct LanguageSwitch: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Lang.allCases, id: \.self) { lang in
                Button {
                    model.setLanguage(lang)
                } label: {
                    Text(lang.name)
                        .font(.headline)
                        .foregroundStyle(model.language == lang ? Theme.onAccent : Theme.text)
                        .padding(.horizontal, 22)
                        .frame(minHeight: 42)
                        .background(model.language == lang ? AnyShapeStyle(LinearGradient(colors: [Color.white, Theme.ice], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(Color.clear), in: Capsule())
                }
                .accessibilityAddTraits(model.language == lang ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Theme.midnight.opacity(0.6), in: Capsule())
        .overlay(Capsule().stroke(Color.white.opacity(0.15), lineWidth: 1))
    }
}

enum SettingsPage: Hashable {
    case audio, subtitles, quality, addons
}

/// The choice lists behind the Settings rows.
struct SettingsDetail: View {
    let page: SettingsPage
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 14) {
                    Button { dismiss() } label: {
                        Image(systemName: "chevron.left").font(.title2.weight(.semibold)).foregroundStyle(Theme.text).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(tr("common.back"))
                    Text(title).font(.system(size: 34, weight: .bold)).foregroundStyle(Theme.text)
                }
                GlassPanel {
                    VStack(spacing: 0) {
                        switch page {
                        case .audio:
                            choice(tr("settings.audioOriginal"), model.settings.audioLanguage == "en") { model.setAudioLanguage("en") }
                            choice(tr("settings.audioGreek"), model.settings.audioLanguage == "el") { model.setAudioLanguage("el") }
                        case .subtitles:
                            choice(tr("settings.subtitlesAuto"), model.settings.subtitleLanguage == "auto") { model.setSubtitleLanguage("auto") }
                            choice(tr("settings.subtitlesGreek"), model.settings.subtitleLanguage == "el") { model.setSubtitleLanguage("el") }
                            choice(tr("settings.subtitlesEnglish"), model.settings.subtitleLanguage == "en") { model.setSubtitleLanguage("en") }
                            choice(tr("settings.subtitlesOff"), model.settings.subtitleLanguage == "off") { model.setSubtitleLanguage("off") }
                        case .quality:
                            choice(tr("settings.qualityAutoLong"), model.settings.maxResolution == 2160) { model.setMaxResolution(2160) }
                            choice("1080p", model.settings.maxResolution == 1080) { model.setMaxResolution(1080) }
                            choice("720p", model.settings.maxResolution == 720) { model.setMaxResolution(720) }
                        case .addons:
                            ForEach(model.addons) { addon in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(addon.name).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
                                    Text(SafeURL.displayHost(addon.transportUrl)).font(.subheadline).foregroundStyle(Theme.muted)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 20)
                                .padding(.vertical, 14)
                            }
                        }
                    }
                }
                if page == .addons {
                    Text(tr("settings.refreshAddons")).font(.body).foregroundStyle(Theme.muted)
                }
            }
            .padding(.horizontal, 28)
            .padding(.bottom, 130)
            .frame(maxWidth: 980, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(ScreenBackground())
        .toolbar(.hidden, for: .navigationBar)
    }

    private var title: String {
        switch page {
        case .audio: return tr("settings.audio")
        case .subtitles: return tr("settings.subtitles")
        case .quality: return tr("settings.quality")
        case .addons: return tr("settings.addons")
        }
    }

    private func choice(_ label: String, _ selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(label).font(.title3).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                Spacer()
                if selected { Image(systemName: "checkmark").font(.title3.weight(.semibold)).foregroundStyle(Theme.accent) }
            }
            .padding(.horizontal, 20)
            .frame(minHeight: 60)
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
