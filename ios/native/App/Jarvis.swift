import SwiftUI
import UIKit

// Jarvis : un écran d'accueil façon iPhone qui ouvre chaque fonctionnalité comme une app.
// Les apps web (ECAM, Budget…) sont des EcamViewController ; Cinéma est l'app native Mon Ciné (CineController).
// Chaque app reste en mémoire après la première ouverture : la rouvrir est instantané.

enum JarvisApp: String, CaseIterable, Identifiable {
    case ecam, budget, cinema, partage, offres, kairos, horloge, spirituel

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ecam: return "ECAM"
        case .budget: return "Budget"
        case .cinema: return "Cinéma"
        case .partage: return "Partage"
        case .offres: return "Offres"
        case .kairos: return "Kairos"
        case .horloge: return "Horloge"
        case .spirituel: return "Spirituel"
        }
    }

    var symbol: String {
        switch self {
        case .ecam: return "graduationcap"
        case .budget: return "eurosign"
        case .cinema: return "film"
        case .partage: return "arrow.up.arrow.down"
        case .offres: return "briefcase"
        case .kairos: return "hourglass"
        case .horloge: return "moon"
        case .spirituel: return "book.closed"
        }
    }

    /// Mode transmis à l'app web (window.JARVIS_APP) ; nil = page à part
    var webMode: String? { self == .partage ? nil : rawValue }
    /// Page à charger à la place de l'app ECAM
    var path: String? { self == .partage ? "/partage" : nil }
}

/// Un écran ouvert depuis l'accueil (vue web ou app native)
protocol JarvisScreen: UIViewController {
    var app: JarvisApp { get }
    /// Le glissement à cet endroit ramène à l'accueil (sinon : défilement, retour arrière…)
    func allowsHomeSwipe(at point: CGPoint) -> Bool
}

// Mon Ciné (dépôt Cyprdu/mon-cine, ajouté à la compilation) dans Jarvis
final class CineController: UIHostingController<AnyView>, JarvisScreen {
    let app = JarvisApp.cinema

    init() {
        let store = Store.shared
        super.init(rootView: AnyView(
            Root().environment(store).environment(Position.shared).preferredColorScheme(.dark).tint(.or)
                .task(priority: .background) { Disk.purge() }
                .task { try? await Task.sleep(for: .seconds(6)); await Veille.run(store) }
        ))
        overrideUserInterfaceStyle = .dark
    }

    @MainActor required dynamic init?(coder: NSCoder) { fatalError("init(coder:) n'est pas utilisé") }

    func allowsHomeSwipe(at point: CGPoint) -> Bool { point.y < 110 } // tirer vers le bas depuis le haut de l'écran

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil { JarvisCenter.shared.didClose(self) }
    }
}

// Résumé envoyé par l'app web (jarvis.js → jarvisInfo) pour les widgets de l'accueil
struct JarvisInfo: Codable {
    struct Next: Codable { var subject: String?; var type: String?; var start: String?; var end: String?; var room: String? }
    struct Budget: Codable { var left: String?; var over: Bool?; var status: String? }
    var next: Next?
    var budget: Budget?
    var devoirs: Int?
    var tickets: Int?
    var saint: String?
}

final class JarvisCenter: ObservableObject {
    static let shared = JarvisCenter()
    static let infoKey = "jarvisInfo"

    @Published var info: JarvisInfo?
    weak var home: UIViewController?
    private(set) weak var current: (UIViewController & JarvisScreen)?
    private var controllers: [JarvisApp: UIViewController & JarvisScreen] = [:]
    private var icons: [JarvisApp: JarvisIconView] = [:]

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.infoKey) { info = try? JSONDecoder().decode(JarvisInfo.self, from: data) }
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in
            self?.trim()
        }
    }

    func icon(for app: JarvisApp) -> JarvisIconView {
        if let v = icons[app] { return v }
        let v = JarvisIconView(app: app)
        icons[app] = v
        return v
    }

    func controller(for app: JarvisApp) -> UIViewController & JarvisScreen {
        if let vc = controllers[app] { return vc }
        let vc: UIViewController & JarvisScreen = app == .cinema ? CineController() : app == .kairos ? KairosController() : EcamViewController(app: app)
        controllers[app] = vc
        return vc
    }

    /// ECAM chargée dès le lancement : ouverture instantanée et widgets à jour
    func preload() {
        controller(for: .ecam).loadViewIfNeeded()
    }

    func open(_ app: JarvisApp, then done: ((UIViewController) -> Void)? = nil) {
        guard let home else { return }
        if let cur = current {
            if cur.app == app { done?(cur); return }
            cur.dismiss(animated: false) { [weak self] in self?.current = nil; self?.open(app, then: done) }
            return
        }
        if home.presentedViewController != nil { return } // une ouverture est déjà en cours
        let vc = controller(for: app)
        vc.modalPresentationStyle = .fullScreen
        // Ouverture « zoom » depuis l'icône ; retour à l'accueil en glissant
        let options = UIViewController.Transition.ZoomOptions()
        options.interactiveDismissShouldBegin = { [weak vc] context in
            vc?.allowsHomeSwipe(at: context.location) ?? false
        }
        vc.preferredTransition = .zoom(options: options) { [weak self] _ in self?.icons[app] }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        current = vc
        home.present(vc, animated: true) { done?(vc) }
    }

    func goHome() {
        guard let vc = current else { return }
        vc.dismiss(animated: true)
    }

    /// Appelé quand une app quitte l'écran (bouton « Jarvis », glissement, autre app ouverte)
    func didClose(_ vc: UIViewController) {
        if current === vc { current = nil }
    }

    func update(infoJSON: String) {
        guard let data = infoJSON.data(using: .utf8), let decoded = try? JSONDecoder().decode(JarvisInfo.self, from: data) else { return }
        UserDefaults.standard.set(data, forKey: Self.infoKey)
        info = decoded
        icons[.ecam]?.badge = decoded.devoirs ?? 0
    }

    // Mémoire faible : on libère les apps fermées (sauf ECAM, qui garde l'enregistreur et les envois)
    private func trim() {
        for (app, vc) in controllers where app != .ecam && app != .kairos && vc !== current { controllers[app] = nil }
    }
}

// ---------- Icône d'app (UIKit : sert aussi de point de départ à l'animation de zoom) ----------
// Sobre : carré gris anthracite, pictogramme blanc fin, pas d'ombre ni de reflet.
final class JarvisIconView: UIView {
    let app: JarvisApp
    private let tile = UIView()
    private let symbol = UIImageView()
    private let badgeLabel = UILabel()

    var badge: Int = 0 {
        didSet {
            badgeLabel.isHidden = badge <= 0
            badgeLabel.text = badge > 9 ? "9+" : "\(badge)"
            setNeedsLayout()
        }
    }

    init(app: JarvisApp) {
        self.app = app
        super.init(frame: CGRect(x: 0, y: 0, width: 60, height: 60))
        isUserInteractionEnabled = false // le toucher est géré par SwiftUI
        tile.backgroundColor = UIColor(white: 0.12, alpha: 1)
        tile.layer.cornerCurve = .continuous
        tile.layer.borderColor = UIColor(white: 1, alpha: 0.08).cgColor
        tile.layer.borderWidth = 0.5
        addSubview(tile)
        symbol.tintColor = .white
        symbol.contentMode = .center
        addSubview(symbol)
        badgeLabel.backgroundColor = .white
        badgeLabel.textColor = .black
        badgeLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        badgeLabel.textAlignment = .center
        badgeLabel.layer.masksToBounds = true
        badgeLabel.isHidden = true
        addSubview(badgeLabel)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) n'est pas utilisé") }

    override func layoutSubviews() {
        super.layoutSubviews()
        tile.frame = bounds
        tile.layer.cornerRadius = bounds.width * 0.225
        let config = UIImage.SymbolConfiguration(pointSize: bounds.width * 0.36, weight: .regular)
        symbol.image = UIImage(systemName: app.symbol, withConfiguration: config) ?? UIImage(systemName: "app", withConfiguration: config)
        symbol.frame = bounds
        let size = CGSize(width: max(20, badgeLabel.intrinsicContentSize.width + 10), height: 20)
        badgeLabel.frame = CGRect(x: bounds.width - size.width + 6, y: -6, width: size.width, height: size.height)
        badgeLabel.layer.cornerRadius = 10
    }
}

struct JarvisIcon: UIViewRepresentable {
    let app: JarvisApp
    func makeUIView(context: Context) -> JarvisIconView { JarvisCenter.shared.icon(for: app) }
    func updateUIView(_ uiView: JarvisIconView, context: Context) {}
}

// ---------- Écran d'accueil ----------
final class HomeController: UIHostingController<JarvisHome> {
    init() {
        super.init(rootView: JarvisHome(center: JarvisCenter.shared))
        overrideUserInterfaceStyle = .dark
        JarvisCenter.shared.home = self
    }

    @MainActor required dynamic init?(coder: NSCoder) { fatalError("init(coder:) n'est pas utilisé") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

enum JarvisStyle {
    static let card = Color(white: 0.09)
    static let secondary = Color(white: 0.55)
}

struct JarvisHome: View {
    @ObservedObject var center: JarvisCenter
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            TimelineView(.everyMinute) { timeline in
                VStack(alignment: .leading, spacing: 0) {
                    Header(now: timeline.date, saint: center.info?.saint)
                        .padding(.top, 16)
                    VStack(spacing: 8) {
                        Button { center.open(.ecam) } label: { NextCourseWidget(next: center.info?.next, now: timeline.date) }
                            .buttonStyle(PressStyle())
                        Button { center.open(.budget) } label: { BudgetWidget(budget: center.info?.budget) }
                            .buttonStyle(PressStyle())
                    }
                    .padding(.top, 28)
                    LazyVGrid(columns: columns, spacing: 22) {
                        ForEach(JarvisApp.allCases) { app in
                            Button { center.open(app) } label: { AppCell(app: app) }
                                .buttonStyle(PressStyle())
                        }
                    }
                    .padding(.top, 32)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 22)
            }
        }
        .preferredColorScheme(.dark)
        .onAppear {
            if let n = center.info?.devoirs { center.icon(for: .ecam).badge = n }
        }
    }
}

struct AppCell: View {
    let app: JarvisApp
    var body: some View {
        VStack(spacing: 8) {
            JarvisIcon(app: app)
                .frame(width: 60, height: 60)
            Text(app.title)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.85))
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }
}

enum JarvisFormat {
    static let paris = TimeZone(identifier: "Europe/Paris") ?? .current
    static let day: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.timeZone = paris
        f.dateFormat = "EEEE d MMMM"
        return f
    }()
    static let time: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.timeZone = paris
        f.dateFormat = "HH:mm"
        return f
    }()
    static let parse: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = paris
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()
    static func capitalized(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
}

struct Header: View {
    let now: Date
    let saint: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(JarvisFormat.time.string(from: now))
                .font(.system(size: 56, weight: .light))
                .monospacedDigit()
                .foregroundStyle(.white)
            Text(JarvisFormat.capitalized(JarvisFormat.day.string(from: now)) + ((saint ?? "").isEmpty ? "" : " · " + (saint ?? "")))
                .font(.system(size: 15))
                .foregroundStyle(JarvisStyle.secondary)
                .lineLimit(1)
        }
    }
}

/// Ligne d'information plate : intitulé gris à gauche, contenu à droite
struct WidgetRow<Content: View>: View {
    let label: String
    let content: Content
    init(_ label: String, @ViewBuilder content: () -> Content) { self.label = label; self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.system(size: 12))
                .foregroundStyle(JarvisStyle.secondary)
            content
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(JarvisStyle.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

struct NextCourseWidget: View {
    let next: JarvisInfo.Next?
    let now: Date

    private var when: String {
        guard let next, let s = next.start, let start = JarvisFormat.parse.date(from: s) else { return "" }
        let end = next.end.flatMap { JarvisFormat.parse.date(from: $0) }
        if start <= now, let end, end > now { return "En cours · jusqu’à " + JarvisFormat.time.string(from: end) }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = JarvisFormat.paris
        let hour = JarvisFormat.time.string(from: start)
        if cal.isDate(start, inSameDayAs: now) {
            let mins = Int(start.timeIntervalSince(now) / 60)
            return mins < 60 ? "Dans \(max(1, mins)) min · \(hour)" : "Aujourd’hui · \(hour)"
        }
        if let tomorrow = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(start, inSameDayAs: tomorrow) { return "Demain · \(hour)" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.timeZone = JarvisFormat.paris
        f.dateFormat = "EEEE"
        return JarvisFormat.capitalized(f.string(from: start)) + " · \(hour)"
    }

    var body: some View {
        WidgetRow("Prochain cours") {
            if let next, let subject = next.subject {
                Text(subject)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Text(([when] + [next.room ?? ""]).filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 13))
                    .foregroundStyle(.white.opacity(0.7))
                    .lineLimit(1)
            } else {
                Text("Aucun cours à venir")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white)
            }
        }
    }
}

struct BudgetWidget: View {
    let budget: JarvisInfo.Budget?

    var body: some View {
        WidgetRow("Budget du jour") {
            if let budget, let left = budget.left {
                HStack(alignment: .firstTextBaseline) {
                    Text(left)
                        .font(.system(size: 16, weight: .medium))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                    Text(budget.over == true ? "dépassé" : "restant")
                        .font(.system(size: 13))
                        .foregroundStyle(.white.opacity(0.7))
                }
            } else {
                Text("Pas encore réglé")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(.white)
            }
        }
    }
}
