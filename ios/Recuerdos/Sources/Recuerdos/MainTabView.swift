#if canImport(SwiftUI)
import SwiftUI
import RecuerdosCore

struct MainTabView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        TabView {
            FinanceView()
                .tabItem { Label("Finance", systemImage: "banknote") }
            HealthView()
                .tabItem { Label("Health", systemImage: "heart.text.square") }
            ScaleView()
                .tabItem { Label("Scale", systemImage: "scalemass") }
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gearshape") }
        }
    }
}

/// Presentation model for a truthful sync-state banner.
struct BannerInfo {
    let title: String
    let detail: String?
    let tint: Color
    let systemImage: String
}

/// Truthful sync-state banner shared by the data tabs.
struct SyncStatusBanner: View {
    let title: String
    let detail: String?
    let tint: Color
    let systemImage: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: systemImage)
                .foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
    }
}

struct FinanceView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                if let banner = model.financeBanner {
                    Section {
                        SyncStatusBanner(
                            title: banner.title,
                            detail: banner.detail,
                            tint: banner.tint,
                            systemImage: banner.systemImage
                        )
                        .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                    }
                    .listRowBackground(Color.clear)
                }

                if let pendingText = model.financePendingText {
                    Section("Pending changes") {
                        Text(pendingText).font(.subheadline)
                    }
                }

                if let snapshot = model.financeSnapshot {
                    let set = snapshot.workingSet
                    Section("Overview") {
                        HStack {
                            VStack(alignment: .leading) {
                                Text("Total balance")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                Text(MoneyFormat.format(minor: set.summary.totalBalanceMinor, currencyCode: set.summary.currencyCode))
                                    .font(.title2.bold())
                            }
                            Spacer()
                        }
                        HStack {
                            statBlock("Income", minor: set.summary.incomeMinor, currency: set.summary.currencyCode, color: .green)
                            Divider()
                            statBlock("Expense", minor: set.summary.expenseMinor, currency: set.summary.currencyCode, color: .red)
                            Divider()
                            statBlock("Net", minor: set.summary.netMinor, currency: set.summary.currencyCode, color: .primary)
                        }
                        .font(.subheadline)
                    }

                    Section("Accounts") {
                        if set.accounts.isEmpty {
                            Text("No accounts yet").foregroundStyle(.secondary)
                        }
                        ForEach(set.accounts) { account in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(account.name).font(.headline)
                                    Text(account.type.replacingOccurrences(of: "_", with: " "))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(MoneyFormat.format(minor: account.balanceMinor, currencyCode: account.currencyCode))
                                        .font(.body.weight(.medium))
                                    if account.visibility == "private" {
                                        Label("Private", systemImage: "lock.fill")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }

                    Section("Recent transactions") {
                        if set.transactions.isEmpty {
                            Text("No transactions yet").foregroundStyle(.secondary)
                        }
                        ForEach(set.transactions.prefix(50)) { tx in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(tx.description.isEmpty ? tx.type : tx.description)
                                        .font(.body)
                                    Text("\(tx.accountName) · \(DisplayDate.day(tx.transactionDate))")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(MoneyFormat.format(minor: tx.amountMinor, currencyCode: tx.currencyCode))
                                    .font(.body.monospacedDigit())
                            }
                        }
                    }
                } else if !model.isLoadingFinance {
                    Section {
                        ContentUnavailableView(
                            "No saved finance data",
                            systemImage: "banknote",
                            description: Text("Pull to refresh when online. Data is only available after a successful signed-in sync.")
                        )
                    }
                    .listRowBackground(Color.clear)
                }
            }
            .navigationTitle("Finance")
            .refreshable { await model.syncFinance() }
            .overlay {
                if model.isLoadingFinance && model.financeSnapshot == nil {
                    ProgressView("Loading…")
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await model.syncFinance() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(model.isLoadingFinance)
                }
            }
        }
    }

    private func statBlock(_ title: String, minor: Int64, currency: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(MoneyFormat.format(minor: minor, currencyCode: currency))
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
#endif
