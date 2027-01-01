#if canImport(SwiftUI)
import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        Group {
            if model.isAuthenticated {
                MainTabView()
            } else {
                LoginView()
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.isAuthenticated)
    }
}

struct LoginView: View {
    @EnvironmentObject private var model: AppModel
    @State private var loginName = ""
    @State private var password = ""
    @FocusState private var focusedField: Field?

    private enum Field: Hashable { case server, login, password }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Recuerdos")
                        .font(.largeTitle.bold())
                    Text("Private household finance and health record. Sign in to your own Recuerdos server.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .listRowBackground(Color.clear)

                Section("Server") {
                    TextField("https://recuerdos.example", text: $model.serverURLText)
                        .textContentType(.URL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focusedField, equals: .server)
                    Text("HTTPS is required (plain HTTP only for localhost).")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("Account") {
                    TextField("Login name", text: $loginName)
                        .textContentType(.username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focusedField, equals: .login)
                    SecureField("Password", text: $password)
                        .textContentType(.password)
                        .focused($focusedField, equals: .password)
                        .onSubmit { submit() }
                }

                if let error = model.authError {
                    Section {
                        Text(error)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button {
                        submit()
                    } label: {
                        HStack {
                            Spacer()
                            if model.isAuthenticating {
                                ProgressView()
                            } else {
                                Text("Sign in").bold()
                            }
                            Spacer()
                        }
                    }
                    .disabled(model.isAuthenticating || loginName.isEmpty || password.isEmpty)
                }
            }
            .navigationTitle("Recuerdos")
        }
    }

    private func submit() {
        focusedField = nil
        Task {
            await model.login(loginName: loginName, password: password)
            password = ""
        }
    }
}
#endif
