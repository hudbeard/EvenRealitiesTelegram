import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomInt, createHash, createHmac } from "node:crypto";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export class Store {
  db: DatabaseSync;
  private pairingKey = randomBytes(32);

  private displayToken(pairHash: string) {
    return createHmac("sha256", this.pairingKey).update(pairHash).digest("hex");
  }
  constructor(
    path: string,
    public now: () => number = Date.now,
  ) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      DROP TABLE IF EXISTS pairing;
      CREATE TABLE pairing(id TEXT PRIMARY KEY,code TEXT UNIQUE,expiresAt INTEGER NOT NULL,tokenHash TEXT);
      CREATE TABLE IF NOT EXISTS sessions(tokenHash TEXT PRIMARY KEY,expiresAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  }
  close() {
    this.db.close();
  }
  pair() {
    this.db.prepare("DELETE FROM pairing WHERE expiresAt <= ?").run(this.now());
    this.db.prepare("DELETE FROM sessions WHERE expiresAt <= ?").run(this.now());
    if (
      (
        this.db.prepare("SELECT COUNT(*) AS n FROM pairing").get() as {
          n: number;
        }
      ).n >= 30
    )
      throw new Problem(429, "Too many pairing requests. Wait five minutes.");
    // The display holds a high-entropy verifier; the human only reads the short code.
    const id = randomBytes(32).toString("hex");
    const codeExists = this.db.prepare("SELECT 1 FROM pairing WHERE code=?");
    let code: string;
    do { code = String(randomInt(100000, 1000000)); } while (codeExists.get(code));
    const expiresAt = this.now() + 300000;
    this.db.prepare("INSERT INTO pairing(id,code,expiresAt) VALUES(?,?,?)").run(hash(id), code, expiresAt);
    return { id, code, expiresAt };
  }
  approve(code: string) {
    const pair = this.db
      .prepare(
        "SELECT id FROM pairing WHERE code=? AND expiresAt>? AND tokenHash IS NULL",
      )
      .get(code, this.now()) as { id: string } | undefined;
    if (!pair) return false;
    const tokenHash = hash(this.displayToken(pair.id));
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("INSERT INTO sessions VALUES(?,?)")
        .run(tokenHash, this.now() + 4 * 3600000);
      this.db
        .prepare("UPDATE pairing SET tokenHash=?,code=NULL WHERE id=?")
        .run(tokenHash, pair.id);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    return true;
  }
  pairing(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Problem(410, "Pairing expired. Start again.");
    const pairHash = hash(id);
    const row = this.db.prepare("SELECT tokenHash FROM pairing WHERE id=? AND expiresAt>?")
      .get(pairHash, this.now()) as { tokenHash: string | null } | undefined;
    if (!row) throw new Problem(410, "Pairing expired. Start again.");
    // A retry can recover the same token during the short pairing window.
    // The verifier and resulting bearer are not stored in plaintext.
    return { token: row.tokenHash ? this.displayToken(pairHash) : null };
  }
  revokeAll() {
    this.db.exec("BEGIN IMMEDIATE; DELETE FROM pairing; DELETE FROM sessions; COMMIT;");
  }
  authorize(token: string) {
    return (
      !!token &&
      !!this.db
        .prepare("SELECT 1 FROM sessions WHERE tokenHash=? AND expiresAt>?")
        .get(hash(token), this.now())
    );
  }
  revoke(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE tokenHash=?").run(hash(token));
    this.db.prepare("DELETE FROM pairing WHERE tokenHash=?").run(hash(token));
  }
}
