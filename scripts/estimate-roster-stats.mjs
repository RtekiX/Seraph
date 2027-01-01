import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recalculateRosterStats, CALIBRATION_NOTE } from './roster-estimator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROSTER_PATH = path.resolve(__dirname, '../data/roster.json');
const raw = JSON.parse(fs.readFileSync(ROSTER_PATH, 'utf8'));
const styles = raw.styles;

// Preserve known Tezuka real panel only if currently empty (never overwrite user edits)
for (const s of styles) {
  if (s.id === 'style_154') {
    const hasStats = s.stats && (s.stats.str != null || s.stats.dex != null || s.stats.int != null || s.stats.lck != null);
    if (!hasStats) {
      s.stats = { str: 655, dex: 531, int: null, lck: null };
      if (!s.notes) {
        s.notes = '实测无活动加成面板：力655 / 灵巧531（CLv150+无SS1满破+10%导致低突基础偏低；Border 700下 1伤死线610.5，等权S=593打1伤）';
      }
    }
  }
}

recalculateRosterStats(styles);

raw.updatedAt = new Date().toISOString();
raw.calibrationNote = CALIBRATION_NOTE;
fs.writeFileSync(ROSTER_PATH, JSON.stringify(raw, null, 2), 'utf8');
console.log('Updated roster.json with estimatedStats for', styles.length, 'styles.');
