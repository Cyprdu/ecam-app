import SwiftUI
import UIKit

// Kairos dans Jarvis : un frein (pas un verrou) pour les apps chronophages. Voir ios/KAIROS.md.

final class KairosController: UIHostingController<AnyView>, JarvisScreen {
    let app = JarvisApp.kairos
    init() {
        super.init(rootView: AnyView(KairosRoot(model: KairosModel.shared)))
        overrideUserInterfaceStyle = .dark
    }
    @MainActor required dynamic init?(coder: NSCoder) { fatalError("init(coder:) n'est pas utilisé") }
    // Écran de blocage : pas de glissement vers l'accueil
    func allowsHomeSwipe(at point: CGPoint) -> Bool { !KairosModel.shared.isBlocking && point.y < 110 }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil { JarvisCenter.shared.didClose(self) }
    }
}

struct KairosRoot: View {
    @ObservedObject var model: KairosModel
    var body: some View {
        Group {
            if !model.codeSet {
                SetupCodeView(changing: false) { model.codeSaved() }
            } else if let b = model.blocked {
                BlockedView(app: b.app, verse: b.verse, preview: false)
            } else {
                NavigationStack { KairosHome(model: model) }
            }
        }
        .preferredColorScheme(.dark)
        .animation(.easeInOut(duration: 0.6), value: model.blocked?.verse.id)
    }
}

// MARK: - Accueil

struct KairosHome: View {
    @ObservedObject var model: KairosModel
    @State private var editing: BlockedApp?
    @State private var adding = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in
            List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(KairosFormat.day.string(from: t.date).capitalized).font(.title3.weight(.semibold))
                        Text("Remise à zéro à \(model.state.settings.dayResetHour) h").font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let exp = model.expiration, exp.timeIntervalSince(t.date) < 2 * 86400 {
                        Label("Pense à rafraîchir Jarvis dans SideStore", systemImage: "exclamationmark.triangle").foregroundStyle(.yellow)
                    }
                    if model.notifStatus == .notDetermined {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Kairos te prévient quand ta limite est atteinte pendant que tu es dans l’app.").font(.subheadline)
                            Button("Autoriser les notifications") { model.requestNotifications() }
                        }
                    } else if model.notifStatus == .denied {
                        Label("Notifications refusées : Réglages › Notifications › Jarvis", systemImage: "bell.slash").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                Section("Apps surveillées") {
                    if model.state.apps.isEmpty { Text("Aucune app pour l’instant").foregroundStyle(.secondary) }
                    ForEach(model.state.apps) { app in
                        Button { editing = app } label: { AppUsageRow(state: model.state, app: app, now: t.date) }
                            .buttonStyle(.plain)
                    }
                    Button("Ajouter une app", systemImage: "plus") { adding = true }
                }
                Section {
                    NavigationLink { GuideView(model: model) } label: { Label("Guide d’installation Raccourcis", systemImage: "list.bullet.clipboard") }
                    NavigationLink { JournalView(model: model) } label: { Label("Journal", systemImage: "clock.arrow.circlepath") }
                    NavigationLink { KairosSettingsView(model: model) } label: { Label("Réglages", systemImage: "gearshape") }
                    NavigationLink { AboutView() } label: { Label("À propos / limites", systemImage: "info.circle") }
                }
            }
        }
        .navigationTitle("Kairos")
        .sheet(item: $editing) { AppEditorView(model: model, original: $0) }
        .sheet(isPresented: $adding) { AppEditorView(model: model, original: nil) }
    }
}

struct AppUsageRow: View {
    let state: KairosState
    let app: BlockedApp
    let now: Date
    var body: some View {
        let used = (state.today.usedSeconds[app.id] ?? 0) + state.liveSeconds(app.id, now: now)
        let total = app.dailyLimitMinutes * 60 + (state.today.extraSeconds[app.id] ?? 0)
        let unlimited = state.today.unlimited.contains(app.id)
        let over = !unlimited && used >= total
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(app.label).font(.headline)
                Spacer()
                Text(unlimited ? "Illimité aujourd’hui" : over ? "Limite atteinte" : "OK")
                    .font(.caption.weight(.semibold)).foregroundStyle(over ? .red : .secondary)
            }
            ProgressView(value: Double(min(used, total)), total: Double(max(total, 1))).tint(over ? .red : .white)
            Text("\(KairosFormat.minutes(used)) / \(KairosFormat.minutes(total))").font(.subheadline).monospacedDigit().foregroundStyle(.secondary)
            if state.lastEvent[app.id] == nil {
                Text("Aucune automatisation détectée pour \(app.label) → voir le guide").font(.caption).foregroundStyle(.yellow)
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
}

// MARK: - Écran de blocage

struct BlockedView: View {
    let app: BlockedApp
    let verse: KairosVerse
    let preview: Bool
    var close: (() -> Void)? = nil
    @State private var shown = false
    @State private var unlocking = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                Text("\(app.label) — limite de \(app.dailyLimitMinutes) min atteinte pour aujourd’hui")
                    .font(.footnote).foregroundStyle(Color(white: 0.55)).multilineTextAlignment(.center).padding(.top, 12)
                Spacer()
                VStack(spacing: 22) {
                    Text(verse.text).font(.system(size: 26, design: .serif)).lineSpacing(8).multilineTextAlignment(.center).foregroundStyle(.white)
                    Text(verse.ref).font(.footnote.smallCaps()).tracking(1).foregroundStyle(Color(red: 0.733, green: 0.733, blue: 0.733))
                }
                .padding(.horizontal, 30)
                Spacer()
                Button { if preview { close?() } else { unlocking = true } } label: {
                    Text(preview ? "Fermer l’aperçu" : "Entrer le code (ami·e présent·e)")
                        .font(.subheadline).foregroundStyle(Color(white: 0.6))
                        .padding(.horizontal, 18).padding(.vertical, 10)
                        .overlay(Capsule().stroke(Color(white: 0.3), lineWidth: 0.5))
                }
                .padding(.bottom, 24)
            }
            .opacity(shown ? 1 : 0)
        }
        .onAppear { withAnimation(.easeIn(duration: 0.6)) { shown = true } }
        .sheet(isPresented: $unlocking) { UnlockFlowView(app: app) }
        .statusBarHidden(false)
    }
}

// MARK: - Code

/// Saisie à 6 chiffres, masquée, validée dès le 6e chiffre
struct CodeField: View {
    let prompt: String
    let submit: (String) -> Void
    @State private var code = ""
    @FocusState private var focused: Bool
    var body: some View {
        VStack(spacing: 18) {
            Text(prompt).font(.headline).multilineTextAlignment(.center)
            SecureField("••••••", text: $code)
                .keyboardType(.numberPad).textContentType(.oneTimeCode).focused($focused)
                .font(.title2.monospacedDigit()).multilineTextAlignment(.center)
                .frame(maxWidth: 220).padding(12).background(Color(white: 0.12), in: .rect(cornerRadius: 12))
                .onChange(of: code) { _, v in
                    let digits = String(v.filter(\.isNumber).prefix(6))
                    if digits != v { code = digits }
                    if digits.count == 6 { let c = digits; code = ""; submit(c) }
                }
        }
        .onAppear { focused = true }
    }
}

/// Demande le code de l'ami·e (avec verrouillage après 5 erreurs), puis exécute `success`
struct CodeGate: View {
    let prompt: String
    let success: () -> Void
    @ObservedObject private var model = KairosModel.shared
    @State private var error = ""
    @State private var checking = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in
            VStack(spacing: 16) {
                if let until = model.state.lockedUntil(now: t.date) {
                    Image(systemName: "lock").font(.largeTitle)
                    Text("Trop d’erreurs").font(.headline)
                    Text("Réessaie dans \(Self.countdown(until.timeIntervalSince(t.date)))").monospacedDigit().foregroundStyle(.secondary)
                } else if checking {
                    ProgressView()
                } else {
                    CodeField(prompt: prompt) { check($0) }
                    if !error.isEmpty { Text(error).font(.subheadline).foregroundStyle(.red) }
                }
            }
            .frame(maxWidth: .infinity).padding(24)
        }
    }

    static func countdown(_ s: TimeInterval) -> String { String(format: "%d:%02d", Int(s) / 60, Int(s) % 60) }

    private func check(_ code: String) {
        checking = true
        Task.detached(priority: .userInitiated) {
            let ok = CodeVault.verify(code)
            await KairosStore.shared.update { (s: inout KairosState) in s.codeResult(ok, at: .now) }
            await MainActor.run {
                checking = false
                if ok { error = ""; success() } else { error = "Code incorrect" }
            }
        }
    }
}

/// Première ouverture (ou changement de code) : l'ami·e choisit le code
struct SetupCodeView: View {
    let changing: Bool
    let done: () -> Void
    @State private var first: String?
    @State private var message = ""
    @State private var saved = false

    var body: some View {
        VStack(spacing: 28) {
            Spacer()
            Image(systemName: "hourglass").font(.system(size: 44, weight: .light))
            if saved {
                Text("Code enregistré. Rends le téléphone.").font(.title3.weight(.semibold)).multilineTextAlignment(.center)
                Button("Terminé") { done() }.buttonStyle(.borderedProminent).tint(.white).foregroundStyle(.black)
            } else {
                Text(changing ? "Nouveau code" : "Kairos").font(.largeTitle.weight(.semibold))
                Text("Passe le téléphone à un·e ami·e. Il ou elle choisit un code que tu ne dois pas connaître.")
                    .multilineTextAlignment(.center).foregroundStyle(.secondary).padding(.horizontal, 30)
                if let first {
                    CodeField(prompt: "Confirme le code") { second in
                        if second == first {
                            if CodeVault.set(second) { saved = true } else { message = "Enregistrement impossible, réessaie"; self.first = nil }
                        } else { message = "Les deux codes sont différents. Recommence."; self.first = nil }
                    }
                    .id("confirm")
                } else {
                    CodeField(prompt: "Code à 6 chiffres") { first = $0; message = "" }.id("first")
                }
                if !message.isEmpty { Text(message).foregroundStyle(.red).font(.subheadline) }
            }
            Spacer(); Spacer()
        }
        .padding()
    }
}

/// Écran de blocage → code → temps accordé
struct UnlockFlowView: View {
    let app: BlockedApp
    @Environment(\.dismiss) private var dismiss
    @State private var step = 0

    var body: some View {
        NavigationStack {
            Group {
                switch step {
                case 0: CodeGate(prompt: "Code de l’ami·e") { step = 1 }
                case 1:
                    VStack(spacing: 12) {
                        Text("Combien de temps pour \(app.label) ?").font(.headline).padding(.bottom, 8)
                        ForEach([15, 30, 60], id: \.self) { m in
                            Button(m == 60 ? "+1 h" : "+\(m) min") { grant(.minutes(m)) }.buttonStyle(.bordered).frame(maxWidth: .infinity)
                        }
                        Button("Jusqu’à demain") { grant(.untilTomorrow) }.buttonStyle(.bordered)
                    }
                    .padding(24)
                default:
                    VStack(spacing: 16) {
                        Image(systemName: "checkmark.circle").font(.largeTitle)
                        Text("C’est accordé. Retourne sur l’app.").font(.headline)
                        Button("Fermer") { dismiss() }
                    }
                }
            }
            .toolbar { if step < 2 { ToolbarItem(placement: .cancellationAction) { Button("Annuler") { dismiss() } } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func grant(_ g: KairosState.Grant) {
        let id = app.id
        Task {
            await KairosStore.shared.update { (s: inout KairosState) in s.grant(g, to: id, at: .now) }
            step = 2
        }
    }
}

// MARK: - Apps

struct AppEditorView: View {
    @ObservedObject var model: KairosModel
    let original: BlockedApp?
    @Environment(\.dismiss) private var dismiss
    @State private var label = ""
    @State private var limit = 30
    @State private var gate: (prompt: String, action: () -> Void)?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Le libellé sert uniquement à choisir l’app dans Raccourcis. iOS ne permet pas à Kairos de lister tes apps.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section {
                    TextField("Nom de l’app (ex. Instagram)", text: $label)
                    Stepper("Limite : \(limit) min par jour", value: $limit, in: 5...600, step: 5)
                }
                if let original, limit > original.dailyLimitMinutes {
                    Section { Text("Augmenter la limite demande le code de l’ami·e.").font(.footnote).foregroundStyle(.secondary) }
                }
                if original != nil {
                    Section {
                        Button("Supprimer cette app", role: .destructive) {
                            gate = ("Code pour supprimer", { remove() })
                        }
                    }
                }
            }
            .navigationTitle(original == nil ? "Nouvelle app" : original!.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annuler") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") {
                        if let original, limit > original.dailyLimitMinutes { gate = ("Code pour augmenter la limite", { save() }) } else { save() }
                    }
                    .disabled(label.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .sheet(isPresented: Binding(get: { gate != nil }, set: { if !$0 { gate = nil } })) {
                if let g = gate { CodeGate(prompt: g.prompt) { gate = nil; g.action() }.presentationDetents([.medium]) }
            }
        }
        .onAppear { label = original?.label ?? ""; limit = original?.dailyLimitMinutes ?? 30 }
    }

    private func save() {
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines), minutes = limit
        if let original {
            model.update { s in
                if let i = s.apps.firstIndex(where: { $0.id == original.id }) { s.apps[i].label = name; s.apps[i].dailyLimitMinutes = minutes }
                s.record(.now, "apps", "\(name) — \(minutes) min")
            }
        } else {
            model.update { s in s.apps.append(BlockedApp(label: name, dailyLimitMinutes: minutes)); s.record(.now, "apps", "ajout \(name) — \(minutes) min") }
        }
        dismiss()
    }

    private func remove() {
        guard let original else { return }
        model.update { s in
            s.apps.removeAll { $0.id == original.id }
            if s.currentSession?.appID == original.id { s.currentSession = nil }
            s.record(.now, "apps", "suppression \(original.label)")
        }
        KairosStore.cancelEndAlert(original.id)
        dismiss()
    }
}

// MARK: - Réglages

struct KairosSettingsView: View {
    @ObservedObject var model: KairosModel
    @State private var resetHour = 0
    @State private var cap = 30
    @State private var gate: (prompt: String, action: () -> Void)?
    @State private var changingCode = false
    @State private var preview: KairosVerse?

    var body: some View {
        Form {
            Section {
                Picker("Remise à zéro", selection: $resetHour) { ForEach(0..<24, id: \.self) { Text("\($0) h").tag($0) } }
                Stepper("Plafond d’une session : \(cap) min", value: $cap, in: 5...180, step: 5)
                if resetHour != model.state.settings.dayResetHour || cap != model.state.settings.sessionCapMinutes {
                    Button("Enregistrer (code de l’ami·e)") {
                        let h = resetHour, c = cap
                        gate = ("Code pour modifier les réglages", { model.update { s in s.settings.dayResetHour = h; s.settings.sessionCapMinutes = c; s.record(.now, "réglages", "remise à zéro \(h) h, plafond \(c) min") } })
                    }
                }
            } footer: { Text("Le plafond limite une session dont la fermeture n’a pas été reçue.") }
            Section {
                Button("Changer le code") { gate = ("Ancien code", { changingCode = true }) }
                Button("Aperçu de l’écran de blocage") { preview = model.previewVerse() }
            }
        }
        .navigationTitle("Réglages")
        .onAppear { resetHour = model.state.settings.dayResetHour; cap = model.state.settings.sessionCapMinutes }
        .sheet(isPresented: Binding(get: { gate != nil }, set: { if !$0 { gate = nil } })) {
            if let g = gate { CodeGate(prompt: g.prompt) { gate = nil; g.action() }.presentationDetents([.medium]) }
        }
        .fullScreenCover(isPresented: $changingCode) { SetupCodeView(changing: true) { changingCode = false } }
        .fullScreenCover(item: $preview) { v in
            BlockedView(app: model.state.apps.first ?? BlockedApp(label: "Instagram", dailyLimitMinutes: 30), verse: v, preview: true) { preview = nil }
        }
    }
}

// MARK: - Guide, journal, à propos

struct GuideView: View {
    @ObservedObject var model: KairosModel

    static func instructions(_ label: String) -> String {
        """
        \(label) — automatisation A (ouverte)
        Raccourcis › Automatisation › + › App › \(label) › « Est ouverte » seulement.
        1. Action « Démarrer une session » (Jarvis), App : \(label)
        2. Action « Si » : Résultat de Démarrer une session est « blocked »
        3. Dans « Si » : « Ouvrir l’app » › Jarvis. Laisser « Sinon » vide.
        4. Exécuter immédiatement, désactiver « Notifier à l’exécution ».

        \(label) — automatisation B (fermée)
        Raccourcis › Automatisation › + › App › \(label) › « Est fermée » seulement.
        1. Action « Terminer la session » (Jarvis), App : \(label)
        2. Exécuter immédiatement, désactiver « Notifier à l’exécution ».
        """
    }

    var body: some View {
        List {
            Section {
                Text("Ajoute d’abord l’app dans Kairos, puis crée 2 automatisations par app dans Raccourcis. Aucune action « Attendre ».")
                Text("Autorise Jarvis dans tes modes Concentration, sinon l’alerte « Limite atteinte » reste silencieuse.")
                Text("Après chaque mise à jour par SideStore : ouvre Kairos une fois, puis vérifie le journal. Si une automatisation affiche « paramètre manquant », rechoisis l’app.")
            }
            .font(.subheadline)
            ForEach(model.state.apps) { app in
                Section(app.label) {
                    ForEach(["A", "B"], id: \.self) { k in
                        let key = "\(app.id)-\(k)"
                        Button {
                            model.update { s in if s.guideDone.contains(key) { s.guideDone.remove(key) } else { s.guideDone.insert(key) } }
                        } label: {
                            Label(k == "A" ? "« \(app.label) est ouverte » → Démarrer une session, Si blocked → Ouvrir Jarvis" : "« \(app.label) est fermée » → Terminer la session",
                                  systemImage: model.state.guideDone.contains(key) ? "checkmark.circle.fill" : "circle")
                        }
                        .foregroundStyle(.primary)
                    }
                    Button("Copier les instructions", systemImage: "doc.on.doc") { UIPasteboard.general.string = Self.instructions(app.label) }
                }
            }
        }
        .navigationTitle("Guide Raccourcis")
    }
}

struct JournalView: View {
    @ObservedObject var model: KairosModel
    @State private var gate = false
    var text: String { model.state.log.reversed().map { "\(KairosFormat.time.string(from: $0.date)) — \($0.event) — \($0.detail)" }.joined(separator: "\n") }
    var body: some View {
        List(model.state.log.reversed()) { e in
            VStack(alignment: .leading, spacing: 2) {
                Text("\(e.event) — \(e.detail)").font(.subheadline)
                Text(KairosFormat.time.string(from: e.date)).font(.caption).monospacedDigit().foregroundStyle(.secondary)
            }
        }
        .overlay { if model.state.log.isEmpty { Text("Aucun événement").foregroundStyle(.secondary) } }
        .navigationTitle("Journal")
        .toolbar {
            ToolbarItem { Button("Copier", systemImage: "doc.on.doc") { UIPasteboard.general.string = text } }
            ToolbarItem { Button("Vider", systemImage: "trash") { gate = true } }
        }
        .sheet(isPresented: $gate) {
            CodeGate(prompt: "Code pour vider le journal") { gate = false; model.update { s in s.log = [] } }.presentationDetents([.medium])
        }
    }
}

struct AboutView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Kairos est un frein, pas un verrou. iOS ne permet pas à une app installée avec SideStore de bloquer les autres : Kairos compte le temps grâce à tes automatisations Raccourcis et te renvoie vers l’écran noir quand la limite est atteinte.")
                Text("Supprimer ou désactiver une automatisation, ou supprimer Jarvis, contourne le système. Réinstaller Jarvis peut aussi effacer le code. Le journal montre la date du dernier événement de chaque app : un trou se voit.")
                Text("Le comptage est approximatif : une session sans fermeture reçue est plafonnée, et sur certaines versions d’iOS le Centre de contrôle déclenche une fausse fermeture (le temps est alors sous-estimé).")
                Text("Une app installée avec SideStore expire au bout de 7 jours sans rafraîchissement : Kairos te prévient 2 jours avant.")
                Text("Versets : Bible Crampon 1923 (domaine public), texte tiré de Wikisource.").foregroundStyle(.secondary)
            }
            .padding()
        }
        .navigationTitle("À propos / limites")
    }
}
