import Foundation
import XCTest
@testable import RecuerdosCore

/// Policy-seam tests for `DailyAggregation`: the completed-day rule
/// (owner decision 2027-01-01 — steps/active energy/distance are one
/// daily total per metric per COMPLETED local day; the current local
/// day is excluded because its total is still growing), day-key
/// stability (the deterministic half of `(metric, day)` event
/// identity), and window edges. Synthetic dates only; no HealthKit.
final class DailyAggregationTests: XCTestCase {

    // MARK: - Helpers

    private func calendar(_ timeZoneIdentifier: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZoneIdentifier)!
        return calendar
    }

    private func date(
        _ year: Int, _ month: Int, _ day: Int,
        _ hour: Int = 0, _ minute: Int = 0, _ second: Int = 0,
        timeZone: String
    ) -> Date {
        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        components.hour = hour
        components.minute = minute
        components.second = second
        components.timeZone = TimeZone(identifier: timeZone)!
        return Calendar(identifier: .gregorian).date(from: components)!
    }

    // MARK: - Completed-day exclusion

    func testCurrentLocalDayIsExcludedWhenNowIsMidday() {
        let calendar = calendar("America/New_York")
        let now = date(2026, 1, 15, 14, 30, timeZone: "America/New_York")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)

        // The window ends at today's midnight: strictly before `now`,
        // so the still-growing current day can never be inside it.
        XCTAssertEqual(end, calendar.startOfDay(for: now))
        XCTAssertLessThan(end, now)

        // Yesterday is completed; today (starting at `end`) is not.
        let yesterday = date(2026, 1, 14, timeZone: "America/New_York")
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: yesterday, now: now, calendar: calendar))
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: end, now: now, calendar: calendar))
    }

    func testMidnightBoundaryBelongsToTheNewDay() {
        let calendar = calendar("UTC")
        let midnight = date(2026, 3, 10, 0, 0, 0, timeZone: "UTC")

        // Exactly at midnight, `now` opens the new day: the window end
        // is `now` itself.
        XCTAssertEqual(DailyAggregation.completedWindowEnd(for: midnight, calendar: calendar), midnight)

        let march8 = date(2026, 3, 8, 12, 0, timeZone: "UTC")
        let march9Evening = date(2026, 3, 9, 23, 59, 59, timeZone: "UTC")
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: march8, now: midnight, calendar: calendar))
        // March 9 just ended at midnight: it IS completed now, and is
        // the last completed day of the window.
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: march9Evening, now: midnight, calendar: calendar))
        // The day that opens at midnight is today — never completed.
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: midnight, now: midnight, calendar: calendar))

        // One second earlier the same rule holds: March 9 is still
        // "today", March 8 is completed.
        let justBefore = midnight.addingTimeInterval(-1)
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: march8, now: justBefore, calendar: calendar))
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: march9Evening, now: justBefore, calendar: calendar))
    }

    func testSpringForwardDayIsHandledByTheGivenCalendar() {
        // 2026-03-08: US DST spring-forward; that local day is 23 hours.
        let calendar = calendar("America/New_York")
        let now = date(2026, 3, 9, 12, 0, timeZone: "America/New_York")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)
        XCTAssertEqual(end, date(2026, 3, 9, 0, 0, timeZone: "America/New_York"))

        // One completed day inside the window: the short day measures
        // 23 hours, not 86,400 seconds.
        let start = DailyAggregation.completedWindowStart(days: 1, endingAt: end, calendar: calendar)
        XCTAssertEqual(start, date(2026, 3, 8, 0, 0, timeZone: "America/New_York"))
        XCTAssertEqual(end.timeIntervalSince(start), 23 * 3600, accuracy: 1)

        // Three days across the transition: March 6 (24h) + March 7
        // (24h) + March 8 (23h, the spring-forward day).
        let threeDayStart = DailyAggregation.completedWindowStart(days: 3, endingAt: end, calendar: calendar)
        XCTAssertEqual(threeDayStart, date(2026, 3, 6, 0, 0, timeZone: "America/New_York"))
        XCTAssertEqual(end.timeIntervalSince(threeDayStart), (24 + 24 + 23) * 3600, accuracy: 1)

        // Classification around the transition.
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: start, now: now, calendar: calendar))
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: end, now: now, calendar: calendar))
    }

    func testFallBackDayIsHandledByTheGivenCalendar() {
        // 2026-11-01: US DST fall-back; that local day is 25 hours.
        let calendar = calendar("America/New_York")
        let now = date(2026, 11, 2, 8, 0, timeZone: "America/New_York")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)
        let start = DailyAggregation.completedWindowStart(days: 1, endingAt: end, calendar: calendar)
        XCTAssertEqual(start, date(2026, 11, 1, 0, 0, timeZone: "America/New_York"))
        XCTAssertEqual(end.timeIntervalSince(start), 25 * 3600, accuracy: 1)
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: start, now: now, calendar: calendar))
    }

    // MARK: - Day-key stability

    func testDayKeyIsStableWithinALocalDay() {
        let calendar = calendar("Europe/Madrid")
        let midnight = date(2026, 6, 1, 0, 0, 0, timeZone: "Europe/Madrid")
        let noon = date(2026, 6, 1, 12, 0, 0, timeZone: "Europe/Madrid")
        let lastSecond = date(2026, 6, 1, 23, 59, 59, timeZone: "Europe/Madrid")

        let key = DailyAggregation.dayKey(for: noon, calendar: calendar)
        XCTAssertEqual(key, "2026-06-01")
        XCTAssertEqual(DailyAggregation.dayKey(for: midnight, calendar: calendar), key)
        XCTAssertEqual(DailyAggregation.dayKey(for: lastSecond, calendar: calendar), key)

        // The next local day keys differently, one second later.
        let nextDay = lastSecond.addingTimeInterval(1)
        XCTAssertEqual(DailyAggregation.dayKey(for: nextDay, calendar: calendar), "2026-06-02")
    }

    func testDayKeyFollowsTheGivenCalendarTimeZone() {
        // 2026-06-01T21:30Z is already June 2 in Tokyo (+09:00) but
        // still June 1 in UTC — the key names the LOCAL day.
        let instant = date(2026, 6, 1, 21, 30, timeZone: "UTC")
        XCTAssertEqual(DailyAggregation.dayKey(for: instant, calendar: calendar("UTC")), "2026-06-01")
        XCTAssertEqual(DailyAggregation.dayKey(for: instant, calendar: calendar("Asia/Tokyo")), "2026-06-02")
    }

    func testDayKeyIsStableAcrossTheFallBackFold() {
        // 2026-11-01 in New York: 01:30 happens twice (05:30Z EDT and
        // 06:30Z EST). Both instants name the same local day, so the
        // key — and any `(metric, day)` identity derived from it — is
        // stable across the fold.
        let calendar = calendar("America/New_York")
        let firstPass = date(2026, 11, 1, 5, 30, timeZone: "UTC")
        let secondPass = date(2026, 11, 1, 6, 30, timeZone: "UTC")
        XCTAssertEqual(DailyAggregation.dayKey(for: firstPass, calendar: calendar), "2026-11-01")
        XCTAssertEqual(DailyAggregation.dayKey(for: secondPass, calendar: calendar), "2026-11-01")
    }

    // MARK: - Window edges

    func testEmptyWindowYieldsNoDays() {
        let calendar = calendar("UTC")
        let now = date(2026, 5, 20, 9, 0, timeZone: "UTC")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)

        // Non-positive day counts collapse to the empty window: the
        // start equals the end, and the window's own end instant is
        // the start of the (unfinished) current day, never completed.
        XCTAssertEqual(DailyAggregation.completedWindowStart(days: 0, endingAt: end, calendar: calendar), end)
        XCTAssertEqual(DailyAggregation.completedWindowStart(days: -5, endingAt: end, calendar: calendar), end)
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: end, now: now, calendar: calendar))
    }

    func testSingleDayWindowContainsExactlyThePreviousDay() {
        let calendar = calendar("UTC")
        let now = date(2026, 5, 20, 9, 0, timeZone: "UTC")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)
        let start = DailyAggregation.completedWindowStart(days: 1, endingAt: end, calendar: calendar)

        XCTAssertEqual(start, date(2026, 5, 19, 0, 0, timeZone: "UTC"))
        XCTAssertEqual(end.timeIntervalSince(start), 86_400, accuracy: 1)
        XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: start, now: now, calendar: calendar))
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: end, now: now, calendar: calendar))
        XCTAssertEqual(DailyAggregation.dayKey(for: start, calendar: calendar), "2026-05-19")
    }

    func testNowInsideWindowDoesNotExtendIt() {
        // `now` sits in the middle of a 30-day window: the window still
        // ends at today's midnight, and every day from the window start
        // up to (but excluding) today is completed.
        let calendar = calendar("UTC")
        let now = date(2026, 5, 20, 15, 45, timeZone: "UTC")
        let end = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)
        let start = DailyAggregation.completedWindowStart(days: 30, endingAt: end, calendar: calendar)
        XCTAssertEqual(start, date(2026, 4, 20, 0, 0, timeZone: "UTC"))

        // Walk the window day by day: exactly 30 completed days.
        var cursor = start
        var dayCount = 0
        while cursor < end {
            XCTAssertTrue(DailyAggregation.isCompletedDay(dayStart: cursor, now: now, calendar: calendar))
            dayCount += 1
            cursor = calendar.date(byAdding: .day, value: 1, to: cursor)!
        }
        XCTAssertEqual(dayCount, 30)
        XCTAssertFalse(DailyAggregation.isCompletedDay(dayStart: end, now: now, calendar: calendar))
    }
}
