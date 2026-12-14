CREATE TABLE IF NOT EXISTS subjects (name TEXT PRIMARY KEY, hidden INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, subject TEXT, event_uid TEXT, name TEXT, kind TEXT, mime TEXT, size INTEGER, created TEXT, parent TEXT);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, subject TEXT, event_uid TEXT, due TEXT, title TEXT, kind TEXT, done INTEGER DEFAULT 0, created TEXT, note TEXT, scope TEXT);
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, type TEXT, subject TEXT, event_uid TEXT, params TEXT, status TEXT, created TEXT, result_file TEXT);
CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT);
CREATE TABLE IF NOT EXISTS sent (key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS events (uid TEXT PRIMARY KEY, data TEXT);
-- Sans ces index, chaque « document → son texte / son résumé » relisait toute la table (quota de lectures D1 gratuit épuisé)
CREATE INDEX IF NOT EXISTS files_parent ON files(parent, kind);
CREATE INDEX IF NOT EXISTS files_subject ON files(subject);
CREATE INDEX IF NOT EXISTS files_event ON files(event_uid);
-- Budget étudiant : montants en centimes, identifiant créé par l'app (renvoi sans doublon après une coupure réseau)
CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, day TEXT, cents INTEGER, category TEXT, label TEXT, created TEXT);
CREATE INDEX IF NOT EXISTS expenses_day ON expenses(day);
-- Partage iPhone ⇄ PC : textes ici, fichiers dans R2 (clip/<id>), gardés 3 jours
CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, kind TEXT, name TEXT, mime TEXT, size INTEGER, text TEXT, source TEXT, created TEXT);
CREATE INDEX IF NOT EXISTS clips_created ON clips(created);
