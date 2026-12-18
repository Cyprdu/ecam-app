import SwiftUI
import UserNotifications

struct KairosVerse: Decodable, Identifiable { var id: String; var ref: String; var text: String; var theme: String }

// État affiché : recopié depuis KairosStore à chaque changement et à chaque retour au premier plan
@MainActor final class KairosModel: ObservableObject {
    static let shared = KairosModel()
    @Published private(set) var state = KairosState()
    @Published private(set) var codeSet = CodeVault.isSet
    /// Écran de blocage en cours : app et verset (fixe tant qu'il est affiché)
    @Published private(set) var blocked: (app: BlockedApp, verse: KairosVerse)?
    @Published var notifStatus: UNAuthorizationStatus = .authorized

    let verses: [KairosVerse] = {
        guard let url = Bundle.main.url(forResource: "kairos-verses", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([KairosVerse].self, from: data)) ?? []
    }()

    var isBlocking: Bool { blocked != nil }

    private init() {
        NotificationCenter.default.addObserver(forName: KairosStore.changed, object: nil, queue: .main) { _ in
            Task { @MainActor in await KairosModel.shared.reload() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await KairosModel.shared.reload() }
        }
        // Quitter Jarvis retire l'écran noir : il revient seulement si l'automatisation le redemande
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in KairosModel.shared.blocked = nil }
        }
        Task { await reload() }
    }

    func reload() async {
        await KairosStore.shared.update { (s: inout KairosState) in s.normalize(.now) }
        state = await KairosStore.shared.state()
        codeSet = CodeVault.isSet
        notifStatus = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        await refreshBlocked()
    }

    /// Faut-il montrer l'écran noir ? (Jarvis ouvert par le raccourci, ou notification touchée)
    func refreshBlocked() async {
        var id = state.shouldBlock(now: .now)
        if id == nil, let b = blocked, state.settings.lastBlockedAppID == b.app.id, state.isOver(b.app.id, now: .now) { id = b.app.id } // reste affiché
        guard let id, let app = state.app(id) else { blocked = nil; return }
        if blocked?.app.id == id { return }
        let ids = verses.map(\.id)
        let picked = await KairosStore.shared.update { (s: inout KairosState) in s.pickVerse(from: ids) }
        guard let verse = verses.first(where: { $0.id == picked }) ?? verses.first else { blocked = nil; return }
        blocked = (app, verse)
    }

    /// Aperçu depuis les réglages
    func previewVerse() -> KairosVerse? { verses.randomElement() }

    func update(_ change: @escaping (inout KairosState) -> Void) {
        Task { await KairosStore.shared.update { (s: inout KairosState) in change(&s) } }
    }

    func codeSaved() { codeSet = CodeVault.isSet }

    func requestNotifications() {
        Task {
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            notifStatus = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        }
    }

    /// Date d'expiration de la signature SideStore (profil embarqué), pour prévenir avant que l'app ne s'ouvre plus
    let expiration: Date? = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .isoLatin1),
              let key = text.range(of: "<key>ExpirationDate</key>"),
              let start = text.range(of: "<date>", range: key.upperBound..<text.endIndex),
              let end = text.range(of: "</date>", range: start.upperBound..<text.endIndex) else { return nil }
        return ISO8601DateFormatter().date(from: String(text[start.upperBound..<end.lowerBound]))
    }()
}

enum KairosFormat {
    static func minutes(_ seconds: Int) -> String {
        let m = seconds / 60
        return m >= 60 ? "\(m / 60) h \(String(format: "%02d", m % 60))" : "\(m) min"
    }
    static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "fr_FR"); f.dateFormat = "EEEE d MMMM"; return f }()
    static let time: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "fr_FR"); f.dateFormat = "dd/MM HH:mm:ss"; return f }()
}
