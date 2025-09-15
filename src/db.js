const Database = require('better-sqlite3');

const db = new Database('teachers.db');
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    employeeId TEXT NOT NULL UNIQUE,
    specialty TEXT DEFAULT '',
    whatsapp TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  );
`);

// Helpful indexes for search/sort
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_teachers_name ON teachers(name);
  CREATE INDEX IF NOT EXISTS idx_teachers_createdAt ON teachers(createdAt);
  CREATE INDEX IF NOT EXISTS idx_teachers_updatedAt ON teachers(updatedAt);
`);

// Users table for RBAC
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    passwordHash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    createdAt TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
`);

const insertStmt = db.prepare(`
  INSERT INTO teachers (name, employeeId, specialty, whatsapp)
  VALUES (@name, @employeeId, @specialty, @whatsapp)
  ON CONFLICT(employeeId) DO UPDATE SET
    name=excluded.name,
    specialty=excluded.specialty,
    whatsapp=excluded.whatsapp,
    updatedAt=datetime('now')
`);

const selectAll = db.prepare(`SELECT * FROM teachers ORDER BY id DESC`);
const selectById = db.prepare(`SELECT * FROM teachers WHERE id=?`);
const deleteById = db.prepare(`DELETE FROM teachers WHERE id=?`);
const deleteByEmployeeId = db.prepare(`DELETE FROM teachers WHERE employeeId=?`);
const selectByEmployeeId = db.prepare(`SELECT * FROM teachers WHERE employeeId=?`);
const selectUserByUsername = db.prepare(`SELECT * FROM users WHERE username=?`);
const insertUser = db.prepare(`INSERT INTO users (username, passwordHash, role) VALUES (@username, @passwordHash, @role)`);

module.exports = { db, insertStmt, selectAll, selectById, deleteById, deleteByEmployeeId, selectByEmployeeId, selectUserByUsername, insertUser };


