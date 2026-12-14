import SwiftUI
import UIKit
import UniformTypeIdentifiers

// « Partager › Jarvis » : envoie aussitôt ce qui est partagé (texte, lien, photo, fichier) vers la page Partage du PC.
// L'extension ne voit pas les données de l'app (pas de groupe d'apps avec un compte gratuit) : elle garde son propre
// lien d'envoi, lu une fois dans le presse-papier (Jarvis › Partage › « Activer le menu Partager »).

@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        let host = UIHostingController(rootView: ShareCard(model: model) { [weak self] in self?.finish() })
        host.view.backgroundColor = .clear
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        model.onDone = { [weak self] in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { self?.finish() }
        }
        model.start(items: extensionContext?.inputItems as? [NSExtensionItem] ?? [])
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}

enum Payload {
    case text(String)
    case file(URL, name: String, mime: String)
}

final class ShareModel: NSObject, ObservableObject, URLSessionTaskDelegate {
    enum Phase: Equatable { case preparing, sending, done, needsLink, failed(String) }

    @Published var phase: Phase = .preparing
    @Published var label = "Préparation…"
    @Published var progress: Double = 0
    var onDone: (() -> Void)?
    private var items: [NSExtensionItem] = []
    private static let linkKey = "clipURL"
    private static let pattern = #"^https://[a-z0-9.-]+/clip/[0-9a-f]{24}$"#

    private var link: URL? {
        get { UserDefaults.standard.string(forKey: Self.linkKey).flatMap(URL.init(string:)) }
        set { UserDefaults.standard.set(newValue?.absoluteString, forKey: Self.linkKey) }
    }

    func start(items: [NSExtensionItem]) {
        self.items = items
        if link == nil { adoptPasteboardLink() }
        guard link != nil else { phase = .needsLink; return }
        Task { await send() }
    }

    /// Lien copié depuis Jarvis › Partage : reconnu et gardé
    @discardableResult
    func adoptPasteboardLink() -> Bool {
        guard UIPasteboard.general.hasStrings, let s = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines),
              s.range(of: Self.pattern, options: .regularExpression) != nil, let url = URL(string: s) else { return false }
        link = url
        return true
    }

    func retryWithPasteboard() {
        if adoptPasteboardLink() { phase = .preparing; Task { await send() } }
        else { label = "Aucun lien Jarvis dans le presse-papier" }
    }

    @MainActor private func set(_ p: Phase, _ l: String) { phase = p; label = l }

    private func send() async {
        let payloads = await collect()
        guard !payloads.isEmpty else { await set(.failed("Rien à envoyer"), "Rien à envoyer"); return }
        for (i, p) in payloads.enumerated() {
            let what: String
            switch p {
            case .text(let t): what = t.hasPrefix("http") ? "le lien" : "le texte"
            case .file(_, let name, _): what = name
            }
            await set(.sending, payloads.count > 1 ? "Envoi \(i + 1) sur \(payloads.count)…" : "Envoi de \(what)…")
            do { try await upload(p) } catch {
                await set(.failed(error.localizedDescription), "Échec : \(error.localizedDescription)")
                return
            }
        }
        await MainActor.run {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            set(.done, payloads.count > 1 ? "\(payloads.count) éléments envoyés au PC" : "Envoyé au PC")
            onDone?()
        }
    }

    private func upload(_ p: Payload) async throws {
        guard let target = link else { throw URLError(.badURL) }
        var req = URLRequest(url: target)
        req.httpMethod = "POST"
        req.setValue("iphone", forHTTPHeaderField: "x-source")
        req.timeoutInterval = 600
        let (data, resp): (Data, URLResponse)
        switch p {
        case .text(let t):
            req.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "content-type")
            (data, resp) = try await URLSession.shared.upload(for: req, from: Data(t.utf8), delegate: self)
        case .file(let url, let name, let mime):
            req.setValue(mime, forHTTPHeaderField: "content-type")
            req.setValue(name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "Fichier", forHTTPHeaderField: "x-name")
            (data, resp) = try await URLSession.shared.upload(for: req, fromFile: url, delegate: self)
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { link = nil; throw NSError(domain: "Jarvis", code: 401, userInfo: [NSLocalizedDescriptionKey: "lien expiré, réactive-le dans Jarvis › Partage"]) }
        guard code < 300 else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw NSError(domain: "Jarvis", code: code, userInfo: [NSLocalizedDescriptionKey: msg ?? "erreur \(code)"])
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard totalBytesExpectedToSend > 0 else { return }
        let p = Double(totalBytesSent) / Double(totalBytesExpectedToSend)
        DispatchQueue.main.async { self.progress = p }
    }

    // ---------- Ce qui est partagé → textes et fichiers ----------
    private func collect() async -> [Payload] {
        var out: [Payload] = []
        for item in items {
            let providers = item.attachments ?? []
            // Safari : un lien (+ parfois son titre en texte) → seulement le lien
            let hasWebURL = providers.contains { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !$0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }
            for p in providers {
                if let payload = await load(p, skipText: hasWebURL) { out.append(payload) }
            }
            if providers.isEmpty, let t = item.attributedContentText?.string, !t.isEmpty { out.append(.text(t)) }
        }
        return out
    }

    private func load(_ p: NSItemProvider, skipText: Bool) async -> Payload? {
        if p.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            if let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL { return .text(url.absoluteString) }
        }
        let types = p.registeredTypeIdentifiers.compactMap(UTType.init)
        let isText = types.contains { $0.conforms(to: .plainText) } && !types.contains { $0.conforms(to: .image) || $0.conforms(to: .audiovisualContent) || $0.conforms(to: .pdf) }
        if isText && !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            if skipText { return nil }
            if let s = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { return .text(s) }
        }
        // Fichier : le type le plus précis proposé
        guard let type = types.first(where: { $0.conforms(to: .data) || $0.conforms(to: .content) }) ?? types.first else { return nil }
        return await withCheckedContinuation { (cont: CheckedContinuation<Payload?, Never>) in
            _ = p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { return cont.resume(returning: nil) }
                // Copie : le fichier fourni disparaît à la fin de ce bloc
                let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                var name = p.suggestedName.map { $0 + (URL(fileURLWithPath: $0).pathExtension.isEmpty ? "." + url.pathExtension : "") } ?? url.lastPathComponent
                var dest = dir.appendingPathComponent(name)
                guard (try? FileManager.default.copyItem(at: url, to: dest)) != nil else { return cont.resume(returning: nil) }
                var fileType = UTType(filenameExtension: dest.pathExtension) ?? type
                // Photo HEIC (iPhone) → JPEG, lisible partout sur le PC
                if fileType.conforms(to: .heic) || fileType.conforms(to: .heif), let img = UIImage(contentsOfFile: dest.path), let jpg = img.jpegData(compressionQuality: 0.9) {
                    name = (name as NSString).deletingPathExtension + ".jpg"
                    let jpgURL = dir.appendingPathComponent(name)
                    if (try? jpg.write(to: jpgURL)) != nil { dest = jpgURL; fileType = .jpeg }
                }
                cont.resume(returning: .file(dest, name: name, mime: fileType.preferredMIMEType ?? "application/octet-stream"))
            }
        }
    }
}

struct ShareCard: View {
    @ObservedObject var model: ShareModel
    let close: () -> Void

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.35).ignoresSafeArea().onTapGesture(perform: close)
            VStack(spacing: 14) {
                HStack(spacing: 12) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(LinearGradient(colors: [Color(red: 0.22, green: 0.83, blue: 0.95), Color(red: 0.04, green: 0.42, blue: 1)], startPoint: .topLeading, endPoint: .bottomTrailing))
                        Image(systemName: icon).font(.system(size: 20, weight: .bold)).foregroundStyle(.white)
                    }
                    .frame(width: 46, height: 46)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Jarvis · Partage").font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary)
                        Text(model.label).font(.system(size: 17, weight: .semibold)).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                if model.phase == .sending {
                    ProgressView(value: model.progress > 0 ? model.progress : nil, total: 1).tint(Color(red: 0.04, green: 0.52, blue: 1))
                }
                if model.phase == .needsLink {
                    Text("Première fois : ouvre Jarvis › Partage › « Activer le menu Partager », puis reviens ici.")
                        .font(.system(size: 14)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                    HStack {
                        Button("Annuler", action: close).buttonStyle(.bordered)
                        Spacer()
                        Button("J’ai copié le lien") { model.retryWithPasteboard() }.buttonStyle(.borderedProminent)
                    }
                } else if case .failed = model.phase {
                    Button("Fermer", action: close).buttonStyle(.bordered).frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .padding(18)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
            .padding(.horizontal, 12)
            .padding(.bottom, 12)
            .onAppear { if model.phase == .needsLink { model.label = "Activer le partage vers le PC" } }
        }
    }

    private var icon: String {
        switch model.phase {
        case .done: return "checkmark"
        case .failed: return "exclamationmark"
        case .needsLink: return "link"
        default: return "arrow.up"
        }
    }
}
