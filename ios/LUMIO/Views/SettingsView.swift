import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var confirmSignOut = false

    var body: some View {
        NavigationStack {
            List {
                if model.cloudSignedIn {
                    Section(tr("settings.profile")) {
                        if let p = model.profile {
                            HStack(spacing: 16) {
                                Avatar(name: p.name, index: 0, size: 48)
                                Text(p.name).font(.title3.weight(.semibold))
                            }
                        }
                        Button(tr("settings.switchProfile")) { model.switchProfile() }
                            .font(.title3)
                    }
                    Section(tr("settings.sync")) {
                        Text(syncLine).font(.body).foregroundStyle(model.syncFailed ? Theme.danger : Theme.muted)
                        Button(tr("settings.syncNow")) { Task { await model.syncNow() } }
                            .font(.title3)
                            .disabled(model.syncing)
                    }
                }
                Section(tr("settings.language")) {
                    Picker(tr("settings.language"), selection: Binding(get: { model.language }, set: { model.setLanguage($0) })) {
                        ForEach(Lang.allCases, id: \.self) { Text($0.name).tag($0) }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Section(tr("settings.audio")) {
                    Picker(tr("settings.audio"), selection: Binding(get: { model.settings.audioLanguage }, set: { model.setAudioLanguage($0) })) {
                        Text(tr("settings.audioOriginal")).tag("en")
                        Text(tr("settings.audioGreek")).tag("el")
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Section(tr("settings.subtitles")) {
                    Picker(tr("settings.subtitles"), selection: Binding(get: { model.settings.subtitleLanguage }, set: { model.setSubtitleLanguage($0) })) {
                        Text(tr("settings.subtitlesAuto")).tag("auto")
                        Text(tr("settings.subtitlesGreek")).tag("el")
                        Text(tr("settings.subtitlesEnglish")).tag("en")
                        Text(tr("settings.subtitlesOff")).tag("off")
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Section(tr("settings.addons")) {
                    Text(tr("settings.addonsCount", ["n": String(model.addons.count)]))
                    ForEach(model.addons) { addon in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(addon.name).font(.headline)
                            Text(SafeURL.displayHost(addon.transportUrl)).font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }
                    Text(tr("settings.refreshAddons")).font(.footnote).foregroundStyle(Theme.muted)
                }
                Section {
                    Button(tr("settings.signOut"), role: .destructive) { confirmSignOut = true }
                        .font(.title3)
                } footer: {
                    Text(tr("settings.signOutHint"))
                }
                Section(tr("settings.about")) {
                    Text(tr("settings.version", ["v": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"]))
                    Text(tr("settings.notStremio")).font(.footnote).foregroundStyle(Theme.muted)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.midnight.ignoresSafeArea())
            .navigationTitle(tr("settings.title"))
            .toolbarBackground(Theme.midnight, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .confirmationDialog(tr("settings.signOut"), isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button(tr("settings.signOut"), role: .destructive) { Task { await model.signOut() } }
                Button(tr("common.cancel"), role: .cancel) {}
            } message: {
                Text(tr("settings.signOutHint"))
            }
        }
    }

    private var syncLine: String {
        if model.syncing { return tr("settings.syncing") }
        if model.syncFailed { return tr("settings.syncFailed") }
        guard let t = model.lastSync else { return tr("settings.never") }
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: model.language == .el ? "el_GR" : "en_GB")
        return tr("settings.lastSync", ["time": f.localizedString(for: Date(timeIntervalSince1970: t / 1000), relativeTo: Date())])
    }
}
