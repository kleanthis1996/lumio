import SwiftUI
import WebKit

/// Trailers inside LUMIO, with sound, through LUMIO's trailer page (docs/player/trailer.html on
/// GitHub Pages, the same page the LG TVs use): a YouTube player embedded by a real web origin.
struct TrailerScreen: View {
    let youtubeId: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.black.ignoresSafeArea()
            if let url = Self.pageURL(youtubeId) {
                TrailerWebView(url: url).ignoresSafeArea(edges: .bottom)
            }
            Button {
                dismiss()
            } label: {
                Label(tr("common.close"), systemImage: "xmark")
                    .font(.title3.weight(.semibold))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 48)
                    .background(Theme.indigo, in: Capsule())
            }
            .foregroundStyle(Theme.text)
            .padding(16)
        }
        .statusBarHidden(true)
    }

    static func pageURL(_ id: String) -> URL? {
        guard id.count >= 6, id.count <= 20, id.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }) else { return nil }
        var c = URLComponents(string: "https://kleanthis1996.github.io/lumio/player/trailer.html")
        c?.queryItems = [URLQueryItem(name: "v", value: id), URLQueryItem(name: "mute", value: "0")]
        return c?.url
    }
}

struct TrailerWebView: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}
