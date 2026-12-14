import SwiftUI
import UIKit

// Jarvis : un écran d'accueil façon iPhone qui ouvre chaque fonctionnalité comme une app.
// Chaque app est une vue web (EcamViewController) gardée en mémoire après la première ouverture,
// comme une app en arrière-plan : la rouvrir est instantané. Toutes partagent les mêmes données (clé, agenda…).

enum JarvisApp: String, CaseIterable, Identifiable {
    case ecam, budget, cinema, partage, horloge, spirituel

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ecam: return "ECAM"
        case .budget: return "Budget"
        case .cinema: return "Cinéma"
        case .partage: return "Partage"
        case .horloge: return "Horloge"
        case .spirituel: return "Spirituel"
        }
    }

    var symbol: String {
        switch self {
        case .ecam: return "graduationcap.fill"
        case .budget: return "eurosign"
        case .cinema: return "popcorn.fill"
        case .partage: return "arrow.up.arrow.down"
        case .horloge: return "moon.stars.fill"
        case .spirituel: return "book.closed.fill"
        }
    }

    // Dégradé de l'icône, du haut vers le bas
    var colors: [UIColor] {
        switch self {
        case .ecam: return [UIColor(hex: 0xFFA552), UIColor(hex: 0xE8590C)]
        case .budget: return [UIColor(hex: 0x4ADE9B), UIColor(hex: 0x0E9F6E)]
        case .cinema: return [UIColor(hex: 0xFF6B7A), UIColor(hex: 0xC2183F)]
        case .partage: return [UIColor(hex: 0x38D3F2), UIColor(hex: 0x0A6CFF)]
        case .horloge: return [UIColor(hex: 0x4B4FA8), UIColor(hex: 0x15153A)]
        case .spirituel: return [UIColor(hex: 0xFFD46B), UIColor(hex: 0xE59500)]
        }
    }

    /// Mode transmis à l'app web (window.JARVIS_APP) ; nil = page à part
    var webMode: String? { self == .partage ? nil : rawValue }
    /// Page à charger à la place de l'app ECAM
    var path: String? { self == .partage ? "/partage" : nil }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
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
    private(set) weak var current: EcamViewController?
    private var controllers: [JarvisApp: EcamViewController] = [:]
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

    func controller(for app: JarvisApp) -> EcamViewController {
        if let vc = controllers[app] { return vc }
        let vc = EcamViewController(app: app)
        controllers[app] = vc
        return vc
    }

    /// ECAM chargée dès le lancement : ouverture instantanée et widgets à jour
    func preload() {
        controller(for: .ecam).loadViewIfNeeded()
    }

    func open(_ app: JarvisApp, then done: ((EcamViewController) -> Void)? = nil) {
        guard let home else { return }
        if let cur = current {
            if cur.app == app { done?(cur); return }
            cur.dismiss(animated: false) { [weak self] in self?.current = nil; self?.open(app, then: done) }
            return
        }
        if home.presentedViewController != nil { return } // une ouverture est déjà en cours
        let vc = controller(for: app)
        vc.modalPresentationStyle = .fullScreen
        if #available(iOS 18.0, *) {
            // Ouverture « zoom » depuis l'icône ; retour à l'accueil en glissant (bord gauche ou vers le bas depuis le haut)
            let options = UIViewController.Transition.ZoomOptions()
            options.interactiveDismissShouldBegin = { [weak vc] context in
                guard let vc, vc.atRoot else { return false }
                return context.location.x < 60 || context.location.y < 150 // pas au milieu de la page : on y fait défiler
            }
            vc.preferredTransition = .zoom(options: options) { [weak self] _ in self?.icons[app] }
        } else {
            vc.modalTransitionStyle = .crossDissolve
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        current = vc
        home.present(vc, animated: true) { done?(vc) }
    }

    func goHome() {
        guard let vc = current else { return }
        vc.dismiss(animated: true)
    }

    /// Appelé quand une app quitte l'écran (bouton « Jarvis », glissement, autre app ouverte)
    func didClose(_ vc: EcamViewController) {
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
        for (app, vc) in controllers where app != .ecam && vc !== current { controllers[app] = nil }
    }
}

// ---------- Icône d'app (UIKit : sert aussi de point de départ à l'animation de zoom) ----------
final class JarvisIconView: UIView {
    let app: JarvisApp
    private let gradient = CAGradientLayer()
    private let gloss = CAGradientLayer()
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
        super.init(frame: CGRect(x: 0, y: 0, width: 62, height: 62))
        isUserInteractionEnabled = false // le toucher est géré par SwiftUI
        gradient.colors = app.colors.map(\.cgColor)
        gradient.startPoint = CGPoint(x: 0.2, y: 0)
        gradient.endPoint = CGPoint(x: 0.8, y: 1)
        gradient.cornerCurve = .continuous
        gradient.masksToBounds = true
        layer.addSublayer(gradient)
        gloss.colors = [UIColor.white.withAlphaComponent(0.28).cgColor, UIColor.white.withAlphaComponent(0).cgColor]
        gloss.startPoint = CGPoint(x: 0.5, y: 0)
        gloss.endPoint = CGPoint(x: 0.5, y: 0.55)
        gloss.cornerCurve = .continuous
        gloss.masksToBounds = true
        layer.addSublayer(gloss)
        symbol.tintColor = .white
        symbol.contentMode = .scaleAspectFit
        symbol.layer.shadowColor = UIColor.black.cgColor
        symbol.layer.shadowOpacity = 0.18
        symbol.layer.shadowRadius = 2
        symbol.layer.shadowOffset = CGSize(width: 0, height: 1)
        addSubview(symbol)
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.35
        layer.shadowRadius = 8
        layer.shadowOffset = CGSize(width: 0, height: 4)
        badgeLabel.backgroundColor = UIColor(hex: 0xFF3B30)
        badgeLabel.textColor = .white
        badgeLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        badgeLabel.textAlignment = .center
        badgeLabel.layer.masksToBounds = true
        badgeLabel.isHidden = true
        addSubview(badgeLabel)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) n'est pas utilisé") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let r = bounds.width * 0.225
        gradient.frame = bounds
        gradient.cornerRadius = r
        gloss.frame = bounds
        gloss.cornerRadius = r
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: r).cgPath
        let config = UIImage.SymbolConfiguration(pointSize: bounds.width * 0.44, weight: .semibold)
        symbol.image = UIImage(systemName: app.symbol, withConfiguration: config) ?? UIImage(systemName: "app.fill", withConfiguration: config)
        symbol.frame = bounds.insetBy(dx: bounds.width * 0.2, dy: bounds.width * 0.2)
        let size = CGSize(width: max(22, badgeLabel.intrinsicContentSize.width + 12), height: 22)
        badgeLabel.frame = CGRect(x: bounds.width - size.width + 7, y: -7, width: size.width, height: size.height)
        badgeLabel.layer.cornerRadius = 11
    }
}

struct JarvisIcon: UIViewRepresentable {
    let app: JarvisApp
    func makeUIView(context: Context) -> JarvisIconView { JarvisCenter.shared.icon(for: app) }
    func updateUIView(_ uiView: JarvisIconView, context: Context) {}
}

// ---------- Écran d'accueil ----------
final class HomeController: UIHostingController<HomeView> {
    init() {
        super.init(rootView: HomeView(center: JarvisCenter.shared))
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
            .scaleEffect(configuration.isPressed ? 0.9 : 1)
            .brightness(configuration.isPressed ? -0.08 : 0)
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

struct HomeView: View {
    @ObservedObject var center: JarvisCenter
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10), count: 4)

    var body: some View {
        ZStack {
            Wallpaper()
            TimelineView(.everyMinute) { timeline in
                VStack(alignment: .leading, spacing: 0) {
                    Header(now: timeline.date, saint: center.info?.saint)
                        .padding(.top, 12)
                    HStack(spacing: 14) {
                        Button { center.open(.ecam) } label: { NextCourseWidget(next: center.info?.next, now: timeline.date) }
                            .buttonStyle(PressStyle())
                        Button { center.open(.budget) } label: { BudgetWidget(budget: center.info?.budget) }
                            .buttonStyle(PressStyle())
                    }
                    .frame(height: 158)
                    .padding(.top, 26)
                    LazyVGrid(columns: columns, spacing: 22) {
                        ForEach(JarvisApp.allCases) { app in
                            Button { center.open(app) } label: { AppCell(app: app) }
                                .buttonStyle(PressStyle())
                        }
                    }
                    .padding(.top, 30)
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
        VStack(spacing: 7) {
            JarvisIcon(app: app)
                .frame(width: 62, height: 62)
            Text(app.title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.white)
                .lineLimit(1)
                .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }
}

struct Wallpaper: View {
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.02, green: 0.03, blue: 0.09), Color(red: 0.04, green: 0.08, blue: 0.22), Color(red: 0.09, green: 0.05, blue: 0.18)],
                           startPoint: .top, endPoint: .bottom)
            Circle()
                .fill(Color(red: 0.16, green: 0.62, blue: 1).opacity(0.45))
                .frame(width: 360, height: 360)
                .blur(radius: 110)
                .offset(x: 140, y: -300)
            Circle()
                .fill(Color(red: 0.55, green: 0.25, blue: 0.95).opacity(0.35))
                .frame(width: 380, height: 380)
                .blur(radius: 120)
                .offset(x: -150, y: 330)
            Circle()
                .fill(Color(red: 0.2, green: 0.85, blue: 0.95).opacity(0.16))
                .frame(width: 260, height: 260)
                .blur(radius: 90)
                .offset(x: -60, y: -40)
        }
        .ignoresSafeArea()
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

    private var greeting: String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = JarvisFormat.paris
        let h = cal.component(.hour, from: now)
        return h < 5 ? "Bonne nuit" : h < 18 ? "Bonjour" : "Bonsoir"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(JarvisFormat.capitalized(JarvisFormat.day.string(from: now)) + ((saint ?? "").isEmpty ? "" : " · " + (saint ?? "")))
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white.opacity(0.7))
                .lineLimit(1)
            HStack(alignment: .firstTextBaseline) {
                Text(greeting)
                    .font(.system(size: 34, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
                Spacer()
                Text(JarvisFormat.time.string(from: now))
                    .font(.system(size: 34, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(LinearGradient(colors: [Color(red: 0.6, green: 0.95, blue: 1), Color(red: 0.3, green: 0.6, blue: 1)], startPoint: .top, endPoint: .bottom))
            }
        }
    }
}

struct WidgetCard<Content: View>: View {
    let content: Content
    init(@ViewBuilder content: () -> Content) { self.content = content() }
    var body: some View {
        content
            .padding(15)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(.white.opacity(0.12), lineWidth: 0.7))
    }
}

struct WidgetTitle: View {
    let symbol: String
    let text: String
    let color: Color
    var body: some View {
        Label(text, systemImage: symbol)
            .font(.system(size: 12, weight: .bold))
            .textCase(.uppercase)
            .foregroundStyle(color)
            .labelStyle(.titleAndIcon)
            .lineLimit(1)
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
        WidgetCard {
            VStack(alignment: .leading, spacing: 6) {
                WidgetTitle(symbol: "graduationcap.fill", text: "Prochain cours", color: Color(red: 1, green: 0.62, blue: 0.3))
                if let next, let subject = next.subject {
                    Spacer(minLength: 0)
                    Text(subject)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(.white)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    Text(when)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.85))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Text([next.type ?? "", next.room ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.white.opacity(0.55))
                        .lineLimit(1)
                } else {
                    Spacer(minLength: 0)
                    Text("Aucun cours à venir")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                    Text("Ouvre ECAM pour mettre à jour")
                        .font(.system(size: 12))
                        .foregroundStyle(.white.opacity(0.6))
                }
            }
        }
    }
}

struct BudgetWidget: View {
    let budget: JarvisInfo.Budget?

    var body: some View {
        WidgetCard {
            VStack(alignment: .leading, spacing: 6) {
                WidgetTitle(symbol: "eurosign.circle.fill", text: "Budget", color: Color(red: 0.35, green: 0.9, blue: 0.6))
                Spacer(minLength: 0)
                if let budget, let left = budget.left {
                    Text(left)
                        .font(.system(size: 30, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(budget.over == true ? Color(red: 1, green: 0.42, blue: 0.42) : .white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text(budget.over == true ? "dépassé aujourd’hui" : "à dépenser aujourd’hui")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.75))
                    Text(budget.status == "ok" ? "Dans le vert" : budget.status == "late" ? "Au-dessus du rythme" : budget.status == "over" ? "Budget du mois dépassé" : "")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.white.opacity(0.55))
                        .lineLimit(1)
                } else {
                    Text("Pas encore réglé")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                    Text("Touche pour ouvrir le budget")
                        .font(.system(size: 12))
                        .foregroundStyle(.white.opacity(0.6))
                }
            }
        }
    }
}
