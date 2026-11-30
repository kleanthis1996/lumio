import SwiftUI

/// A picture from an addon (https only), with a calm placeholder while it loads or when missing.
struct RemoteImage: View {
    let url: URL?
    var contentMode: ContentMode = .fill

    var body: some View {
        AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.2))) { phase in
            switch phase {
            case .success(let image):
                image.resizable().aspectRatio(contentMode: contentMode)
            default:
                LinearGradient(colors: [Theme.indigo, Theme.navy], startPoint: .topLeading, endPoint: .bottomTrailing)
            }
        }
    }
}

struct PosterCard: View {
    let meta: MetaPreview
    var width: CGFloat = 150

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                RemoteImage(url: meta.poster)
                if meta.poster == nil {
                    Text(meta.name)
                        .font(.headline)
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .padding(8)
                }
            }
            .frame(width: width, height: width * 1.5)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border, lineWidth: 1))
            Text(meta.name)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Theme.text)
                .lineLimit(2, reservesSpace: true)
                .frame(width: width, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Continue Watching: a wide picture with how far the viewer got.
struct ContinueCard: View {
    let entry: ContinueEntry
    let progress: VideoProgress?
    var width: CGFloat = 280

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottom) {
                RemoteImage(url: SafeURL.https(entry.thumbnail ?? entry.background ?? entry.poster))
                    .frame(width: width, height: width * 9 / 16)
                    .clipped()
                if let p = progress, p.duration > 0, p.position > 0 {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Rectangle().fill(Color.black.opacity(0.5))
                            Rectangle().fill(Theme.accent).frame(width: geo.size.width * min(1, p.position / p.duration))
                        }
                    }
                    .frame(height: 6)
                }
            }
            .frame(width: width, height: width * 9 / 16)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border, lineWidth: 1))
            Text(entry.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
            if let s = entry.season, let e = entry.episode {
                Text("\(tr("title.season", ["n": String(s)])) · \(tr("title.episode", ["n": String(e)]))")
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            } else if let p = progress, p.duration > p.position, p.position > 0 {
                Text(tr("title.minLeft", ["min": String(Int((p.duration - p.position) / 60))]))
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
            }
        }
        .frame(width: width, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The circle with a profile's first letter.
struct Avatar: View {
    let name: String
    let index: Int
    var size: CGFloat = 120

    var body: some View {
        let colors = Theme.avatarGradients[abs(index) % Theme.avatarGradients.count]
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.22)
                .fill(LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing))
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: size * 0.45, weight: .bold))
                .foregroundStyle(Theme.onAccent)
        }
        .frame(width: size, height: size)
    }
}

/// A message with a "Try again" button.
struct ErrorBox: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Text(message)
                .font(.title3)
                .foregroundStyle(Theme.text)
                .multilineTextAlignment(.center)
            Button(tr("common.tryAgain"), action: retry)
                .buttonStyle(PrimaryButtonStyle())
        }
        .padding(24)
    }
}
