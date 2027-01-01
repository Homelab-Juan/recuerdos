import Foundation

// MARK: - Finance read DTOs (server contract)

public struct AccountDTO: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var type: String
    public var currencyCode: String
    public var visibility: String
    public var ownerUserId: String?
    public var openingBalanceMinor: Int64
    public var balanceMinor: Int64
    public var archivedAt: String?
    public var createdBy: String
    public var createdAt: String
    public var updatedAt: String
    public var revision: Int64
    public var replayed: Bool?
    public var creditLimitMinor: Int64?
    public var paymentAccountId: String?
    public var paymentAccountVisible: Bool?
    public var closingDay: Int?
    public var paymentDelayDays: Int?
    public var autoSettle: Bool?
    public var outstandingMinor: Int64?
    public var availableCreditMinor: Int64?
    public var usedCreditMinor: Int64?
    public var overLimitMinor: Int64?

    public init(
        id: String, name: String, type: String, currencyCode: String, visibility: String,
        ownerUserId: String? = nil, openingBalanceMinor: Int64, balanceMinor: Int64,
        archivedAt: String? = nil, createdBy: String, createdAt: String, updatedAt: String,
        revision: Int64, replayed: Bool? = nil, creditLimitMinor: Int64? = nil,
        paymentAccountId: String? = nil, paymentAccountVisible: Bool? = nil,
        closingDay: Int? = nil, paymentDelayDays: Int? = nil, autoSettle: Bool? = nil,
        outstandingMinor: Int64? = nil, availableCreditMinor: Int64? = nil,
        usedCreditMinor: Int64? = nil, overLimitMinor: Int64? = nil
    ) {
        self.id = id; self.name = name; self.type = type; self.currencyCode = currencyCode
        self.visibility = visibility; self.ownerUserId = ownerUserId
        self.openingBalanceMinor = openingBalanceMinor; self.balanceMinor = balanceMinor
        self.archivedAt = archivedAt; self.createdBy = createdBy
        self.createdAt = createdAt; self.updatedAt = updatedAt; self.revision = revision
        self.replayed = replayed; self.creditLimitMinor = creditLimitMinor
        self.paymentAccountId = paymentAccountId; self.paymentAccountVisible = paymentAccountVisible
        self.closingDay = closingDay; self.paymentDelayDays = paymentDelayDays
        self.autoSettle = autoSettle; self.outstandingMinor = outstandingMinor
        self.availableCreditMinor = availableCreditMinor; self.usedCreditMinor = usedCreditMinor
        self.overLimitMinor = overLimitMinor
    }
}

public struct TransactionDTO: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var accountId: String
    public var accountName: String
    public var accountVisibility: String
    public var type: String
    public var amountMinor: Int64
    public var currencyCode: String
    public var transactionDate: String
    public var description: String
    public var payeeId: String?
    public var payeeName: String?
    public var categoryId: String?
    public var categoryName: String?
    public var transferId: String?
    public var counterpartAccountId: String?
    public var counterpartAccountName: String?
    public var counterpartTransactionId: String?
    public var createdBy: String
    public var updatedBy: String
    public var createdAt: String
    public var updatedAt: String
    public var revision: Int64
    public var voidedAt: String?
    public var voidedBy: String?
    public var replayed: Bool?

    public init(
        id: String, accountId: String, accountName: String, accountVisibility: String,
        type: String, amountMinor: Int64, currencyCode: String, transactionDate: String,
        description: String, payeeId: String? = nil, payeeName: String? = nil,
        categoryId: String? = nil, categoryName: String? = nil, transferId: String? = nil,
        counterpartAccountId: String? = nil, counterpartAccountName: String? = nil,
        counterpartTransactionId: String? = nil, createdBy: String, updatedBy: String,
        createdAt: String, updatedAt: String, revision: Int64,
        voidedAt: String? = nil, voidedBy: String? = nil, replayed: Bool? = nil
    ) {
        self.id = id; self.accountId = accountId; self.accountName = accountName
        self.accountVisibility = accountVisibility; self.type = type
        self.amountMinor = amountMinor; self.currencyCode = currencyCode
        self.transactionDate = transactionDate; self.description = description
        self.payeeId = payeeId; self.payeeName = payeeName
        self.categoryId = categoryId; self.categoryName = categoryName
        self.transferId = transferId
        self.counterpartAccountId = counterpartAccountId
        self.counterpartAccountName = counterpartAccountName
        self.counterpartTransactionId = counterpartTransactionId
        self.createdBy = createdBy; self.updatedBy = updatedBy
        self.createdAt = createdAt; self.updatedAt = updatedAt
        self.revision = revision; self.voidedAt = voidedAt
        self.voidedBy = voidedBy; self.replayed = replayed
    }
}

public struct CategoryDTO: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var groupId: String?
    public var name: String
    public var kind: String
    public var sortOrder: Int64
    public var archivedAt: String?
    public var createdBy: String
    public var createdAt: String
    public var updatedAt: String
    public var revision: Int64
}

public struct CategoryGroupDTO: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var sortOrder: Int64
    public var archivedAt: String?
    public var createdBy: String
    public var createdAt: String
    public var updatedAt: String
    public var revision: Int64
}

public struct PayeeDTO: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var scope: String
    public var ownerUserId: String?
    public var archivedAt: String?
    public var createdBy: String
    public var createdAt: String
    public var updatedAt: String
    public var revision: Int64
}

public struct CategoryTotalDTO: Codable, Equatable, Sendable {
    public var categoryId: String
    public var categoryName: String
    public var kind: String
    public var incomeMinor: Int64
    public var expenseMinor: Int64
}

public struct SummaryDTO: Codable, Equatable, Sendable {
    public var currencyCode: String
    public var totalBalanceMinor: Int64
    public var sharedBalanceMinor: Int64
    public var privateBalanceMinor: Int64
    public var incomeMinor: Int64
    public var expenseMinor: Int64
    public var netMinor: Int64
    public var byCategory: [CategoryTotalDTO]
    public var recentTransactions: [TransactionDTO]
    public var from: String?
    public var to: String?
}

struct AccountsResponse: Codable, Sendable { var accounts: [AccountDTO] }
public struct TransactionsResponse: Codable, Sendable {
    public var transactions: [TransactionDTO]
    public var nextCursor: String?
    public init(transactions: [TransactionDTO], nextCursor: String? = nil) {
        self.transactions = transactions
        self.nextCursor = nextCursor
    }
}
struct CategoriesResponse: Codable, Sendable { var categories: [CategoryDTO] }
struct CategoryGroupsResponse: Codable, Sendable { var categoryGroups: [CategoryGroupDTO] }
struct PayeesResponse: Codable, Sendable { var payees: [PayeeDTO] }

public struct FinanceWorkingSet: Codable, Equatable, Sendable {
    public var accounts: [AccountDTO]
    public var transactions: [TransactionDTO]
    public var categories: [CategoryDTO]
    public var categoryGroups: [CategoryGroupDTO]
    public var payees: [PayeeDTO]
    public var summary: SummaryDTO

    public init(
        accounts: [AccountDTO], transactions: [TransactionDTO],
        categories: [CategoryDTO], categoryGroups: [CategoryGroupDTO],
        payees: [PayeeDTO], summary: SummaryDTO
    ) {
        self.accounts = accounts
        self.transactions = transactions
        self.categories = categories
        self.categoryGroups = categoryGroups
        self.payees = payees
        self.summary = summary
    }
}

// MARK: - API client

public struct FinanceAPI: Sendable {
    public let client: APIClient

    public init(client: APIClient) {
        self.client = client
    }

    public func accounts(includeArchived: Bool = true) async throws -> [AccountDTO] {
        var query: [URLQueryItem] = []
        if includeArchived { query.append(URLQueryItem(name: "archived", value: "true")) }
        let response: AccountsResponse = try await client.request(
            "GET", path: "/api/v1/finance/accounts", query: query
        )
        return response.accounts
    }

    public func transactions(
        limit: Int = 200,
        cursor: String? = nil,
        accountId: String? = nil,
        from: String? = nil,
        to: String? = nil,
        categoryId: String? = nil,
        payeeId: String? = nil,
        type: String? = nil
    ) async throws -> TransactionsResponse {
        var query = [URLQueryItem(name: "limit", value: String(min(max(limit, 1), 200)))]
        if let cursor, !cursor.isEmpty { query.append(URLQueryItem(name: "cursor", value: cursor)) }
        if let accountId { query.append(URLQueryItem(name: "accountId", value: accountId)) }
        if let from { query.append(URLQueryItem(name: "from", value: from)) }
        if let to { query.append(URLQueryItem(name: "to", value: to)) }
        if let categoryId { query.append(URLQueryItem(name: "categoryId", value: categoryId)) }
        if let payeeId { query.append(URLQueryItem(name: "payeeId", value: payeeId)) }
        if let type { query.append(URLQueryItem(name: "type", value: type)) }
        return try await client.request("GET", path: "/api/v1/finance/transactions", query: query)
    }

    public func summary(from: String? = nil, to: String? = nil) async throws -> SummaryDTO {
        var query: [URLQueryItem] = []
        if let from { query.append(URLQueryItem(name: "from", value: from)) }
        if let to { query.append(URLQueryItem(name: "to", value: to)) }
        return try await client.request("GET", path: "/api/v1/finance/summary", query: query)
    }

    public func categories() async throws -> [CategoryDTO] {
        let response: CategoriesResponse = try await client.request("GET", path: "/api/v1/finance/categories")
        return response.categories
    }

    public func categoryGroups() async throws -> [CategoryGroupDTO] {
        let response: CategoryGroupsResponse = try await client.request("GET", path: "/api/v1/finance/category-groups")
        return response.categoryGroups
    }

    public func payees() async throws -> [PayeeDTO] {
        let response: PayeesResponse = try await client.request("GET", path: "/api/v1/finance/payees")
        return response.payees
    }

    /// Bounded working-set refetch (ADR 0034 D1): accounts, 200 newest
    /// transactions, categories/groups/payees and summary. Each call
    /// requires the server; offline callers keep the persisted snapshot.
    public func fetchWorkingSet(
        summaryFrom: String? = nil,
        summaryTo: String? = nil
    ) async throws -> FinanceWorkingSet {
        async let accounts = accounts(includeArchived: true)
        async let transactions = transactions(limit: 200)
        async let categories = categories()
        async let groups = categoryGroups()
        async let payees = payees()
        async let summary = summary(from: summaryFrom, to: summaryTo)
        return FinanceWorkingSet(
            accounts: try await accounts,
            transactions: try await transactions.transactions,
            categories: try await categories,
            categoryGroups: try await groups,
            payees: try await payees,
            summary: try await summary
        )
    }
}
