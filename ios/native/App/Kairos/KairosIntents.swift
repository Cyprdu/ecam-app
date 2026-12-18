import AppIntents

// Actions Raccourcis de Kairos : appelées par les automatisations « {App} est ouverte / fermée ».
// Dans l'app (pas d'extension : compte gratuit), sans ouvrir Jarvis, même écran verrouillé.

struct BlockedAppEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "App surveillée"
    static var defaultQuery = BlockedAppQuery()
    var id: String
    var label: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(label)") }
}

struct BlockedAppQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [BlockedAppEntity] {
        await KairosStore.shared.state().apps.filter { identifiers.contains($0.id) }.map { BlockedAppEntity(id: $0.id, label: $0.label) }
    }
    func entities(matching string: String) async throws -> [BlockedAppEntity] {
        let q = kairosFold(string)
        return await KairosStore.shared.state().apps.filter { kairosFold($0.label).contains(q) }.map { BlockedAppEntity(id: $0.id, label: $0.label) }
    }
    func suggestedEntities() async throws -> [BlockedAppEntity] {
        await KairosStore.shared.state().apps.map { BlockedAppEntity(id: $0.id, label: $0.label) }
    }
}

struct StartSessionIntent: AppIntent {
    static var title: LocalizedStringResource = "Démarrer une session"
    static var description = IntentDescription("Kairos compte le temps passé dans l’app. Renvoie « blocked » si la limite du jour est atteinte, sinon « ok ».")
    static var openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "App") var app: BlockedAppEntity

    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        .result(value: await KairosStore.shared.startSession(app.id))
    }
}

struct EndSessionIntent: AppIntent {
    static var title: LocalizedStringResource = "Terminer la session"
    static var description = IntentDescription("Arrête le compte du temps de l’app.")
    static var openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "App") var app: BlockedAppEntity?

    func perform() async throws -> some IntentResult {
        await KairosStore.shared.endSession(app?.id)
        return .result()
    }
}

struct RemainingTimeIntent: AppIntent {
    static var title: LocalizedStringResource = "Temps restant"
    static var description = IntentDescription("Minutes encore permises aujourd’hui (0 si la limite est atteinte).")
    static var openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "App") var app: BlockedAppEntity

    func perform() async throws -> some IntentResult & ReturnsValue<Int> {
        .result(value: await KairosStore.shared.remainingMinutes(app.id))
    }
}

struct KairosShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: StartSessionIntent(), phrases: ["Démarrer une session \(.applicationName)"], shortTitle: "Démarrer une session", systemImageName: "play.circle")
        AppShortcut(intent: RemainingTimeIntent(), phrases: ["Temps restant avec \(.applicationName)"], shortTitle: "Temps restant", systemImageName: "hourglass")
        AppShortcut(intent: EndSessionIntent(), phrases: ["Terminer la session \(.applicationName)"], shortTitle: "Terminer la session", systemImageName: "stop.circle")
    }
}
