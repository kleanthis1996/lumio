import SwiftUI

/// "Play on TV": choose one of the account's TVs.
struct CastPicker: View {
    let meta: MetaDetail
    let video: Video?
    let start: Double
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var cast: CastService
    @Environment(\.dismiss) private var dismiss
    @State private var sending: String?
    @State private var failed = false
    let onSent: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text(tr("cast.hint")).font(.title3).foregroundStyle(Theme.muted)
                    if cast.loading && cast.targets.isEmpty {
                        ProgressView().tint(Theme.text).frame(maxWidth: .infinity).padding(30)
                    } else if cast.targets.isEmpty {
                        Text(tr("cast.noTvs")).font(.title3).foregroundStyle(Theme.text)
                    }
                    ForEach(cast.targets) { tv in
                        Button {
                            send(to: tv)
                        } label: {
                            HStack(spacing: 16) {
                                Image(systemName: "tv").font(.system(size: 28)).foregroundStyle(Theme.ice).frame(width: 50)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(tv.name).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
                                    Text(tv.online ? tr("cast.online") : tr("cast.maybeOff"))
                                        .font(.subheadline)
                                        .foregroundStyle(tv.online ? Color(red: 111 / 255, green: 211 / 255, blue: 168 / 255) : Theme.muted)
                                }
                                Spacer()
                                if sending == tv.id { ProgressView().tint(Theme.text) } else { Image(systemName: "play.fill").foregroundStyle(Theme.ice) }
                            }
                            .padding(16)
                            .background(Theme.navy.opacity(0.75), in: RoundedRectangle(cornerRadius: 16))
                            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.1), lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(sending != nil)
                    }
                    if failed {
                        Text(tr("cast.failed")).foregroundStyle(Theme.danger)
                    }
                }
                .padding(24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(ScreenBackground())
            .navigationTitle(tr("cast.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("common.cancel")) { dismiss() } }
            }
            .task { await cast.loadTargets() }
        }
        .preferredColorScheme(.dark)
    }

    private func send(to tv: CastTarget) {
        sending = tv.id
        failed = false
        Task {
            let ok = await cast.play(on: tv, meta: meta, video: video, at: start, profile: model.profile)
            sending = nil
            if ok {
                dismiss()
                onSent()
            } else {
                failed = true
            }
        }
    }
}

/// The phone as the TV's remote.
struct CastRemote: View {
    @EnvironmentObject private var cast: CastService
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 26) {
                if let tv = cast.active {
                    let status = cast.statuses[tv.id]
                    Image(systemName: "tv").font(.system(size: 54, weight: .light)).foregroundStyle(Theme.ice).padding(.top, 20)
                    Text(tv.name).font(.title2.weight(.bold)).foregroundStyle(Theme.text)
                    if let title = status?.title { Text(title).font(.title3).foregroundStyle(Theme.text).multilineTextAlignment(.center) }
                    Text(stateText(status?.state)).font(.headline).foregroundStyle(Theme.muted)
                    if let s = status, s.duration > 0 {
                        VStack(spacing: 8) {
                            GeometryReader { g in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(Color.white.opacity(0.18))
                                    Capsule().fill(LinearGradient(colors: [Theme.ice, Theme.accent], startPoint: .leading, endPoint: .trailing))
                                        .frame(width: g.size.width * min(1, s.position / s.duration))
                                }
                            }
                            .frame(height: 6)
                            Text("\(clock(s.position)) / \(clock(s.duration))").font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
                        }
                        .frame(maxWidth: 520)
                    }
                    HStack(spacing: 28) {
                        remoteButton("gobackward.10", tr("player.back10")) { cast.command("seek", by: -10) }
                        remoteButton(status?.state == "playing" ? "pause.fill" : "play.fill", status?.state == "playing" ? tr("player.pause") : tr("title.play"), big: true) {
                            cast.command(status?.state == "playing" ? "pause" : "resume")
                        }
                        remoteButton("goforward.10", tr("player.forward10")) { cast.command("seek", by: 10) }
                    }
                    .padding(.top, 10)
                    Button {
                        cast.command("stop")
                        dismiss()
                    } label: {
                        Label(tr("cast.stop"), systemImage: "stop.fill")
                    }
                    .buttonStyle(OutlinePillStyle())
                } else {
                    Text(tr("cast.nothing")).font(.title3).foregroundStyle(Theme.muted).padding(.top, 60)
                }
                Spacer()
            }
            .padding(24)
            .frame(maxWidth: .infinity)
            .background(ScreenBackground())
            .navigationTitle(tr("cast.remote"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(tr("common.close")) { dismiss() } }
            }
            .task {
                cast.command("status")
            }
        }
        .preferredColorScheme(.dark)
    }

    private func stateText(_ state: String?) -> String {
        switch state {
        case "playing": return tr("cast.state.playing")
        case "paused": return tr("cast.state.paused")
        case "buffering", "loading": return tr("cast.state.loading")
        case "error": return tr("cast.state.error")
        case "idle": return tr("cast.state.idle")
        default: return tr("cast.state.waiting")
        }
    }

    private func remoteButton(_ icon: String, _ label: String, big: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: big ? 34 : 26, weight: .semibold))
                .foregroundStyle(big ? Theme.onAccent : Theme.text)
                .frame(width: big ? 92 : 72, height: big ? 92 : 72)
                .background(big ? AnyShapeStyle(LinearGradient(colors: [Color.white, Theme.ice], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(Theme.navy.opacity(0.8)), in: Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.2), lineWidth: 1))
        }
        .accessibilityLabel(label)
    }
}

/// While a TV is being controlled: a pill above the tab bar that opens the remote.
struct CastBar: View {
    @EnvironmentObject private var cast: CastService
    let open: () -> Void

    var body: some View {
        if let tv = cast.active {
            Button(action: open) {
                HStack(spacing: 12) {
                    Image(systemName: "tv").font(.title3)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr("cast.playingOn", ["tv": tv.name])).font(.headline)
                        if let title = cast.statuses[tv.id]?.title { Text(title).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(1) }
                    }
                    Spacer()
                    Image(systemName: "chevron.up").font(.headline)
                }
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 20)
                .frame(minHeight: 60)
                .background(Theme.indigo.opacity(0.95), in: Capsule())
                .overlay(Capsule().stroke(Theme.accent.opacity(0.6), lineWidth: 1))
                .shadow(color: Theme.violet.opacity(0.5), radius: 14)
            }
            .buttonStyle(.plain)
            .frame(maxWidth: 560)
            .padding(.horizontal, 24)
        }
    }
}
