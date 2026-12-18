import UIKit
import Capacitor
import UserNotifications
import BackgroundTasks

// Démarrage de Jarvis : l'écran d'accueil (Jarvis.swift), qui ouvre ECAM et les autres apps (EcamViewController).
@main
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = HomeController()
        window?.makeKeyAndVisible()
        JarvisCenter.shared.preload()
        UNUserNotificationCenter.current().delegate = self
        // Réveil en arrière-plan : offres d'alternance, puis films suivis (Mon Ciné)
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Veille.id, using: nil) { task in
            Task { @MainActor in
                Offres.planifier()
                await Offres.check()
                if Veille.derniere < .now.addingTimeInterval(-4 * 3600) { await Veille.run(Store.shared) }
                task.setTaskCompleted(success: true)
            }
        }
        LiveActivity.end()                 // au démarrage rien n'enregistre : on retire un affichage resté d'avant
        Recorder.recoverInterrupted()      // enregistrement interrompu (app tuée, plantage) → réassemblé et envoyé
        Uploader.shared.resumePending()    // envois annulés ou échoués → relancés
        if let item = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem {
            DispatchQueue.main.async { self.openApp(named: item.type) }
            return false
        }
        return true
    }

    // Appui long sur l'icône Jarvis (Partage, ECAM, Horloge) et liens jarvis://open/partage (Raccourcis, widgets…)
    func application(_ application: UIApplication, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(openApp(named: shortcutItem.type))
    }

    @discardableResult
    func openApp(named name: String) -> Bool {
        guard let app = JarvisApp(rawValue: name.replacingOccurrences(of: "fr.cyprien.jarvis.", with: "")) else { return false }
        JarvisCenter.shared.open(app)
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        Recorder.recoverInterrupted()
        Uploader.shared.resumePending()
        Task { await Offres.check() }
        // Kairos : Jarvis ouvert par l'automatisation « app bloquée » → écran de blocage
        Task { @MainActor in
            if await KairosStore.shared.state().shouldBlock(now: .now) != nil { JarvisCenter.shared.open(.kairos) }
        }
        if Accueil.shared.ready && Veille.derniere < .now.addingTimeInterval(-1200) { Task { await Veille.run(Store.shared) } }
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        Uploader.shared.handOver()
        Offres.planifier()
    }

    // Fermée depuis le sélecteur d'apps pendant un enregistrement : on finalise la tranche en cours (fichier lisible),
    // l'envoi se fera à la prochaine ouverture
    func applicationWillTerminate(_ application: UIApplication) {
        Recorder.shared.terminate()
    }

    // Envois terminés pendant que l'app était en arrière-plan (voir Uploader)
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        Uploader.shared.backgroundCompletion = completionHandler
    }

    // Afficher la notification « Envoyé » même si l'app est au premier plan
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    // Toucher un rappel : ouvre la bonne page de l'app (userInfo["url"] = « /#cours/… », « /#devoirs »)
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        if let app = response.notification.request.content.userInfo["kairos"] as? String { // « Limite atteinte »
            await KairosStore.shared.markBlocked(app)
            await MainActor.run { JarvisCenter.shared.open(.kairos) }
            return
        }
        if response.notification.request.content.userInfo["film"] != nil { // rappel Mon Ciné : ouvre la fiche du film
            await Avis.shared.userNotificationCenter(center, didReceive: response)
            await MainActor.run { JarvisCenter.shared.open(.cinema) }
            return
        }
        guard let path = response.notification.request.content.userInfo["url"] as? String,
              let hash = path.split(separator: "#", maxSplits: 1).last, path.contains("#") else { return }
        let js = "location.hash = \(String(reflecting: "#" + hash))"
        let target: JarvisApp = hash.hasPrefix("offres") ? .offres : .ecam
        await MainActor.run {
            JarvisCenter.shared.open(target) { vc in
                // petit délai fixe pour laisser la page se charger au démarrage à froid
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { (vc as? EcamViewController)?.webView?.evaluateJavaScript(js) }
            }
        }
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.isFileURL { JarvisCenter.shared.open(.ecam); Incoming.shared.receive(url); return true } // « Ouvrir dans Jarvis » : rangé dans un cours
        if url.scheme == "jarvis" { return openApp(named: url.pathComponents.last(where: { $0 != "/" }) ?? url.host ?? "") }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }
}
