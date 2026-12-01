import SwiftUI

struct SignInView: View {
    @EnvironmentObject private var model: AppModel
    @State private var email = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var working = false
    @State private var message: String?
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        ZStack {
            ScreenBackground(planet: true)
            ScrollView {
                VStack(spacing: 22) {
                    LumioLogo(height: 52)
                        .padding(.top, 90)
                    Text(tr("signin.title"))
                        .font(.system(size: 44, weight: .bold))
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .padding(.top, 36)
                    Text(tr("signin.hint"))
                        .font(.title3)
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 620)

                    GlassPanel(cornerRadius: 26) {
                        VStack(spacing: 18) {
                            field(icon: "envelope") {
                                TextField("", text: $email, prompt: Text(tr("signin.email")).foregroundColor(Theme.muted))
                                    .textContentType(.username)
                                    .keyboardType(.emailAddress)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .submitLabel(.next)
                                    .focused($focus, equals: .email)
                                    .onSubmit { focus = .password }
                            }
                            field(icon: "lock") {
                                Group {
                                    if showPassword {
                                        TextField("", text: $password, prompt: Text(tr("signin.password")).foregroundColor(Theme.muted))
                                    } else {
                                        SecureField("", text: $password, prompt: Text(tr("signin.password")).foregroundColor(Theme.muted))
                                    }
                                }
                                .textContentType(.password)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .submitLabel(.go)
                                .focused($focus, equals: .password)
                                .onSubmit { submit() }
                                Button {
                                    showPassword.toggle()
                                } label: {
                                    Image(systemName: showPassword ? "eye" : "eye.slash").font(.title3).foregroundStyle(Theme.text.opacity(0.85))
                                }
                                .accessibilityLabel(tr(showPassword ? "signin.hidePassword" : "signin.showPassword"))
                            }
                            if let message {
                                Text(tr(message))
                                    .font(.body)
                                    .foregroundStyle(Theme.danger)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            Button(action: submit) {
                                HStack(spacing: 10) {
                                    if working { ProgressView().tint(Theme.onAccent) }
                                    Text(working ? tr("signin.working") : tr("signin.button"))
                                    if !working { Image(systemName: "arrow.right") }
                                }
                                .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(PlayPillStyle())
                            .disabled(working || email.isEmpty || password.isEmpty)
                        }
                        .padding(26)
                    }
                    .frame(maxWidth: 620)
                    .padding(.top, 20)

                    HStack(alignment: .top, spacing: 20) {
                        feature("square.stack.3d.up", tr("signin.feature.addons"), tr("signin.feature.addonsHint"))
                        feature("person", tr("signin.feature.profiles"), tr("signin.feature.profilesHint"))
                        feature("play.rectangle", tr("signin.feature.continue"), tr("signin.feature.continueHint"))
                    }
                    .frame(maxWidth: 680)
                    .padding(.top, 30)

                    VStack(spacing: 10) {
                        Label(tr("signin.privacy"), systemImage: "checkmark.shield")
                        Text(tr("settings.notStremio"))
                    }
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .padding(.top, 30)
                    .padding(.bottom, 220)
                }
                .padding(.horizontal, 28)
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func field<Content: View>(icon: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 16) {
            Image(systemName: icon).font(.title3).foregroundStyle(Theme.text.opacity(0.85)).frame(width: 28)
            content()
        }
        .font(.title3)
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 20)
        .frame(minHeight: 62)
        .background(Theme.midnight.opacity(0.55), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.14), lineWidth: 1))
    }

    private func feature(_ icon: String, _ title: String, _ hint: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon).font(.system(size: 32, weight: .light)).foregroundStyle(Theme.ice)
            Text(title).font(.headline).foregroundStyle(Theme.text).multilineTextAlignment(.center)
            Text(hint).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }

    private func submit() {
        guard !working, !email.isEmpty, !password.isEmpty else { return }
        working = true
        message = nil
        Task {
            let result = await model.signIn(email: email, password: password)
            working = false
            password = ""
            message = result
        }
    }
}

struct FieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.title3)
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 18)
            .frame(minHeight: 58)
            .background(Theme.midnight.opacity(0.55), in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.14), lineWidth: 1))
    }
}
