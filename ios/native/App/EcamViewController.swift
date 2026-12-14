import Capacitor
import UIKit
import WebKit

// Vue web Capacitor qui charge l'app ECAM (adresse dans Resources/capacitor.config.json)
// et lui donne accès à l'enregistreur natif : window.Capacitor.Plugins.EcamRecorder.
// Jarvis : une instance par app de l'accueil (ECAM, Budget, Cinéma…), qui dit à la page web quelle app elle est.
class EcamViewController: CAPBridgeViewController, UITabBarDelegate, JarvisScreen {
    static let site = "https://ecam-app.cyprien-veyret.workers.dev"
    private(set) var app: JarvisApp = .ecam
    /// Page racine de l'app, sans feuille ouverte : le glissement depuis le bord ramène à l'accueil Jarvis
    private(set) var atRoot = true

    // Retour à l'accueil seulement depuis le bord gauche ou le haut, et à la racine de l'app : ailleurs on fait défiler la page
    func allowsHomeSwipe(at point: CGPoint) -> Bool { atRoot && (point.x < 60 || point.y < 150) }

    convenience init(app: JarvisApp) {
        self.init(nibName: nil, bundle: nil)
        self.app = app
    }

    // Onglets natifs (Liquid Glass sur iOS 26) : l'app web dit lequel est actif, la barre lui dit lequel est touché
    static let tabs = [("agenda", "Agenda", "calendar"), ("devoirs", "Devoirs", "checkmark.circle"), ("assistant", "Assistant", "sparkles"),
                       ("notes", "Notes", "rosette"), ("ecam", "ECAM", "square.grid.2x2")]
    let tabBar = UITabBar()
    // Copie de l'app enregistrée par la partie web à chaque ouverture en ligne
    static let shellFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("offline-shell.html")
    private var offlineNav: OfflineNavigation?

    // Horloge de nuit : paysage, sans barre d'état ni barre d'accueil, écran jamais en veille. Le reste de l'app : portrait.
    private(set) var clockMode = false
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { clockMode ? .landscape : .portrait }
    override var prefersStatusBarHidden: Bool { clockMode || super.prefersStatusBarHidden }
    override var prefersHomeIndicatorAutoHidden: Bool { clockMode }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { clockMode ? .all : [] }

    func setClock(_ on: Bool) {
        clockMode = on
        UIApplication.shared.isIdleTimerDisabled = on
        webView?.allowsBackForwardNavigationGestures = !on // pas de « retour » en effleurant le bord la nuit
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        setNeedsUpdateOfSupportedInterfaceOrientations()
        view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscapeRight : .portrait)) { _ in }
    }

    override func capacitorDidLoad() {
        // Avant le chargement de la page : quelle app de Jarvis elle affiche (lu par jarvis.js)
        if let mode = app.webMode {
            let script = WKUserScript(source: "window.JARVIS_APP = \"\(mode)\";", injectionTime: .atDocumentStart, forMainFrameOnly: true)
            webView?.configuration.userContentController.addUserScript(script)
        }
        bridge?.registerPluginInstance(RecorderPlugin())
        // Page à part (Partage) : chargée juste après le démarrage de Capacitor
        if let path = app.path, let url = URL(string: Self.site + path) {
            DispatchQueue.main.async { [weak self] in self?.webView?.load(URLRequest(url: url)) }
        }
        if #unavailable(iOS 18.0) { // avant iOS 18 (pas de transition « zoom ») : glisser depuis le bord gauche = accueil
            let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeHome(_:)))
            edge.edges = .left
            view.addGestureRecognizer(edge)
        }
        // Site injoignable (avion, pas de réseau) ou qui ne répond pas après 6 s : on affiche la copie de l'app
        if let web = webView {
            let nav = OfflineNavigation(next: web.navigationDelegate) { [weak self] in self?.loadShell() }
            offlineNav = nav
            web.navigationDelegate = nav
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            if self?.webView?.isLoading == true { self?.loadShell() }
        }
        // Comportement iOS : glisser depuis le bord gauche = retour, pas de rebond de la page entière
        webView?.allowsBackForwardNavigationGestures = true
        webView?.scrollView.bounces = false
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        // Fond natif aux couleurs du thème (sinon fond sombre visible en mode clair au lancement et sous le clavier)
        let bg = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.047, green: 0.051, blue: 0.059, alpha: 1) : UIColor(red: 0.961, green: 0.965, blue: 0.973, alpha: 1) }
        view.backgroundColor = bg
        webView?.backgroundColor = bg
        webView?.scrollView.backgroundColor = bg

        tabBar.delegate = self
        tabBar.tintColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 1, green: 0.478, blue: 0.2, alpha: 1) : UIColor(red: 0.91, green: 0.349, blue: 0.047, alpha: 1) }
        tabBar.items = Self.tabs.enumerated().map { i, t in
            UITabBarItem(title: t.1, image: UIImage(systemName: t.2), selectedImage: UIImage(systemName: t.2 + ".fill") ?? UIImage(systemName: t.2)).tagged(i)
        }
        tabBar.isHidden = true // affichée quand l'app web le demande (une ancienne version web garde sa propre barre)
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(tabBar)
        NSLayoutConstraint.activate([
            tabBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
    }

    // Même adresse que le site : la page garde ses données (clé, agenda…) et ses appels au serveur remarchent dès le retour du réseau
    func loadShell() {
        guard app.path == nil, let web = webView, let html = try? String(contentsOf: Self.shellFile, encoding: .utf8),
              let url = URL(string: Self.site + "/") else { return }
        web.stopLoading()
        web.loadSimulatedRequest(URLRequest(url: url), responseHTML: html)
    }

    // ---------- Jarvis ----------
    func setRoot(_ root: Bool) {
        atRoot = root
        // À la racine, le bord gauche sert au retour à l'accueil, pas à l'historique de la page
        webView?.allowsBackForwardNavigationGestures = !root && !clockMode
    }

    @objc private func edgeHome(_ g: UIScreenEdgePanGestureRecognizer) {
        guard atRoot, g.state == .ended, g.translation(in: view).x > 80 else { return }
        JarvisCenter.shared.goHome()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        webView?.evaluateJavaScript("window.jarvisShown && window.jarvisShown()")
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil { JarvisCenter.shared.didClose(self) }
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        UISelectionFeedbackGenerator().selectionChanged()
        webView?.evaluateJavaScript("window.nativeTab && nativeTab('\(Self.tabs[item.tag].0)')")
    }

    // selected : onglet actif (nil = inchangé) ; hidden : masquée pendant une feuille ou sur l'écran de connexion
    func setTabs(selected: String?, hidden: Bool) {
        if let s = selected, let i = Self.tabs.firstIndex(where: { $0.0 == s }) { tabBar.selectedItem = tabBar.items?[i] }
        guard hidden != (tabBar.isHidden || tabBar.alpha == 0) else { return }
        if !hidden { tabBar.isHidden = false }
        UIView.animate(withDuration: 0.28, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState]) {
            self.tabBar.alpha = hidden ? 0 : 1
            self.tabBar.transform = hidden ? CGAffineTransform(translationX: 0, y: 24) : .identity
        } completion: { _ in if hidden && self.tabBar.alpha == 0 { self.tabBar.isHidden = true } }
    }

    // Thème choisi dans l'app : clair, sombre ou celui de l'iPhone (barre d'état, clavier, alertes suivent)
    func setTheme(_ mode: String) {
        view.window?.overrideUserInterfaceStyle = mode == "light" ? .light : mode == "dark" ? .dark : .unspecified
    }
}

private extension UITabBarItem {
    func tagged(_ t: Int) -> UITabBarItem { tag = t; return self }
}

// Laisse Capacitor gérer la navigation et signale seulement l'échec du chargement de la page
final class OfflineNavigation: NSObject, WKNavigationDelegate {
    private weak var next: WKNavigationDelegate?
    private let onFail: () -> Void

    init(next: WKNavigationDelegate?, onFail: @escaping () -> Void) {
        self.next = next
        self.onFail = onFail
    }

    override func responds(to aSelector: Selector!) -> Bool { super.responds(to: aSelector) || next?.responds(to: aSelector) == true }
    override func forwardingTarget(for aSelector: Selector!) -> Any? { next }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        next?.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        if (error as NSError).code != NSURLErrorCancelled { onFail() } // « annulé » : c'est nous, ou l'utilisateur
    }
}
