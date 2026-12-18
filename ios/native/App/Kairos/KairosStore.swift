import Foundation
import UserNotifications

// Données Kairos : un fichier JSON lisible écran verrouillé (après le premier déverrouillage), partagé par
// l'interface et les actions Raccourcis (même processus) au travers d'un acteur unique.
actor KairosStore {
    static let shared = KairosStore()
    /// Prévenu (interface) à chaque écriture
    static let changed = Notification.Name("kairosChanged")

    private var cached: KairosState?
    private let url: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Kairos", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true,
                                                 attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        return dir.appendingPathComponent("state.json")
    }()

    func state() -> KairosState {
        if let cached { return cached }
        var s = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(KairosState.self, from: $0) } ?? KairosState()
        s.normalize(.now)
        cached = s
        return s
    }

    /// Lecture-modification-écriture atomique
    @discardableResult
    func update<T>(_ change: (inout KairosState) throws -> T) rethrows -> T {
        var s = state()
        let result = try change(&s)
        if s != cached {
            cached = s
            if let data = try? JSONEncoder().encode(s) {
                try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
            NotificationCenter.default.post(name: Self.changed, object: nil)
        }
        return result
    }

    // MARK: Actions Raccourcis

    func startSession(_ id: String) async -> String {
        let now = Date.now
        let (previous, result, label) = update { (s: inout KairosState) -> (String?, KairosState.StartResult, String) in
            let prev = s.currentSession?.appID
            return (prev, s.start(id, at: now), s.app(id)?.label ?? "")
        }
        if let previous { Self.cancelEndAlert(previous) }
        switch result {
        case .ok(let left):
            if left != KairosState.unlimited { await Self.scheduleEndAlert(id, label: label, in: left) }
            return "ok"
        case .unknown: return "ok"   // app inconnue : on ne bloque pas
        case .blocked: return "blocked"
        }
    }

    func endSession(_ id: String?) {
        let closed = update { (s: inout KairosState) -> String? in
            let open = s.currentSession?.appID
            return s.end(id, at: .now) != nil ? open : nil
        }
        if let closed { Self.cancelEndAlert(closed) }
    }

    func remainingMinutes(_ id: String) -> Int {
        let s = state()
        let left = s.remaining(id)
        if left == KairosState.unlimited { return 24 * 60 }
        return max(0, (left - s.liveSeconds(id, now: .now)) / 60)
    }

    /// Toucher la notification « Limite atteinte » : l'écran de blocage s'affiche à l'ouverture
    func markBlocked(_ id: String) {
        update { (s: inout KairosState) in
            s.settings.lastBlockedAppID = id
            s.settings.lastBlockedAt = .now
            s.record(.now, "notif", "\(s.app(id)?.label ?? "?") — ouverte")
        }
    }

    // MARK: Notification de fin de limite

    nonisolated static func alertID(_ app: String) -> String { "kairos.end.\(app)" }

    static func scheduleEndAlert(_ id: String, label: String, in seconds: Int) async {
        let content = UNMutableNotificationContent()
        content.title = "Limite atteinte — \(label)"
        content.body = "Quitte l’app. Touche pour ouvrir Kairos."
        content.sound = .default
        content.userInfo = ["kairos": id]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: Double(max(1, seconds)), repeats: false)
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: alertID(id), content: content, trigger: trigger))
    }

    nonisolated static func cancelEndAlert(_ id: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [alertID(id)])
    }
}
