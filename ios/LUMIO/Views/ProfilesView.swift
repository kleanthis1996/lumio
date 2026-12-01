import SwiftUI

/// "Who's watching?" — the same profiles as on the TVs.
struct ProfilesView: View {
    @EnvironmentObject private var model: AppModel
    @State private var profiles: [CloudProfile] = []
    @State private var loading = true
    @State private var loadFailed = false
    @State private var adding = false
    @State private var newName = ""
    @State private var addError: String?
    @State private var choosing: String?

    private let columns = [GridItem(.adaptive(minimum: 150, maximum: 200), spacing: 32)]

    var body: some View {
        ScrollView {
            VStack(spacing: 32) {
                LumioLogo(height: 40)
                    .padding(.top, 32)
                Text(profiles.isEmpty && !loading && !loadFailed ? tr("profiles.firstTitle") : tr("profiles.title"))
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Theme.text)

                if loading {
                    ProgressView().scaleEffect(1.5).tint(Theme.text).padding(48)
                } else if loadFailed {
                    ErrorBox(message: tr("profiles.loadFailed")) { Task { await load() } }
                } else {
                    LazyVGrid(columns: columns, spacing: 32) {
                        ForEach(Array(profiles.enumerated()), id: \.element.id) { index, p in
                            Button {
                                choose(p)
                            } label: {
                                VStack(spacing: 12) {
                                    Avatar(name: p.name, index: index)
                                        .overlay {
                                            if choosing == p.id { ProgressView().tint(Theme.onAccent) }
                                        }
                                    Text(p.name)
                                        .font(.title3.weight(.semibold))
                                        .foregroundStyle(Theme.text)
                                        .lineLimit(1)
                                }
                            }
                            .disabled(choosing != nil)
                        }
                        if profiles.count < 6 && !adding {
                            Button {
                                adding = true
                            } label: {
                                VStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 26).stroke(Theme.border, style: StrokeStyle(lineWidth: 2, dash: [8]))
                                        Image(systemName: "plus").font(.system(size: 44, weight: .semibold)).foregroundStyle(Theme.muted)
                                    }
                                    .frame(width: 120, height: 120)
                                    Text(tr("profiles.add")).font(.title3).foregroundStyle(Theme.muted)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 32)

                    if adding || profiles.isEmpty {
                        addForm
                    }
                }

                Button(tr("profiles.signOut")) {
                    Task { await model.signOut() }
                }
                .buttonStyle(SecondaryButtonStyle())
                .padding(.bottom, 32)
            }
            .frame(maxWidth: .infinity)
        }
        .background(ScreenBackground())
        .task { await load() }
    }

    private var addForm: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("profiles.name")).font(.headline).foregroundStyle(Theme.text)
            TextField("", text: $newName)
                .textContentType(.name)
                .submitLabel(.done)
                .onSubmit { add() }
                .modifier(FieldStyle())
            if let addError {
                Text(addError).foregroundStyle(Theme.danger)
            }
            HStack {
                Button(tr("common.save")) { add() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty)
                if !profiles.isEmpty {
                    Button(tr("common.cancel")) {
                        adding = false
                        newName = ""
                    }
                    .buttonStyle(SecondaryButtonStyle())
                }
            }
        }
        .frame(maxWidth: 480)
        .padding(.horizontal, 32)
    }

    private func load() async {
        loading = true
        loadFailed = false
        do {
            profiles = try await model.loadProfiles()
        } catch {
            loadFailed = true
        }
        loading = false
    }

    private func add() {
        let name = newName.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        addError = nil
        Task {
            do {
                let p = try await model.createProfile(name)
                profiles.append(p)
                newName = ""
                adding = false
            } catch {
                addError = profiles.count >= 6 ? tr("profiles.full") : tr("profiles.addFailed")
            }
        }
    }

    private func choose(_ p: CloudProfile) {
        choosing = p.id
        Task {
            await model.select(p)
            choosing = nil
        }
    }
}
