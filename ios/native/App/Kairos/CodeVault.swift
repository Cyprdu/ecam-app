import Foundation
import Security
import CommonCrypto

// Code de l'ami·e : jamais stocké en clair. Sel aléatoire + PBKDF2-HMAC-SHA256 dans le trousseau,
// lisible après le premier déverrouillage, propre à cet iPhone.
enum CodeVault {
    private static let service = "fr.cyprien.jarvis.kairos"
    private static let account = "code"
    private static let rounds: UInt32 = 200_000

    static var isSet: Bool { load() != nil }

    static func set(_ code: String) -> Bool {
        var bytes = [UInt8](repeating: 0, count: 16)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return false }
        let salt = Data(bytes)
        guard let hash = derive(code, salt: salt) else { return false }
        let blob = salt + hash
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = blob
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }

    static func verify(_ code: String) -> Bool {
        guard let blob = load(), blob.count == 48, let hash = derive(code, salt: Data(blob.prefix(16))) else { return false }
        var diff: UInt8 = 0   // comparaison en temps constant
        for (a, b) in zip(hash, blob.suffix(32)) { diff |= a ^ b }
        return diff == 0
    }

    private static func load() -> Data? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                    kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    private static func derive(_ code: String, salt: Data) -> Data? {
        var key = [UInt8](repeating: 0, count: 32)
        let saltBytes = [UInt8](salt)
        let status = CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), code, code.utf8.count, saltBytes, saltBytes.count,
                                          CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), rounds, &key, key.count)
        return status == Int32(kCCSuccess) ? Data(key) : nil
    }
}
