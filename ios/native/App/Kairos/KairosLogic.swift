import Foundation

// Kairos (frein pour les apps chronophages) : données et règles de comptage, sans interface.
// Fichier autonome (Foundation seulement) : testé à part par ios/tests/kairos (voir le workflow « App iPhone »).

struct BlockedApp: Codable, Identifiable, Hashable {
    var id: String = UUID().uuidString
    var label: String              // « Instagram » : sert à le choisir dans Raccourcis
    var dailyLimitMinutes: Int     // 5...600
}

struct KairosSession: Codable, Equatable {
    var appID: String
    var start: Date
}

struct DayUsage: Codable, Equatable {
    var dayKey: String
    var usedSeconds: [String: Int] = [:]
    var extraSeconds: [String: Int] = [:]
    var unlimited: Set<String> = []
}

struct KairosSettings: Codable, Equatable {
    var sessionCapMinutes = 30          // plafond d'une session dont la fermeture n'est jamais arrivée
    var dayResetHour = 0                // heure de remise à zéro
    var lastBlockedAppID: String?
    var lastBlockedAt: Date?
    var recentVerseIDs: [String] = []   // 8 derniers versets affichés
    var failedAttempts = 0
    var lockoutUntil: Date?
}

struct LogEntry: Codable, Identifiable, Equatable {
    var id = UUID()
    var date: Date
    var event: String
    var detail: String
}

struct KairosState: Codable, Equatable {
    var apps: [BlockedApp] = []
    var today = DayUsage(dayKey: "")
    var currentSession: KairosSession?
    var settings = KairosSettings()
    var log: [LogEntry] = []
    var lastEvent: [String: Date] = [:]   // dernier événement reçu par app (automatisation installée ?)
    var guideDone: Set<String> = []       // cases « fait » du guide (indicatif)

    static let maxLog = 300
    static let unlimited = Int.max

    // MARK: Jour

    /// Début du « jour Kairos » contenant `date` (minuit, ou l'heure de remise à zéro)
    static func dayStart(_ date: Date, resetHour: Int, calendar: Calendar = .current) -> Date {
        let midnight = calendar.startOfDay(for: date)
        let reset = calendar.date(byAdding: .hour, value: resetHour, to: midnight) ?? midnight
        return date >= reset ? reset : (calendar.date(byAdding: .day, value: -1, to: reset) ?? reset)
    }

    static func dayKey(_ date: Date, resetHour: Int, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: dayStart(date, resetHour: resetHour, calendar: calendar))
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// Nouveau jour : compteurs, bonus et « jusqu'à demain » repartent de zéro
    mutating func normalize(_ now: Date, calendar: Calendar = .current) {
        let key = Self.dayKey(now, resetHour: settings.dayResetHour, calendar: calendar)
        if today.dayKey != key { today = DayUsage(dayKey: key) }
    }

    // MARK: Comptage

    func app(_ id: String) -> BlockedApp? { apps.first { $0.id == id } }

    /// Secondes encore permises aujourd'hui (sans la session en cours) ; `unlimited` si illimité
    func remaining(_ id: String) -> Int {
        guard let app = app(id) else { return Self.unlimited }
        if today.unlimited.contains(id) { return Self.unlimited }
        return app.dailyLimitMinutes * 60 + (today.extraSeconds[id] ?? 0) - (today.usedSeconds[id] ?? 0)
    }

    /// Secondes de la session en cours pour cette app (plafonnées), pour l'affichage en direct
    func liveSeconds(_ id: String, now: Date) -> Int {
        guard let s = currentSession, s.appID == id else { return 0 }
        let dayStart = Self.dayStart(now, resetHour: settings.dayResetHour)
        let from = max(s.start, dayStart)
        let end = min(now, s.start.addingTimeInterval(Double(settings.sessionCapMinutes * 60)))
        return max(0, Int(end.timeIntervalSince(from)))
    }

    func isOver(_ id: String, now: Date) -> Bool {
        let r = remaining(id)
        return r != Self.unlimited && r - liveSeconds(id, now: now) <= 0
    }

    /// Clôture la session ouverte à `end` : durée plafonnée, part d'avant la remise à zéro abandonnée
    @discardableResult
    mutating func closeSession(at end: Date, calendar: Calendar = .current) -> Int? {
        guard let s = currentSession else { return nil }
        currentSession = nil
        let capped = min(end, s.start.addingTimeInterval(Double(settings.sessionCapMinutes * 60)))
        normalize(end, calendar: calendar)
        let from = max(s.start, Self.dayStart(end, resetHour: settings.dayResetHour, calendar: calendar))
        let seconds = max(0, Int(capped.timeIntervalSince(from).rounded()))
        if app(s.appID) != nil { today.usedSeconds[s.appID, default: 0] += seconds }
        record(end, "end", "\(app(s.appID)?.label ?? "?") — \(seconds) s")
        lastEvent[s.appID] = end
        return seconds
    }

    enum StartResult: Equatable { case ok(remaining: Int), blocked, unknown }

    /// « Démarrer une session » : clôt la précédente, puis ouvre ou refuse
    mutating func start(_ id: String, at now: Date, calendar: Calendar = .current) -> StartResult {
        guard let app = app(id) else { record(now, "start", "app inconnue — ok"); return .unknown }
        closeSession(at: now, calendar: calendar)
        normalize(now, calendar: calendar)
        lastEvent[id] = now
        let left = remaining(id)
        if left <= 0 {
            settings.lastBlockedAppID = id
            settings.lastBlockedAt = now
            record(now, "start", "\(app.label) — blocked")
            return .blocked
        }
        currentSession = KairosSession(appID: id, start: now)
        record(now, "start", "\(app.label) — ok")
        return .ok(remaining: left)
    }

    /// « Terminer la session » : sans app précisée, ou si c'est bien la sienne ; sinon ignoré
    @discardableResult
    mutating func end(_ id: String?, at now: Date, calendar: Calendar = .current) -> Int? {
        if let id { lastEvent[id] = now }
        guard let s = currentSession, id == nil || s.appID == id else {
            record(now, "end", "\(id.flatMap { app($0)?.label } ?? "—") — aucune session")
            return nil
        }
        return closeSession(at: now, calendar: calendar)
    }

    /// Écran de blocage : demandé il y a moins d'une minute, pour une app vraiment au bout de sa limite
    func shouldBlock(now: Date) -> String? {
        guard let id = settings.lastBlockedAppID, let at = settings.lastBlockedAt,
              now.timeIntervalSince(at) < 60, now >= at, isOver(id, now: now) else { return nil }
        return id
    }

    // MARK: Déblocage (code saisi par l'ami·e)

    enum Grant: Equatable { case minutes(Int), untilTomorrow }

    mutating func grant(_ g: Grant, to id: String, at now: Date, calendar: Calendar = .current) {
        normalize(now, calendar: calendar)
        switch g {
        case .minutes(let m): today.extraSeconds[id, default: 0] += m * 60
        case .untilTomorrow: today.unlimited.insert(id)
        }
        if settings.lastBlockedAppID == id { settings.lastBlockedAppID = nil; settings.lastBlockedAt = nil }
        record(now, "unlock", "\(app(id)?.label ?? "?") — \(g == .untilTomorrow ? "jusqu’à demain" : "+\(g.minutes) min")")
    }

    // MARK: Anti-force brute : 5 échecs → 15 min, puis 30, puis 60 (plafond)

    func lockedUntil(now: Date) -> Date? {
        guard let until = settings.lockoutUntil, until > now else { return nil }
        return until
    }

    mutating func codeResult(_ success: Bool, at now: Date) {
        if success { settings.failedAttempts = 0; settings.lockoutUntil = nil; return }
        settings.failedAttempts += 1
        record(now, "code", "erreur \(settings.failedAttempts)")
        if settings.failedAttempts % 5 == 0 {
            let minutes = min(60, 15 << (settings.failedAttempts / 5 - 1))
            settings.lockoutUntil = now.addingTimeInterval(Double(minutes * 60))
            record(now, "code", "verrouillé \(minutes) min")
        }
    }

    // MARK: Journal et versets

    mutating func record(_ date: Date, _ event: String, _ detail: String) {
        log.append(LogEntry(date: date, event: event, detail: detail))
        if log.count > Self.maxLog { log.removeFirst(log.count - Self.maxLog) }
    }

    /// Verset au hasard, jamais l'un des 8 derniers
    mutating func pickVerse(from ids: [String]) -> String? {
        let pool = ids.filter { !settings.recentVerseIDs.contains($0) }
        guard let id = (pool.isEmpty ? ids : pool).randomElement() else { return nil }
        settings.recentVerseIDs = Array((settings.recentVerseIDs + [id]).suffix(8))
        return id
    }
}

extension KairosState.Grant {
    var minutes: Int { if case .minutes(let m) = self { return m }; return 0 }
}

/// Comparaison de libellés tolérante (« youtube » = « YouTube », « tiktok » = « TikTok »)
func kairosFold(_ s: String) -> String {
    s.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "fr_FR"))
        .trimmingCharacters(in: .whitespacesAndNewlines)
}
