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

/// A picture that fills exactly the space it is given (cropped, never wider than the screen).
struct FillImage: View {
    let url: URL?

    var body: some View {
        Color.clear
            .overlay(RemoteImage(url: url))
            .clipped()
    }
}

/// A film's backdrop that melts into the page: it fades out towards the bottom (and a little on
/// the left, behind the text) instead of ending in an edge.
struct FadingBackdrop: View {
    let url: URL?

    var body: some View {
        FillImage(url: url)
            .mask(
                LinearGradient(stops: [
                    .init(color: .black, location: 0),
                    .init(color: .black, location: 0.45),
                    .init(color: .black.opacity(0.6), location: 0.72),
                    .init(color: .clear, location: 1),
                ], startPoint: .top, endPoint: .bottom)
            )
            .overlay(LinearGradient(colors: [Theme.midnight.opacity(0.65), Theme.midnight.opacity(0.15), .clear], startPoint: .leading, endPoint: .trailing))
            .overlay(LinearGradient(colors: [Theme.midnight.opacity(0.45), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.22)))
    }
}

/// The fade used where a film's picture meets the page (Home banner, title page): solid at the
/// top, then fading slowly to nothing, so the page has no edge where the picture ends.
enum BackdropFade {
    static let mask = LinearGradient(stops: [
        .init(color: .black, location: 0),
        .init(color: .black, location: 0.42),
        .init(color: .black.opacity(0.55), location: 0.68),
        .init(color: .black.opacity(0.18), location: 0.85),
        .init(color: .clear, location: 1),
    ], startPoint: .top, endPoint: .bottom)

    /// Extra height below the banner over which the picture fades out.
    static let tail: CGFloat = 260
}

/// One film's picture with the slow fade and the darker left side behind the text.
struct BlendedBackdrop: View {
    let url: URL?

    var body: some View {
        FillImage(url: url)
            .mask(BackdropFade.mask)
            .overlay(LinearGradient(colors: [Theme.midnight.opacity(0.7), Theme.midnight.opacity(0.2), .clear], startPoint: .leading, endPoint: .trailing).mask(BackdropFade.mask))
            .allowsHitTesting(false)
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

/// Continue Watching: a wide picture with how far the viewer got and a play mark.
struct ContinueCard: View {
    let entry: ContinueEntry
    let progress: VideoProgress?
    var width: CGFloat = 400

    /// The first picture that can be shown: the episode still, the backdrop, then the poster.
    private var picture: URL? {
        [entry.thumbnail, entry.background, entry.poster].lazy.compactMap { SafeURL.https($0) }.first
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .bottom) {
                RemoteImage(url: picture)
                    .frame(width: width, height: width * 9 / 16 * 0.8)
                    .clipped()
                LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .center, endPoint: .bottom)
                HStack(alignment: .bottom) {
                    if let p = progress, p.duration > 0, p.position > 0 {
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Color.white.opacity(0.35))
                                Capsule().fill(LinearGradient(colors: [Theme.ice, Theme.accent], startPoint: .leading, endPoint: .trailing))
                                    .frame(width: geo.size.width * min(1, p.position / p.duration))
                            }
                        }
                        .frame(height: 5)
                    } else {
                        Spacer()
                    }
                    Image(systemName: "play.fill")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 42, height: 42)
                        .background(Color.black.opacity(0.45), in: Circle())
                        .overlay(Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.5))
                        .padding(.leading, 40)
                }
                .padding(14)
            }
            .frame(width: width, height: width * 9 / 16 * 0.8)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.14), lineWidth: 1))
            Text(entry.name)
                .font(.headline)
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .padding(.top, 4)
            if let s = entry.season, let e = entry.episode {
                Text("\(tr("title.season", ["n": String(s)])) · \(tr("title.episode", ["n": String(e)]))")
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            } else if let p = progress, p.duration > p.position, p.position > 0 {
                Text(tr("title.minLeft", ["min": String(Int((p.duration - p.position) / 60))]))
                    .font(.subheadline)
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
