import Foundation
import FinTrackCore

/// Seyahatler (web trips.store + useTripInput)
extension AppModel {
    /// Seyahat hesabının girdisi. "Tüm alanlar" görünümünde bir seyahat yalnız kendi
    /// alanının harcamalarını sayar.
    public func tripInput(_ trip: Trip) -> Trips.Input {
        let ws = trip.workspaceId ?? defaultWorkspaceId
        let txs = isAllWorkspaces ? reportTransactions.filter { ($0.workspaceId ?? defaultWorkspaceId) == ws } : reportTransactions
        return Trips.Input(transactions: txs, recurring: recurring, fx: fx)
    }

    /// Yeni seyahat ya da düzenleme (tüm alanlar). Yeni seyahat aktif alana yazılır.
    public func saveTrip(_ t: Trip) async throws {
        var out = t
        if out.raw["workspaceId"] == nil { out.raw["workspaceId"] = JSONValue(activeWorkspaceId) }
        if out.createdAt.isEmpty { out.createdAt = Self.nowISO() }
        try await write(out, in: \.trips)
    }

    public func deleteTrip(_ t: Trip) async throws {
        var raw = t.raw
        raw["deleted_at"] = .string(Self.nowISO())
        try await write(Trip(raw: raw), in: \.trips)
    }
}
