import Foundation

// Tests de la logique Kairos (exécutés sur le Mac de GitHub avant la compilation de Jarvis)
var failures = 0
func check(_ ok: Bool, _ name: String, line: Int = #line) {
    if !ok { failures += 1; print("ÉCHEC (ligne \(line)) : \(name)") }
}
var cal = Calendar(identifier: .gregorian)
cal.timeZone = TimeZone(identifier: "Europe/Paris")!
func at(_ d: Int, _ h: Int, _ m: Int = 0, _ s: Int = 0) -> Date {
    cal.date(from: DateComponents(year: 2026, month: 12, day: d, hour: h, minute: m, second: s))!
}
func fresh(limit: Int = 1) -> KairosState {
    var st = KairosState()
    st.apps = [BlockedApp(id: "insta", label: "Instagram", dailyLimitMinutes: limit), BlockedApp(id: "tt", label: "TikTok", dailyLimitMinutes: 30)]
    return st
}

// Clôture simple
var st = fresh()
check(st.start("insta", at: at(17, 21), calendar: cal) == .ok(remaining: 60), "première ouverture")
check(st.end("insta", at: at(17, 21, 0, 30), calendar: cal) == 30, "30 s comptées")
check(st.today.usedSeconds["insta"] == 30, "cumul 30 s")
// Limite atteinte → blocked, sans session
_ = st.start("insta", at: at(17, 21, 1), calendar: cal)
st.end("insta", at: at(17, 21, 2), calendar: cal)
check(st.start("insta", at: at(17, 21, 3), calendar: cal) == .blocked, "bloquée après la limite")
check(st.currentSession == nil, "pas de session si bloquée")
check(st.shouldBlock(now: at(17, 21, 3, 30)) == "insta", "écran de blocage dans la minute")
check(st.shouldBlock(now: at(17, 21, 5)) == nil, "plus d'écran de blocage après 60 s")
// Fermée reçue pour une session inexistante (Jarvis ouvert par le raccourci) : ignorée
check(st.end("insta", at: at(17, 21, 3, 1), calendar: cal) == nil, "fermée sans session ignorée")
// Bonus +15 min, puis consommé
st.grant(.minutes(15), to: "insta", at: at(17, 21, 4), calendar: cal)
check(st.settings.lastBlockedAppID == nil, "déblocage vide l'app bloquée")
check(st.start("insta", at: at(17, 21, 5), calendar: cal) == .ok(remaining: 15 * 60 - 30), "bonus disponible")
st.end(nil, at: at(17, 21, 25), calendar: cal)
check(st.start("insta", at: at(17, 21, 26), calendar: cal) == .blocked, "bonus consommé")
// Jusqu'à demain, puis remise à zéro
st.grant(.untilTomorrow, to: "insta", at: at(17, 21, 27), calendar: cal)
check(st.start("insta", at: at(17, 21, 28), calendar: cal) == .ok(remaining: KairosState.unlimited), "illimité")
st.end("insta", at: at(17, 23, 0), calendar: cal)
check(st.today.usedSeconds["insta"]! < 3 * 3600, "plafond de 30 min")
check(st.start("insta", at: at(18, 9), calendar: cal) == .ok(remaining: 60), "lendemain : limite rétablie, bonus effacés")
check(st.today.extraSeconds.isEmpty && st.today.unlimited.isEmpty, "bonus effacés")

// Plafond de session (fermée perdue)
st = fresh(limit: 600)
_ = st.start("tt", at: at(17, 10), calendar: cal)
check(st.end("tt", at: at(17, 14), calendar: cal) == 30 * 60, "plafond 30 min")

// Clôture implicite par une autre app
st = fresh(limit: 600)
_ = st.start("insta", at: at(17, 10), calendar: cal)
_ = st.start("tt", at: at(17, 10, 5), calendar: cal)
check(st.today.usedSeconds["insta"] == 300 && st.currentSession?.appID == "tt", "clôture implicite")
check(st.end("insta", at: at(17, 10, 6), calendar: cal) == nil && st.currentSession != nil, "fermée d'une autre app ignorée")

// Passage de minuit : seule la part du nouveau jour compte
st = fresh(limit: 600)
_ = st.start("insta", at: at(17, 23, 50), calendar: cal)
check(st.end("insta", at: at(18, 0, 10), calendar: cal) == 600, "part après minuit seulement")
check(st.today.dayKey == "2026-12-18", "nouveau jour")
// Heure de remise à zéro décalée (4 h)
st = fresh(limit: 600); st.settings.dayResetHour = 4
check(KairosState.dayKey(at(18, 2), resetHour: 4, calendar: cal) == "2026-12-17", "2 h compte pour la veille")
check(KairosState.dayKey(at(18, 5), resetHour: 4, calendar: cal) == "2026-12-18", "5 h compte pour le jour")

// App inconnue : fail-open
st = fresh()
check(st.start("zzz", at: at(17, 10), calendar: cal) == .unknown && st.currentSession == nil, "app inconnue")

// Anti-force brute
st = fresh()
for i in 0..<5 { st.codeResult(false, at: at(17, 12, i)) }
check(st.lockedUntil(now: at(17, 12, 5)) == at(17, 12, 19), "5 échecs : 15 min")
for i in 0..<5 { st.codeResult(false, at: at(17, 13, i)) }
check(st.lockedUntil(now: at(17, 13, 5)) == at(17, 13, 34), "10 échecs : 30 min")
for i in 0..<10 { st.codeResult(false, at: at(17, 14, i)) }
check(st.lockedUntil(now: at(17, 14, 10)) == at(17, 15, 9), "plafond 60 min")
st.codeResult(true, at: at(17, 16))
check(st.lockedUntil(now: at(17, 16)) == nil && st.settings.failedAttempts == 0, "succès remet à zéro")

// Versets : jamais l'un des 8 derniers
st = fresh()
let ids = (1...10).map { "v\($0)" }
var seen: [String] = []
for _ in 0..<50 { let v = st.pickVerse(from: ids)!; check(!seen.suffix(8).contains(v), "verset répété trop tôt"); seen.append(v) }
// Journal plafonné
for i in 0..<400 { st.record(at(17, 1), "t", "\(i)") }
check(st.log.count == 300, "journal 300")
check(kairosFold(" YouTube ") == kairosFold("youtube") && kairosFold("Été") == kairosFold("ete"), "libellés")

if failures > 0 { print("\(failures) test(s) en échec"); exit(1) }
print("Kairos : tous les tests passent")
