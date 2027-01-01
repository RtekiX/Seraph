#!/usr/bin/env node
/**
 * Standalone CLI for Seraph's hbr-planner adapter plugin.
 * Lets users and AI agents run plugin actions directly without starting server.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PluginManager } from '../../lib/plugin-manager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DATA_DIR = process.env.SERAPH_DATA_DIR || path.join(ROOT_DIR, 'data');

const FILES = {
  roster: path.join(DATA_DIR, 'roster.json'),
  account: path.join(DATA_DIR, 'account.json'),
  squads: path.join(DATA_DIR, 'squads.json'),
  battles: path.join(DATA_DIR, 'battles.json'),
  rotations: path.join(DATA_DIR, 'rotations.json'),
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJsonAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(a);
    }
  }
  return { flags, positionals };
}

async function main() {
  const [cmd = 'status', ...rest] = process.argv.slice(2);
  const { flags, positionals } = parseFlags(rest);

  const pm = new PluginManager({
    rootDir: ROOT_DIR,
    host: { DATA_DIR, FILES, readJson, writeJsonAtomic },
  });
  await pm.discover();

  let res;
  switch (cmd) {
    case 'status':
      res = await pm.handleRoute('hbr-planner', 'GET', '/status', { query: {} });
      break;
    case 'setup':
      res = await pm.handleRoute('hbr-planner', 'POST', '/setup', {
        body: {
          acceptLicense: Boolean(flags['accept-license'] || flags.acceptLicense),
          repoPath: flags.repo || flags['repo-path'],
          pythonPath: flags.python,
          fetchEvent: flags.event ? Number(flags.event) : undefined,
          missions: flags['no-missions'] ? false : true,
          difficulty: flags.difficulty ? Number(flags.difficulty) : 40,
        },
      });
      break;
    case 'fetch':
      res = await pm.handleRoute('hbr-planner', 'POST', '/fetch', {
        body: {
          event: flags.event ? Number(flags.event) : undefined,
          difficulty: flags.difficulty ? Number(flags.difficulty) : 40,
          missions: Boolean(flags.missions),
          outName: flags.out,
          overwrite: Boolean(flags.overwrite),
        },
      });
      break;
    case 'map-roster':
      res = await pm.handleRoute('hbr-planner', 'POST', '/map-roster', {
        body: {
          dryRun: Boolean(flags['dry-run'] || flags.dryRun),
          force: Boolean(flags.force),
          enrichZhTw: flags['no-zhtw'] ? false : true,
        },
      });
      break;
    case 'export-account':
      res = await pm.handleRoute('hbr-planner', 'POST', '/export-account', {
        body: { outFile: flags.out },
      });
      break;
    case 'sync-battles':
      res = await pm.handleRoute('hbr-planner', 'POST', '/sync-battles', {
        body: {
          event: flags.event ? Number(flags.event) : undefined,
          at: flags.at,
          dryRun: Boolean(flags['dry-run'] || flags.dryRun),
        },
      });
      break;
    case 'score':
      res = await pm.handleRoute('hbr-planner', 'POST', '/score', {
        body: {
          event: flags.event ? Number(flags.event) : undefined,
          mode: flags.mode || 'normal',
          at: flags.at,
          turn: flags.turn ? Number(flags.turn) : 1,
          rule: flags.rule || 'none',
          difficulty: flags.difficulty ? Number(flags.difficulty) : undefined,
          noBreak: Boolean(flags['no-break'] || flags.noBreak),
          target: flags.target ? Number(flags.target) : undefined,
          damage: flags.damage ? Number(flags.damage) : undefined,
        },
      });
      break;
    case 'check-plan':
      res = await pm.handleRoute('hbr-planner', 'POST', '/check-plan', {
        body: {
          planPath: positionals[0] || flags.plan,
          accountPath: flags.account,
          outName: flags.out,
          model: flags.model,
          modelVersion: flags['model-version'],
        },
      });
      break;
    case 'compare':
      res = await pm.handleRoute('hbr-planner', 'POST', '/compare', {
        body: {
          ledgerPath: positionals[0] || flags.ledger,
          observationsPath: positionals[1] || flags.observations,
        },
      });
      break;
    case 'lookup':
      res = await pm.handleRoute('hbr-planner', 'GET', '/lookup', {
        query: {
          kind: flags.kind || positionals[0] || 'search',
          q: flags.q || positionals[1],
          type: flags.type || positionals[1],
          id: flags.id || positionals[2],
          event: flags.event,
          mode: flags.mode,
          at: flags.at,
          difficulty: flags.difficulty,
          team: flags.team,
          level: flags.level,
          ownedOnly: flags['owned-only'] ? '1' : '0',
        },
      });
      break;
    default:
      console.error(`Unknown command: ${cmd}`);
      console.error('Usage: node plugins/hbr-planner/cli.mjs <status|setup|fetch|map-roster|export-account|sync-battles|score|check-plan|compare|lookup> [flags]');
      process.exit(1);
  }

  console.log(JSON.stringify(res.payload, null, 2));
  process.exit(res.status >= 200 && res.status < 300 ? 0 : 1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
