import UIKit
import UserNotifications
import BackgroundTasks

// Offres d'alternance iziA : le serveur les lit toutes les 20 min (cloud/src/izia.js). Ici, l'app vient chercher les
// alertes en arrière-plan quand iOS l'autorise (au plus tôt 20 min, en pratique plus espacé) et les affiche.
@MainActor enum Offres {
    private static let urlKey = "offresURL", seenKey = "offresVues"
    private static var running = false

    struct Alerte: Decodable { var id: String; var title: String; var body: String; var url: String }

    static var active: Bool { UserDefaults.standard.string(forKey: urlKey) != nil }

    /// Lien secret transmis par l'app web (jarvis.js → jarvisOffresLink)
    static func setLink(_ link: String) {
        guard let url = URL(string: link), url.scheme == "https" else { return }
        UserDefaults.standard.set(link, forKey: urlKey)
        Task { await check() }
    }

    /// iOS ne garde qu'une demande de réveil par app : celle de Mon Ciné sert aussi aux offres
    static func planifier() {
        if Accueil.shared.ready { Veille.planifier() }
        guard active else { return }
        let request = BGAppRefreshTaskRequest(identifier: Veille.id)
        request.earliestBeginDate = .now.addingTimeInterval(20 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func check() async {
        guard !running, let link = UserDefaults.standard.string(forKey: urlKey), let url = URL(string: link) else { return }
        running = true
        defer { running = false }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let alertes = try? JSONDecoder().decode([Alerte].self, from: data) else { return }
        let seen = UserDefaults.standard.stringArray(forKey: seenKey)
        let fresh = alertes.filter { !(seen ?? []).contains($0.id) }
        UserDefaults.standard.set(Array(((seen ?? []) + fresh.map(\.id)).suffix(300)), forKey: seenKey)
        guard seen != nil else { return } // première lecture : les offres déjà trouvées sont dans la liste
        for alerte in fresh.suffix(5) {
            let content = UNMutableNotificationContent()
            content.title = alerte.title
            content.body = alerte.body
            content.sound = .default
            content.threadIdentifier = "offres"
            content.userInfo = ["url": alerte.url]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "offre-\(alerte.id)", content: content, trigger: nil))
        }
    }
}
