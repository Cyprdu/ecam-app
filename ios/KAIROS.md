# Kairos dans Jarvis — décisions

Kairos suit la spécification « Kairos — spécification complète », avec ces adaptations :

- **Dans Jarvis, pas d'app à part.** Kairos est une app de l'accueil Jarvis (icône sablier). Le compte Apple gratuit
  est déjà à 3 identifiants d'app (Jarvis, widget, Partage) : Kairos n'ajoute aucune extension ni identifiant.
  Dans Raccourcis, les actions apparaissent sous **Jarvis**, et l'action du blocage est **Ouvrir l'app › Jarvis**.
- **Écran de blocage.** Quand Jarvis s'ouvre et que l'automatisation a répondu `blocked` il y a moins de 60 s,
  Jarvis ouvre Kairos sur l'écran noir. Il reste affiché tant que Jarvis est au premier plan. Quitter Jarvis le retire,
  sinon ECAM et les autres apps de Jarvis deviendraient inaccessibles.
- **Code obligatoire au premier lancement** : seulement pour Kairos, pas pour le reste de Jarvis.
- **iOS minimum** : celui de Jarvis (26), au lieu de 17.
- **Expiration SideStore** : date lue dans le profil embarqué (`embedded.mobileprovision`) plutôt qu'une date de build.
  L'alerte apparaît à moins de 2 jours de l'expiration, ce qui revient à « plus de 5 jours ».
- **Identifiants des apps** : chaînes (UUID en texte), pour un JSON lisible.
- **Anti-force brute** : 5 erreurs → 15 min ; chaque nouvelle série de 5 double l'attente (30, puis 60 min au plus).
- **PBKDF2** : 200 000 itérations, sel de 16 octets, dans le trousseau
  (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`).
- **Versets** : Bible Crampon 1923 (domaine public), texte extrait automatiquement de Wikisource, mot pour mot,
  ponctuation et crochets du traducteur compris (ex. « Ayez donc soin, [mes frères] », « nos jours. afin »).
  Psaumes en numérotation hébraïque, comme Crampon. Exclu : **Jc 4, 13-15**, car les numéros de versets sont décalés
  sur Wikisource. Portion courte retenue : Rm 13, 11 ; Hé 12, 1 ; Pr 6, 9-11 ; Mt 6, 20-21. Total : 31 versets.
- **Tests** : la logique (`KairosLogic.swift`, sans interface) est testée par `ios/tests/kairos` sur le Mac de GitHub,
  avant chaque compilation. Les tests T1 à T13 sur iPhone restent à faire, en notant les résultats ici.

## Résultats des tests sur iPhone

| Test | Résultat |
|---|---|
| T1 à T13 | à faire |
