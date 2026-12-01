import SwiftUI

/// LUMIO's look on iPhone and iPad: the TV palette (src/styles/tokens.css), large text and big
/// touch targets so it stays easy for older viewers.
enum Theme {
    static let midnight = Color(red: 7 / 255, green: 7 / 255, blue: 26 / 255)
    static let navy = Color(red: 16 / 255, green: 17 / 255, blue: 43 / 255)
    static let indigo = Color(red: 27 / 255, green: 26 / 255, blue: 69 / 255)
    static let accent = Color(red: 143 / 255, green: 123 / 255, blue: 255 / 255)
    static let violet = Color(red: 155 / 255, green: 92 / 255, blue: 255 / 255)
    static let warm = Color(red: 255 / 255, green: 180 / 255, blue: 107 / 255)
    static let text = Color(red: 245 / 255, green: 245 / 255, blue: 252 / 255)
    static let muted = Color(red: 154 / 255, green: 157 / 255, blue: 189 / 255)
    static let border = Color(red: 42 / 255, green: 42 / 255, blue: 88 / 255)
    static let danger = Color(red: 255 / 255, green: 123 / 255, blue: 138 / 255)
    static let onAccent = Color(red: 11 / 255, green: 8 / 255, blue: 32 / 255)
    static let electric = Color(red: 76 / 255, green: 91 / 255, blue: 255 / 255)
    static let ice = Color(red: 220 / 255, green: 207 / 255, blue: 255 / 255)
    static let star = Color(red: 255 / 255, green: 204 / 255, blue: 77 / 255)

    static let avatarGradients: [[Color]] = [
        [violet, Color(red: 76 / 255, green: 91 / 255, blue: 1)],
        [warm, Color(red: 1, green: 123 / 255, blue: 138 / 255)],
        [Color(red: 111 / 255, green: 211 / 255, blue: 168 / 255), Color(red: 76 / 255, green: 91 / 255, blue: 1)],
        [Color(red: 242 / 255, green: 196 / 255, blue: 109 / 255), warm],
        [accent, Color(red: 220 / 255, green: 207 / 255, blue: 1)],
        [Color(red: 1, green: 123 / 255, blue: 138 / 255), violet],
    ]
}

/// The main filled button: large, high contrast.
struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.weight(.semibold))
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 24)
            .frame(minHeight: 56)
            .background(Theme.accent.opacity(configuration.isPressed ? 0.75 : 1), in: RoundedRectangle(cornerRadius: 14))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.weight(.medium))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 20)
            .frame(minHeight: 56)
            .background(Theme.indigo.opacity(configuration.isPressed ? 0.6 : 1), in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border, lineWidth: 1))
    }
}

/// Minutes and seconds as "1:02:03" / "4:05".
func clock(_ seconds: Double) -> String {
    let s = max(0, Int(seconds))
    let h = s / 3600, m = (s % 3600) / 60, sec = s % 60
    return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
}
