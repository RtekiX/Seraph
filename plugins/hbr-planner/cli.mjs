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

function assertAllowedFlags(cmd, flags, allowed) {
  const allowSet = new Set(allowed);
  const unknown = Object.keys(flags).filter((k) => !allowSet.has(k));
  if (unknown.length > 0) {
    throw new Error(`命令 ${cmd} 收到未知参数: ${unknown.map((k) => `--${k}`).join(', ')}（允许: ${allowed.map((k) => `--${k}`).join(', ')}）`);
  }
}

async function main() {
  const [cmd = 'status', ...rest] = process.argv.slice(2);
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log('Usage: node plugins/hbr-planner/cli.mjs <command> [flags]');
    console.log('Commands: status, setup, update, fetch, map-roster, export-account, sync-battles, score, warmup, scout, audit, check-plan, compare, lookup, panel, mechanics, loadout-check, teams, workbench, solve-ex, verify-ex');
    console.log('  update: [--timeout <ms>]  (git pull --ff-only on external hbr-planner, auto-refreshes warmup if updated)');
    console.log('  score: --event <N> --mode <normal|ex> --at <ISO> --turn <T> --rule <R> [--difficulty <D>] [--no-break] [--target <S> | --damage <D>]');
    console.log('  warmup: [--force] [--account <path>]');
    console.log('  scout: --event <N> --mode <normal|ex> --at <ISO> --rule <R> [--targets <s1,s2>] [--turn-min <T>] [--turn-max <T>] [--refresh-warmup]');
    console.log('  audit: <plan.json> [--account <path>] [--no-all-nodes] [--last-actor <key>]');
    console.log('  mechanics: <skill_power|buff|incoming|hit_points|decay|effective_cost|resource_limits|batch> [--file <json> | --json <str> | flags]');
    process.exit(0);
  }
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
      assertAllowedFlags('score', flags, ['event', 'mode', 'at', 'turn', 'rule', 'difficulty', 'no-break', 'noBreak', 'target', 'damage']);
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
    case 'panel': {
      let equipment;
      if (flags.equipment) {
        equipment = readJson(String(flags.equipment));
      }
      res = await pm.handleRoute('hbr-planner', 'POST', '/panel', {
        body: {
          styleId: positionals[0] || flags.style,
          allNodes: Boolean(flags['all-nodes'] || flags.allNodes),
          supportStyle: flags.support || undefined,
          equipment,
          accountPath: flags.account || undefined,
          full: Boolean(flags.full || flags.support || equipment),
        },
      });
      break;
    }
    case 'mechanics': {
      const op = positionals[0] || flags.op;
      let params = {};
      if (flags.file) {
        params = readJson(String(flags.file));
      } else if (flags.json) {
        params = JSON.parse(String(flags.json));
      } else if (op === 'decay') {
        params = { total: Number(flags.total) };
      } else if (op === 'incoming') {
        params = {
          con: Number(flags.con),
          spr: Number(flags.spr),
          morale: Number(flags.morale ?? 0),
          single: Boolean(flags.single),
          enemy_power: Number(flags['enemy-power'] ?? flags.enemyPower),
          border: Number(flags.border),
          rate: Number(flags.rate),
          attack_buff: Number(flags['attack-buff'] ?? flags.attackBuff ?? 0),
          mitigation: flags.mitigation
            ? String(flags.mitigation).split(',').map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n))
            : [],
          roll: Number(flags.roll ?? 1.1),
          hit_count: Number(flags['hit-count'] ?? flags.hitCount ?? 1),
        };
      } else if (op === 'hit_points') {
        params = {
          base: Number(flags.base),
          landed: Number(flags.landed),
          native: flags.native !== undefined ? Number(flags.native) : undefined,
          support: Number(flags.support ?? 0),
          drive: flags.drive ? String(flags.drive).split(',').map((s) => Number(s.trim())) : undefined,
        };
      } else if (op === 'effective_cost') {
        params = {
          base_sp: Number(flags['base-sp'] ?? flags.baseSp),
          highboost: Boolean(flags.highboost),
          reduction: Number(flags.reduction ?? 0),
          resolved_sp: flags['resolved-sp'] !== undefined ? Number(flags['resolved-sp']) : undefined,
        };
      }
      res = await pm.handleRoute('hbr-planner', 'POST', '/mechanics', {
        body: op === 'batch' ? { op, items: Array.isArray(params) ? params : (params.items || []) } : { op, params },
      });
      break;
    }
    case 'loadout-check':
      res = await pm.handleRoute('hbr-planner', 'POST', '/loadout-check', {
        body: {
          styleId: flags.style || (positionals[0] && !String(positionals[0]).endsWith('.json') ? positionals[0] : undefined),
          planPath: flags.plan || (positionals[0] && String(positionals[0]).endsWith('.json') ? positionals[0] : undefined),
          accountPath: flags.account || undefined,
        },
      });
      break;
    case 'teams':
      res = await pm.handleRoute('hbr-planner', 'POST', '/teams', {
        body: {
          specPath: positionals[0] || flags.spec,
          accountPath: flags.account || undefined,
        },
      });
      break;
    case 'workbench':
      res = await pm.handleRoute('hbr-planner', 'POST', '/workbench', {
        body: {
          out: flags.out || 'local/seraph-workbench.html',
          accountPath: flags.account || undefined,
          overwrite: Boolean(flags.overwrite),
        },
      });
      break;
    case 'update':
      res = await pm.handleRoute('hbr-planner', 'POST', '/update', {
        body: {
          timeoutMs: flags.timeout ? Number(flags.timeout) : undefined,
        },
      });
      break;
    case 'warmup':
      res = await pm.handleRoute('hbr-planner', 'POST', '/warmup', {
        body: {
          force: Boolean(flags.force),
          accountPath: flags.account || undefined,
        },
      });
      break;
    case 'scout':
      res = await pm.handleRoute('hbr-planner', 'POST', '/scout', {
        body: {
          event: flags.event ? Number(flags.event) : undefined,
          mode: flags.mode || 'ex',
          at: flags.at,
          rule: flags.rule || undefined,
          difficulty: flags.difficulty ? Number(flags.difficulty) : undefined,
          target: flags.target ? Number(flags.target) : undefined,
          targets: flags.targets ? String(flags.targets).split(',').map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n)) : undefined,
          turnMin: flags['turn-min'] ? Number(flags['turn-min']) : undefined,
          turnMax: flags['turn-max'] ? Number(flags['turn-max']) : undefined,
          refreshWarmup: Boolean(flags['refresh-warmup'] || flags.refreshWarmup),
          accountPath: flags.account || undefined,
        },
      });
      break;
    case 'audit':
      res = await pm.handleRoute('hbr-planner', 'POST', '/audit', {
        body: {
          planPath: positionals[0] || flags.plan,
          accountPath: flags.account || undefined,
          allNodes: flags['no-all-nodes'] ? false : true,
          lastActor: flags['last-actor'] || undefined,
        },
      });
      break;
    case 'solve-ex':
      res = await pm.handleRoute('hbr-planner', 'POST', '/solve-ex', {
        body: {
          event: flags.event ? Number(flags.event) : undefined,
          at: flags.at,
          rule: flags.rule || undefined,
          target: flags.target ? Number(flags.target) : undefined,
          width: flags.width ? Number(flags.width) : undefined,
          optimize: Boolean(flags.optimize),
          outName: flags.out || undefined,
          accountPath: flags.account || undefined,
          model: flags.model,
          modelVersion: flags['model-version'],
        },
      });
      break;
    case 'verify-ex':
      res = await pm.handleRoute('hbr-planner', 'POST', '/verify-ex', {
        body: {
          proposalPath: positionals[0] || flags.proposal,
          event: flags.event ? Number(flags.event) : undefined,
          at: flags.at,
          rule: flags.rule || undefined,
          target: flags.target ? Number(flags.target) : undefined,
          outName: flags.out || undefined,
          accountPath: flags.account || undefined,
          model: flags.model,
          modelVersion: flags['model-version'],
        },
      });
      break;
    default:
      console.error(`Unknown command: ${cmd}`);
      console.error('Usage: node plugins/hbr-planner/cli.mjs <status|setup|update|fetch|map-roster|export-account|sync-battles|score|warmup|scout|audit|check-plan|compare|lookup|panel|mechanics|loadout-check|teams|workbench|solve-ex|verify-ex> [flags]');
      process.exit(1);
  }

  console.log(JSON.stringify(res.payload, null, 2));
  process.exit(res.status >= 200 && res.status < 300 ? 0 : 1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
