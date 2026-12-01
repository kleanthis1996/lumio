import SwiftUI

/// "Who's watching?" — the same profiles as on the TVs.
struct ProfilesView: View {
    @EnvironmentObject private var model: AppModel
    @State private var profiles: [CloudProfile] = []
    @State private var loading = true
    @State private var loadFailed = false
    @State private var adding = false
    @State private var choosing: String?
    @State private var editing: CloudProfile?

    var body: some View {
        ZStack {
            ScreenBackground(planet: true)
            ScrollView {
                VStack(spacing: 18) {
                    LumioLogo(height: 46)
                        .padding(.top, 70)
                    Text(profiles.isEmpty && !loading && !loadFailed ? tr("profiles.firstTitle") : tr("profiles.title"))
                        .font(.system(size: 44, weight: .bold))
                        .foregroundStyle(Theme.text)
                        .padding(.top, 50)
                    Text(tr("profiles.choose"))
                        .font(.title3)
                        .foregroundStyle(Theme.muted)

                    if loading {
                        ProgressView().scaleEffect(1.5).tint(Theme.text).padding(60)
                    } else if loadFailed {
                        ErrorBox(message: tr("profiles.loadFailed")) { Task { await load() } }
                    } else {
                        tiles.padding(.top, 40)
                    }

                    Button {
                        Task { await model.signOut() }
                    } label: {
                        Label(tr("profiles.signOut"), systemImage: "rectangle.portrait.and.arrow.right")
                    }
                    .buttonStyle(OutlinePillStyle())
                    .padding(.top, 40)
                    .padding(.bottom, 60)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 24)
            }
        }
        .task { await load() }
        .sheet(isPresented: $adding) {
            ProfileEditor(title: tr("profiles.add"), initialName: "", initialAvatar: "astronaut") { name, avatar in
                let p = try await model.createProfile(name, avatar: avatar)
                profiles.append(p)
            }
        }
        .sheet(item: $editing) { p in
            ProfileEditor(title: tr("profiles.changePicture"), initialName: p.name, initialAvatar: p.avatar, nameEditable: false) { _, avatar in
                try await model.setAvatar(avatar, for: p)
                if let i = profiles.firstIndex(where: { $0.id == p.id }) { profiles[i].avatar = avatar }
            }
        }
    }

    private var tiles: some View {
        let size: CGFloat = 150
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: size + 20, maximum: size + 40), spacing: 28)], spacing: 30) {
            ForEach(profiles) { p in
                Button {
                    choose(p)
                } label: {
                    VStack(spacing: 14) {
                        ProfileAvatar(name: p.name, avatar: p.avatar, size: size, selected: p.id == model.profile?.id)
                            .overlay {
                                if choosing == p.id { ProgressView().scaleEffect(1.4).tint(.white) }
                            }
                        Text(p.name)
                            .font(.title3.weight(p.id == model.profile?.id ? .bold : .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                    }
                }
                .disabled(choosing != nil)
                .contextMenu {
                    Button {
                        editing = p
                    } label: {
                        Label(tr("profiles.changePicture"), systemImage: "face.smiling")
                    }
                }
                .accessibilityLabel(p.name)
            }
            if profiles.count < 6 {
                Button {
                    adding = true
                } label: {
                    VStack(spacing: 14) {
                        ZStack {
                            RoundedRectangle(cornerRadius: size * 0.24).fill(Theme.navy.opacity(0.75))
                            RoundedRectangle(cornerRadius: size * 0.24).stroke(Color.white.opacity(0.16), lineWidth: 1)
                            Image(systemName: "plus").font(.system(size: 54, weight: .light)).foregroundStyle(Theme.text)
                        }
                        .frame(width: size, height: size)
                        Text(tr("profiles.add")).font(.title3).foregroundStyle(Theme.text.opacity(0.85))
                    }
                }
            }
        }
        .frame(maxWidth: 820)
        .padding(24)
    }

    private func load() async {
        loading = true
        loadFailed = false
        do {
            profiles = try await model.loadProfiles()
            if profiles.isEmpty { adding = true }
        } catch {
            loadFailed = true
        }
        loading = false
    }

    private func choose(_ p: CloudProfile) {
        choosing = p.id
        Task {
            await model.select(p)
            choosing = nil
        }
    }
}

/// Name and picture of a profile.
struct ProfileEditor: View {
    let title: String
    let initialName: String
    let initialAvatar: String?
    var nameEditable = true
    let save: (String, String?) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var avatar: String?
    @State private var working = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 26) {
                    ProfileAvatar(name: name.isEmpty ? "?" : name, avatar: avatar, size: 130, selected: true)
                        .padding(.top, 10)
                    if nameEditable {
                        TextField("", text: $name, prompt: Text(tr("profiles.name")).foregroundColor(Theme.muted))
                            .textContentType(.name)
                            .submitLabel(.done)
                            .modifier(FieldStyle())
                            .frame(maxWidth: 420)
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 84), spacing: 16)], spacing: 16) {
                        ForEach(ProfileAvatar.choices, id: \.id) { choice in
                            Button {
                                avatar = choice.id
                            } label: {
                                ProfileAvatar(name: name, avatar: choice.id, size: 84, selected: avatar == choice.id)
                            }
                            .accessibilityLabel(choice.id)
                        }
                    }
                    .frame(maxWidth: 560)
                    if failed {
                        Text(tr("profiles.addFailed")).foregroundStyle(Theme.danger)
                    }
                    Button {
                        Task {
                            working = true
                            failed = false
                            do {
                                try await save(name.trimmingCharacters(in: .whitespacesAndNewlines), avatar)
                                dismiss()
                            } catch {
                                failed = true
                            }
                            working = false
                        }
                    } label: {
                        HStack {
                            if working { ProgressView().tint(Theme.onAccent) }
                            Text(tr("common.save"))
                        }
                        .frame(minWidth: 200)
                    }
                    .buttonStyle(PlayPillStyle())
                    .disabled(working || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                .padding(28)
                .frame(maxWidth: .infinity)
            }
            .background(ScreenBackground())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("common.cancel")) { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .onAppear {
            name = initialName
            avatar = initialAvatar
        }
    }
}
