#if canImport(SwiftUI)
import Foundation
import RecuerdosCore

enum MoneyFormat {
    /// Formats integer minor units with the currency code supplied by the
    /// server; never uses binary floating point for the value itself.
    static func format(minor: Int64, currencyCode: String) -> String {
        let value = Decimal(minor) / Decimal(100)
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currencyCode
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 2
        return formatter.string(from: value as NSDecimalNumber) ?? "\(value) \(currencyCode)"
    }
}

enum DisplayDate {
    private static let dateTimeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter
    }()

    private static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter
    }()

    private static let timeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter
    }()

    static func dateTime(_ iso: String?) -> String {
        guard let iso, let date = RFC3339.parse(iso) else { return "—" }
        return dateTimeFormatter.string(from: date)
    }

    static func day(_ iso: String?) -> String {
        guard let iso, let date = RFC3339.parse(iso) else { return "—" }
        return dayFormatter.string(from: date)
    }

    static func time(_ iso: String?) -> String {
        guard let iso, let date = RFC3339.parse(iso) else { return "—" }
        return timeFormatter.string(from: date)
    }

    static func shortDateTime(_ iso: String) -> String {
        guard let date = RFC3339.parse(iso) else { return iso }
        return dateTimeFormatter.string(from: date)
    }
}
#endif
