// Accounts from the command line (on the VPS: make users ARGS="…", or
// docker compose exec backend node dist/scripts/users.js …).
//
//   users list
//   users create <username> [--admin] [--apps piano,learn]   prints a generated password
//   users reset <username>                                   new generated password
//   users grant <username> <app>…    users revoke <username> <app>…
//   users import <file.json>         accounts exported from the apps (deploy/import-accounts.sh)
import 'dotenv/config';
import fs from 'node:fs';
import { APP_IDS, isAppId, type AppId } from '../apps.js';
import { generatePassword, hashPassword } from '../auth/crypto.js';
import { destroyUserSessions } from '../auth/session.js';
import { openDatabase, type DB } from '../db/index.js';
import { parseApps, usernameRule } from '../users.js';

const db = openDatabase();
const [command, ...args] = process.argv.slice(2);

function die(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function find(username: string | undefined) {
  if (!username) die('Identifiant manquant');
  const row = db.prepare('SELECT id, username, apps FROM users WHERE lower(username) = lower(?)').get(username) as
    | { id: number; username: string; apps: string }
    | undefined;
  return row ?? die(`Compte introuvable : ${username}`);
}

function appsArg(list: string[]): AppId[] {
  const apps = list.flatMap((a) => a.split(',')).filter(Boolean);
  for (const a of apps) if (!isAppId(a)) die(`App inconnue : ${a} (${APP_IDS.join(', ')})`);
  return apps as AppId[];
}

interface Imported {
  username: string;
  display_name?: string | null;
  password_hash: string;
  is_admin?: boolean;
  app: string;
}

// Same username in several apps: one account, opening all of them. The first
// password met is kept (the file's order).
function importAccounts(dbx: DB, file: string) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8')) as Imported[];
  let created = 0;
  let merged = 0;
  for (const a of list) {
    if (!usernameRule.test(a.username) || !a.password_hash?.startsWith('scrypt$') || !isAppId(a.app)) {
      console.log(`  ignoré : ${a.username} (${a.app})`);
      continue;
    }
    const existing = dbx.prepare('SELECT id, apps, is_admin FROM users WHERE lower(username) = lower(?)').get(a.username) as
      | { id: number; apps: string; is_admin: number }
      | undefined;
    if (existing) {
      const apps = [...new Set([...parseApps(existing.apps), a.app])];
      dbx.prepare('UPDATE users SET apps = ?, is_admin = ? WHERE id = ?').run(JSON.stringify(apps), existing.is_admin || (a.is_admin ? 1 : 0), existing.id);
      merged++;
    } else {
      dbx.prepare('INSERT INTO users (username, display_name, password_hash, is_admin, apps, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(a.username, a.display_name || null, a.password_hash, a.is_admin ? 1 : 0, JSON.stringify([a.app]), Date.now());
      created++;
    }
  }
  console.log(`${created} compte(s) créé(s), ${merged} fusionné(s).`);
}

switch (command) {
  case 'list': {
    const rows = db.prepare('SELECT username, is_admin, disabled, apps FROM users ORDER BY lower(username)').all() as
      { username: string; is_admin: number; disabled: number; apps: string }[];
    for (const r of rows) {
      console.log(`${r.username.padEnd(20)} ${r.is_admin ? 'admin ' : '      '}${r.disabled ? 'désactivé ' : ''}${parseApps(r.apps).join(', ')}`);
    }
    break;
  }
  case 'create': {
    const [username, ...rest] = args;
    if (!username || !usernameRule.test(username)) die('Identifiant : 2 à 32 lettres, chiffres, . _ -');
    if (db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)').get(username)) die('Cet identifiant existe déjà');
    const admin = rest.includes('--admin');
    const i = rest.indexOf('--apps');
    const apps = i >= 0 ? appsArg(rest.slice(i + 1, i + 2)) : [];
    const password = generatePassword();
    db.prepare('INSERT INTO users (username, password_hash, is_admin, must_change_password, apps, created_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(username, await hashPassword(password), admin ? 1 : 0, JSON.stringify(apps), Date.now());
    console.log(`Compte ${username} créé${admin ? ' (admin)' : ''}. Mot de passe : ${password}`);
    console.log('À changer à la première connexion, sur https://auth.estv.fr.');
    break;
  }
  case 'reset': {
    const user = find(args[0]);
    const password = generatePassword();
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(await hashPassword(password), user.id);
    destroyUserSessions(db, user.id);
    console.log(`Nouveau mot de passe de ${user.username} : ${password}`);
    break;
  }
  case 'grant':
  case 'revoke': {
    const user = find(args[0]);
    const change = appsArg(args.slice(1));
    const current = parseApps(user.apps);
    const apps = command === 'grant' ? [...new Set([...current, ...change])] : current.filter((a) => !change.includes(a));
    db.prepare('UPDATE users SET apps = ? WHERE id = ?').run(JSON.stringify(apps), user.id);
    console.log(`${user.username} : ${apps.join(', ') || 'aucune app'}`);
    break;
  }
  case 'import':
    if (!args[0]) die('Fichier manquant');
    importAccounts(db, args[0]);
    break;
  default:
    console.log('users list | create <username> [--admin] [--apps a,b] | reset <username> | grant|revoke <username> <app>… | import <file.json>');
    process.exit(command ? 1 : 0);
}
db.close();
