import SwiftUI
import WebKit

/// Trailers inside LUMIO, with sound: YouTube's own player (privacy mode) in a small page made by
/// the app, so it works even when LUMIO's online trailer page (GitHub Pages) is not published.
struct TrailerScreen: View {
    let youtubeId: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.black.ignoresSafeArea()
            if Self.isYouTubeId(youtubeId) {
                TrailerWebView(youtubeId: youtubeId).ignoresSafeArea(edges: .bottom)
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

    static func isYouTubeId(_ id: String) -> Bool {
        id.count >= 6 && id.count <= 20 && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }
}

/// YouTube's own embedded player (privacy mode), in a small page that carries LUMIO's web address
/// as its origin; YouTube refuses embeds that have none (error 153).
struct TrailerWebView: UIViewRepresentable {
    let youtubeId: String

    /// LUMIO's own address (GitHub Pages of the project), used only as the page's origin.
    static let origin = "https://kleanthis1996.github.io"

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        let originParam = Self.origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let src = "https://www.youtube-nocookie.com/embed/\(youtubeId)?autoplay=1&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3&origin=\(originParam)"
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>html,body{margin:0;height:100%;background:#000}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>
        </head><body><iframe src="\(src)" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>
        """
        view.loadHTMLString(html, baseURL: URL(string: Self.origin + "/lumio/player/"))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}
