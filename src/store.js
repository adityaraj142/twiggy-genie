import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

export const cities = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209], Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
};
export const allergens = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const cityNames = Object.keys(cities);
export const profileSchema = z.object({
  city: z.enum(cityNames).default('Bengaluru'),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.enum(allergens)).max(7).default([]),
  budget: z.number().int().min(1).max(100000).default(500),
  address: z.string().trim().max(300).default(''),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export const credentialsSchema = z.object({
  email: z.string().email().max(254).transform(v => v.toLowerCase()),
  password: z.string().min(8).max(128),
});
export class AppError extends Error {
  constructor(message, status = 400, code = 'INVALID_REQUEST') {
    super(message); this.status = status; this.code = code;
  }
}
export const restaurants = JSON.parse(readFileSync(new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url)));
export const dishes = JSON.parse(readFileSync(new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url)));
export const restaurantById = new Map(restaurants.map(r => [r.id, r]));
export const dishById = new Map(dishes.map(d => [d.id, d]));
export const restaurantDishes = new Map(restaurants.map(r => [r.id, dishes.filter(d => d.restaurant_id === r.id)]));
const hash = (t) => createHash('sha256').update(t).digest('hex');
const directory = resolve(process.env.DATA_DIR || './runtime');
mkdirSync(directory, { recursive: true });
export const db = new DatabaseSync(process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT ? ':memory:' : join(directory, 'twiggy.sqlite'));
db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT,
    profile TEXT NOT NULL, cart_version INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cart (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
    PRIMARY KEY(user_id,dish_id)
  );
  CREATE TABLE IF NOT EXISTS confirmations (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, expires_at INTEGER NOT NULL, snapshot TEXT NOT NULL,
    stage INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    snapshot TEXT NOT NULL, placed_at INTEGER NOT NULL, cancelled_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS conversations (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL
  );
`);
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function normalizedProfile(raw) {
  const p = profileSchema.parse(raw);
  const [lat, lng] = cities[p.city];
  if ((p.lat === undefined) !== (p.lng === undefined)) throw new AppError('Provide both latitude and longitude.');
  return { ...p, allergens: [...new Set(p.allergens)], lat: p.lat ?? lat, lng: p.lng ?? lng };
}
function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function verifyPassword(password, saved) {
  if (!saved) return false;
  const [salt] = saved.split(':');
  return timingSafeEqual(Buffer.from(passwordHash(password, salt)), Buffer.from(saved));
}
function session(userId) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), userId, Date.now() + 30 * 86400000);
  return token;
}
export function createUser(profile, credentials) {
  const id = randomUUID();
  const p = normalizedProfile(profile);
  if (credentials && db.prepare('SELECT id FROM users WHERE email=?').get(credentials.email)) {
    throw new AppError('Email already registered.', 409, 'EMAIL_EXISTS');
  }
  db.prepare('INSERT INTO users(id,email,password_hash,profile,created_at) VALUES (?,?,?,?,?)')
    .run(id, credentials?.email ?? null, credentials ? passwordHash(credentials.password) : null, JSON.stringify(p), Date.now());
  return { token: session(id), user: { id, email: credentials?.email ?? null, profile: p } };
}
export function login(credentials) {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(credentials.email);
  if (!u || !verifyPassword(credentials.password, u.password_hash)) throw new AppError('Invalid email or password.', 401, 'UNAUTHENTICATED');
  return { token: session(u.id), user: { id: u.id, email: u.email, profile: JSON.parse(u.profile) } };
}
export function authenticate(token) {
  if (!token || token.length > 200) throw new AppError('Bearer token required.', 401, 'UNAUTHENTICATED');
  const user = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hash(token), Date.now());
  if (!user) throw new AppError('Invalid or expired bearer token.', 401, 'UNAUTHENTICATED');
  return { id: user.id, email: user.email, profile: JSON.parse(user.profile), version: user.cart_version };
}
export function getUser(id) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) throw new AppError('User not found.', 404);
  return { id: u.id, email: u.email, profile: JSON.parse(u.profile), version: u.cart_version };
}
export function updateProfile(id, raw) {
  const profile = normalizedProfile(raw);
  db.prepare('UPDATE users SET profile=?,cart_version=cart_version+1 WHERE id=?').run(JSON.stringify(profile), id);
  return profile;
}
export function getConversation(id) {
  return JSON.parse(db.prepare('SELECT state FROM conversations WHERE user_id=?').get(id)?.state || '{}');
}
export function saveConversation(id, state) {
  db.prepare('INSERT INTO conversations VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET state=excluded.state').run(id, JSON.stringify(state));
}
