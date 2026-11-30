import SwiftUI

struct SignInView: View {
    @EnvironmentObject private var model: AppModel
    @State private var email = ""
    @State private var password = ""
    @State private var working = false
    @State private var message: String?
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("LUMIO")
                    .font(.system(size: 44, weight: .heavy))
                    .foregroundStyle(LinearGradient(colors: [Theme.accent, Theme.warm], startPoint: .leading, endPoint: .trailing))
                Text(tr("signin.title"))
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Theme.text)
                Text(tr("signin.hint"))
                    .font(.title3)
                    .foregroundStyle(Theme.muted)

                VStack(alignment: .leading, spacing: 8) {
                    Text(tr("signin.email")).font(.headline).foregroundStyle(Theme.text)
                    TextField("", text: $email)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.next)
                        .focused($focus, equals: .email)
                        .onSubmit { focus = .password }
                        .modifier(FieldStyle())
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text(tr("signin.password")).font(.headline).foregroundStyle(Theme.text)
                    SecureField("", text: $password)
                        .textContentType(.password)
                        .submitLabel(.go)
                        .focused($focus, equals: .password)
                        .onSubmit { submit() }
                        .modifier(FieldStyle())
                }

                if let message {
                    Text(tr(message))
                        .font(.body)
                        .foregroundStyle(Theme.danger)
                        .accessibilityAddTraits(.isStaticText)
                }

                Button(action: submit) {
                    HStack {
                        if working { ProgressView().tint(Theme.onAccent) }
                        Text(working ? tr("signin.working") : tr("signin.button"))
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(working || email.isEmpty || password.isEmpty)

                Text(tr("signin.privacy"))
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                Text(tr("settings.notStremio"))
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: 560)
            .padding(32)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.midnight.ignoresSafeArea())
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
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(Theme.navy, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border, lineWidth: 1))
    }
}
