const state = {
  roster: { styles: [] },
  account: { squadSyncLevels: {} },
  squads: { squads: [] },
  battles: { modes: {} },
  rotations: { rotations: [] },
  plugins: [],
  agy: { connected: false },
  paths: {},
  activeTab: 'roster',
  filterSquad: '',
  selectedSquadId: null,
  draftSquad: null,
  squadEditMode: false,
  pickerSlotIndex: 0,
  editingStyleId: null,
  selectedModeKey: 'score_attack',
  selectedDiffId: null,
  selectedRotationId: null,
  rotFilterMode: '',
  selectedPhaseIndex: -1,
  rotDensity: 'compact',
  rotSidebarCollapsed: false,
  expandedRows: {},
  checkedRows: {},
  lastDispatchedConvId: null,
  pollTimer: null,
  eventSource: null,
};

try {
  state.checkedRows = JSON.parse(localStorage.getItem('hbr_rot_checks_v1') || '{}') || {};
} catch {
  state.checkedRows = {};
}
try {
  const savedDensity = localStorage.getItem('seraph_rot_density_v1');
  if (savedDensity === 'compact' || savedDensity === 'full') state.rotDensity = savedDensity;
  state.rotSidebarCollapsed = localStorage.getItem('seraph_rot_sidebar_v1') === '1';
} catch { /* ignore */ }

const SQUADS = ['全部', '31A', '31B', '31C', '30G', '31D', '31E', '31F', '31X', '司令部&联动'];
const MODE_ORDER = ['score_attack', 'astrarium', 'anachronies_ex', 'encounter'];
const ROLE_SHORT = {
  Attacker: 'ATK', Breaker: 'BRK', Blaster: 'BLA',
  Buffer: 'BUF', Debuffer: 'DBF', Defender: 'DEF',
  Healer: 'HLR', Admiral: 'ADM', Rider: 'RDR',
};

const ELEM_META = {
  火: { cls: 'el-fire', svg: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.5 2.2c.4 3.2-1.4 5.3-2.6 7-.6-.9-1-2.1-1-3.3C6.1 8 5 10.9 5 13.7 5 17.8 8.1 21 12 21s7-3.2 7-7.2c0-4.7-3.2-8.8-6.5-11.6z"/></svg>` },
  冰: { cls: 'el-ice', svg: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="2.5" x2="12" y2="21.5"/><line x1="3.8" y1="7.2" x2="20.2" y2="16.8"/><line x1="20.2" y1="7.2" x2="3.8" y2="16.8"/></svg>` },
  雷: { cls: 'el-thunder', svg: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="13.2 2 4 13.5 11.4 13.5 10.8 22 20 10.5 12.6 10.5 13.2 2"/></svg>` },
  光: { cls: 'el-light', svg: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.2 6.8L21 11.5l-6.8 2.2L12 20.5l-2.2-6.8L3 11.5l6.8-2.2L12 2.5z"/></svg>` },
  闇: { cls: 'el-dark', svg: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.8 8.8 0 1 0 11 11z"/></svg>` },
  无: { cls: 'el-none', svg: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><polygon points="12 3 21 12 12 21 3 12 12 3"/></svg>` },
};

function getElemCls(elem) {
  return ELEM_META[elem]?.cls || 'el-none';
}

function renderElemBadge(elem, withLabel = false) {
  const m = ELEM_META[elem] || ELEM_META['无'];
  const label = withLabel ? `<span>${escapeHtml(elem)}</span>` : '';
  return `<span class="elem-gem ${m.cls}${withLabel ? ' with-label' : ''}" title="${escapeHtml(elem)}">${m.svg}${label}</span>`;
}

function renderLbPips(lb) {
  const n = Math.max(0, Math.min(4, Number(lb || 0)));
  const pips = [0, 1, 2, 3].map((i) => `<span class="lb-pip${i < n ? ' filled' : ''}"></span>`).join('');
  return `<span class="lb-pips" title="LB${n}">${pips}</span>`;
}

function parsePhaseTitle(rawTitle) {
  const raw = String(rawTitle || '').trim();
  const m = raw.match(/^(.*?)[（(]([^）)]+)[）)]\s*$/);
  if (!m) return { main: raw, chips: [] };
  const chips = m[2].split(/\s*\/\s*|\s*｜\s*/).map((s) => s.trim()).filter(Boolean);
  return { main: m[1].trim(), chips };
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function toast(msg, duration = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), duration);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadState(silent = false, changedFiles = []) {
  const data = await api('/api/state');
  const onlyRotationsChanged = changedFiles.length > 0 && changedFiles.every((f) => f === 'rotations.json');
  const squadEditorFocused = document.activeElement?.closest('#squad-editor');

  state.roster = data.roster;
  state.account = data.account;
  state.squads = data.squads;
  state.battles = data.battles;
  state.rotations = data.rotations || { rotations: [] };
  state.plugins = Array.isArray(data.plugins) ? data.plugins : [];
  state.agy = data.agy;
  state.paths = data.paths;

  if (!state.selectedSquadId && state.squads.squads.length) {
    state.selectedSquadId = state.squads.squads[0].id;
  } else if (state.selectedSquadId && !state.squads.squads.some((q) => q.id === state.selectedSquadId)) {
    state.selectedSquadId = state.squads.squads[0]?.id || null;
  }
  if (!(onlyRotationsChanged && squadEditorFocused)) {
    syncDraftFromSelected();
  }

  const rots = state.rotations.rotations || [];
  if (changedFiles.includes('rotations.json') && rots.length && (!state.selectedRotationId || !rots.some((r) => r.id === state.selectedRotationId))) {
    state.selectedRotationId = rots[0].id;
    state.selectedPhaseIndex = -1;
  } else if (!state.selectedRotationId && rots.length) {
    state.selectedRotationId = rots[0].id;
    state.selectedPhaseIndex = -1;
  } else if (state.selectedRotationId && !rots.some((r) => r.id === state.selectedRotationId)) {
    state.selectedRotationId = rots[0]?.id || null;
    state.selectedPhaseIndex = -1;
  }

  renderHeader();
  renderAccountModalFields();
  renderRoster();
  if (!(onlyRotationsChanged && squadEditorFocused)) {
    renderSquads();
  }
  renderBattles();
  renderRotations();

  if (!silent) toast('已同步本地文件');
}

function applyTheme(mode) {
  const resolved = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  const btn = $('#btn-theme-toggle');
  if (btn) {
    btn.title = resolved === 'dark' ? '切换至晴空亮色主题' : '切换至星夜暗色主题';
  }
  try {
    localStorage.setItem('seraph_theme_v1', resolved);
  } catch { /* ignore storage errors */ }
}

function initTheme() {
  let saved = 'light';
  try {
    const raw = localStorage.getItem('seraph_theme_v1');
    if (raw === 'dark' || raw === 'light') saved = raw;
  } catch { /* ignore */ }
  applyTheme(saved);
}

function connectLiveEvents() {
  if (typeof EventSource === 'undefined') return;
  try {
    if (state.eventSource) state.eventSource.close();
    const es = new EventSource('/api/events');
    state.eventSource = es;
    es.addEventListener('data-changed', async (ev) => {
      let files = [];
      try {
        const parsed = JSON.parse(ev.data || '{}');
        if (Array.isArray(parsed.files)) files = parsed.files;
      } catch { /* ignore */ }
      try {
        await loadState(true, files);
        if (files.includes('rotations.json')) {
          toast('排轴已自动同步到网页', 3000);
        } else {
          toast('本地数据已自动同步', 2200);
        }
      } catch { /* ignore */ }
    });
  } catch { /* EventSource fallback handled by manual refresh */ }
}

function renderHeader() {
  $('#tab-roster-count').textContent = state.roster.styles.length;
  $('#tab-squad-count').textContent = state.squads.squads.length;
  $('#tab-rotation-count').textContent = (state.rotations.rotations || []).length;

  const sp = state.account.startingSpBonus ?? 3;
  const s31c = state.account.squadSyncLevels?.['31C'] ?? 0;
  $('#account-pill-text').textContent = `+${sp} SP${s31c ? ` · 31C ${s31c}%` : ''}`;

  const readyPlugins = (state.plugins || []).filter((p) => p.health?.status === 'ready').length;
  const pDot = $('#plugins-dot');
  const pText = $('#plugins-pill-text');
  if (pDot && pText) {
    pDot.className = `plugin-pill-dot ${readyPlugins > 0 ? 'ready' : ''}`;
    pText.textContent = readyPlugins > 0 ? `插件 ${readyPlugins}` : '插件';
  }
  renderPluginBattleBar();

  const dot = $('#agy-status');
  if (state.agy.connected) {
    dot.className = 'status-dot online';
    dot.title = 'Antigravity 已直连（支持一键发起对话）';
  } else {
    dot.className = 'status-dot standalone';
    dot.title = '独立模式（支持一键复制排轴指令）';
  }
}

function renderAccountModalFields() {
  $('#acc-power').value = state.account.totalCombatPower || 0;
  $('#acc-sp').value = state.account.startingSpBonus ?? 3;
  $('#acc-sync-31c').value = state.account.squadSyncLevels?.['31C'] ?? 200;
  $('#acc-sync-31a').value = state.account.squadSyncLevels?.['31A'] ?? 0;
  $('#acc-sync-30g').value = state.account.squadSyncLevels?.['30G'] ?? 0;
}

function initFilterChips() {
  $('#squad-chips').innerHTML = SQUADS.map((s) => {
    const val = s === '全部' ? '' : s;
    return `<button class="chip ${val === state.filterSquad ? 'active' : ''}" data-squad="${escapeHtml(val)}">${escapeHtml(s)}</button>`;
  }).join('');

  $('#squad-chips').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.chip');
    if (!btn) return;
    state.filterSquad = btn.dataset.squad;
    $$('#squad-chips .chip').forEach((c) => c.classList.toggle('active', c === btn));
    renderRoster();
  });
}

function getFilteredStyles() {
  const q = $('#filter-search').value.trim().toLowerCase();
  const elem = $('#filter-elem').value;
  const role = $('#filter-role').value;
  const rarity = $('#filter-rarity').value;
  const lbF = $('#filter-lb').value;

  return state.roster.styles.filter((s) => {
    if (state.filterSquad && s.squad !== state.filterSquad) return false;
    if (elem && !s.elements.includes(elem)) return false;
    if (role && s.role !== role) return false;
    if (rarity && s.rarity !== rarity) return false;
    if (lbF === '4' && s.lb !== 4) return false;
    if (lbF === '3+' && s.lb < 3) return false;
    if (lbF === '1+' && s.lb < 1) return false;
    if (lbF === '0' && s.lb !== 0) return false;
    if (q) {
      const skillNames = Array.isArray(s.skills) ? s.skills.map((k) => `${k.name || ''} ${k.jpName || ''}`).join(' ') : '';
      const hay = `${s.character} ${s.styleName} ${s.alias || ''} ${s.gameLabel || ''} ${s.squad} ${s.role} ${s.elements.join('+')} ${skillNames} ${s.notes || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderPortraitHtml(s, cls, fallbackText) {
  if (s.portrait) {
    return `<img class="${cls}" src="${escapeHtml(s.portrait)}" alt="${escapeHtml(s.character)}" loading="lazy" />`;
  }
  return `<div class="${cls === 'sc-img' ? 'sc-banner-fallback' : cls + ' slot-thumb-empty'}">${escapeHtml(fallbackText || s.character?.slice(0, 1) || '?')}</div>`;
}

function renderRoster() {
  const list = getFilteredStyles();
  const total = state.roster.styles.length;
  $('#roster-summary').textContent = `${list.length} / ${total}`;

  const grid = $('#roster-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">没有匹配的风格</div>`;
    return;
  }

  grid.innerHTML = list.map((s) => {
    const rarityCls = s.rarity === '紫SS' ? 'rarity-purple' : 'rarity-gold';
    const badgeCls = s.rarity === '紫SS' ? 'purple' : 'gold';
    const roleShort = ROLE_SHORT[s.role] || s.role;

    const hasStats = s.stats && (s.stats.str || s.stats.dex || s.stats.int || s.stats.lck);
    const statParts = hasStats
      ? [
          s.stats.str ? `力${s.stats.str}` : '',
          s.stats.dex ? `灵${s.stats.dex}` : '',
          s.stats.int ? `知${s.stats.int}` : '',
          s.stats.lck ? `运${s.stats.lck}` : '',
        ].filter(Boolean).join('/')
      : '';
    const masterPart = s.masterUnlocked === true
      ? `<span class="m-yes">Master✓</span>`
      : s.masterUnlocked === false
        ? `<span class="m-no">无Master</span>`
        : '';
    const microHtml = (statParts || masterPart)
      ? `<div class="sc-micro">${statParts ? `<span>${escapeHtml(statParts)}</span>` : ''}${masterPart}</div>`
      : '';

    const lbBtns = [0, 1, 2, 3, 4].map((n) =>
      `<button class="lb-btn ${s.lb === n ? 'active' : ''}" data-action="set-lb" data-id="${escapeHtml(s.id)}" data-lb="${n}">${n}</button>`
    ).join('');

    const capTxt = s.estimatedStats?.levelCap ? ` · Lv.${s.estimatedStats.levelCap}` : '';
    const elemBadges = (s.elements || []).map((e) => renderElemBadge(e, false)).join('');
    return `
      <div class="style-card ${rarityCls}" data-action="edit-style" data-id="${escapeHtml(s.id)}">
        <div class="sc-banner">
          ${renderPortraitHtml(s, 'sc-img', s.character.slice(0, 1))}
          <div class="sc-overlay-tl">
            <span class="mini-badge ${badgeCls}">${escapeHtml(s.rarity)}</span>
            <span class="mini-badge">${escapeHtml(roleShort)}</span>
          </div>
          ${elemBadges ? `<div class="sc-overlay-br">${elemBadges}</div>` : ''}
        </div>
        <div class="sc-body">
          <div class="sc-line1">
            <span class="sc-char">${escapeHtml(s.character)}</span>
            <span class="sc-sub">${escapeHtml(s.squad === '司令部&联动' ? '联动' : s.squad)} · ${escapeHtml(s.weapon)}${escapeHtml(capTxt)}</span>
          </div>
          <div class="sc-style" title="${escapeHtml(s.styleName)}">${escapeHtml(s.styleName)}</div>
          ${microHtml}
          <div class="sc-footer">
            <span class="lb-label">突破</span>
            <div class="lb-seg">${lbBtns}</div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ==================== SQUADS ====================
function syncDraftFromSelected() {
  const found = state.squads.squads.find((q) => q.id === state.selectedSquadId);
  if (!found) {
    state.draftSquad = null;
    return;
  }
  state.draftSquad = JSON.parse(JSON.stringify(found));
  while (state.draftSquad.members.length < 6) {
    state.draftSquad.members.push({
      slot: state.draftSquad.members.length + 1,
      styleId: '',
      inheritedSkills: '',
      roleNote: '',
    });
  }
}

function renderSquads() {
  const byId = new Map(state.roster.styles.map((s) => [s.id, s]));
  const listEl = $('#squad-list');
  if (!state.squads.squads.length) {
    listEl.innerHTML = `<div class="empty-state">暂无编队</div>`;
  } else {
    listEl.innerHTML = state.squads.squads.map((q) => {
      const active = q.id === state.selectedSquadId ? 'active' : '';
      const avatars = (q.members || [])
        .map((m) => byId.get(m.styleId))
        .filter((st) => st && st.portrait)
        .slice(0, 6)
        .map((st) => `<img class="squad-mini-av" src="${escapeHtml(st.portrait)}" alt="${escapeHtml(st.character)}" title="${escapeHtml(st.character)}" loading="lazy" />`)
        .join('');
      return `
        <div class="squad-item ${active}" data-squad-id="${escapeHtml(q.id)}">
          <div class="squad-item-title">${escapeHtml(q.name)}</div>
          ${avatars ? `<div class="squad-mini-avatars">${avatars}</div>` : ''}
          <div class="squad-item-sub">
            <span>${escapeHtml(q.tag || '通用')}</span>
            <span>${q.updatedBy === 'agent' ? 'AI' : '我'}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  const dispSel = $('#disp-squad');
  const prevVal = dispSel.value;
  dispSel.innerHTML = `<option value="">自动最优配队</option>` +
    state.squads.squads.map((q) => `<option value="${escapeHtml(q.id)}">${escapeHtml(q.name)}</option>`).join('');
  if (prevVal && state.squads.squads.some((q) => q.id === prevVal)) dispSel.value = prevVal;

  if (!state.draftSquad) {
    $('#squad-empty').classList.remove('hidden');
    $('#squad-view').classList.add('hidden');
    $('#squad-editor').classList.add('hidden');
    return;
  }

  $('#squad-empty').classList.add('hidden');

  const sq = state.draftSquad;
  const chosen = sq.members.map((m) => byId.get(m.styleId)).filter(Boolean);
  const admirals = chosen.filter((s) => s.role === 'Admiral');
  const chars = chosen.map((s) => s.character);
  const dupChars = chars.filter((c, i) => chars.indexOf(c) !== i);

  const okIco = `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
  const warnIco = `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;
  const editIco = `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`;
  const arrowIco = `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>`;
  const inheritIco = `<svg class="ui-ico" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"></path></svg>`;

  const validationHtml = [
    `<span class="val-item ${chosen.length === 6 ? 'ok' : ''}">${chosen.length === 6 ? okIco : ''}${chosen.length}/6 人</span>`,
    admirals.length > 1 ? `<span class="val-item warn">${warnIco}提督超限 (${admirals.length})</span>` : '',
    dupChars.length ? `<span class="val-item warn">${warnIco}重复：${escapeHtml([...new Set(dupChars)].join('、'))}</span>` : '',
  ].filter(Boolean).join('');

  if (!state.squadEditMode) {
    $('#squad-view').classList.remove('hidden');
    $('#squad-editor').classList.add('hidden');

    const renderViewCard = (m, idx) => {
      const s = byId.get(m.styleId);
      if (!s) return `<div class="sq-view-card is-empty">槽位 ${idx + 1} · 未选择</div>`;
      const elemBadges = (s.elements || []).map((e) => renderElemBadge(e, false)).join('');
      const roleShort = ROLE_SHORT[s.role] || s.role;
      const capTxt = s.estimatedStats?.levelCap ? `Lv.${s.estimatedStats.levelCap}` : '';
      const skillTokens = String(m.inheritedSkills || '')
        .split(/\s*[\/、；;]\s*/)
        .map((t) => t.trim())
        .filter(Boolean);
      const skillsHtml = skillTokens.length
        ? `<div class="sq-skill-chips">${skillTokens.map((t) => `<span class="sq-skill-chip">${inheritIco}<span>${escapeHtml(t)}</span></span>`).join('')}</div>`
        : '';
      const noteHtml = m.roleNote
        ? `<div class="sq-role-note">${escapeHtml(m.roleNote)}</div>`
        : '';

      return `
        <div class="sq-view-card">
          <div class="sq-vc-top">
            ${s.portrait ? `<img class="sq-vc-thumb" src="${escapeHtml(s.portrait)}" alt="${escapeHtml(s.character)}" loading="lazy" />` : `<div class="slot-thumb-empty">${idx + 1}</div>`}
            <div class="sq-vc-info">
              <div class="sq-vc-name-row">
                <span class="sq-vc-char">${escapeHtml(s.character)}</span>
                ${elemBadges}
                <span class="sq-vc-role">${escapeHtml(roleShort)}</span>
              </div>
              <div class="sq-vc-sub">
                ${renderLbPips(s.lb)}
                <span class="mono">LB${s.lb}${capTxt ? ` · ${capTxt}` : ''}</span>
              </div>
            </div>
          </div>
          <div class="sq-vc-style">${escapeHtml(s.styleName)}</div>
          ${skillsHtml}
          ${noteHtml}
        </div>
      `;
    };

    const tacticsLabel = sq.tacticsType === 'squad_sync' ? '部队同步'
      : sq.tacticsType === 'elemental_transcendence' ? '属性超越' : '';
    const tacticsTxt = [tacticsLabel, sq.tacticsValue].filter(Boolean).join(' · ');

    $('#squad-view').innerHTML = `
      <div class="squad-view-header">
        <div style="min-width:0;flex:1">
          <h2 class="squad-view-title">${escapeHtml(sq.name || '未命名编队')}</h2>
          <div class="squad-view-meta">
            ${sq.tag ? `<span class="phase-kpi-chip">${escapeHtml(sq.tag)}</span>` : ''}
            ${tacticsTxt ? `<span class="phase-kpi-chip is-tactics">${escapeHtml(tacticsTxt)}</span>` : ''}
            ${validationHtml}
          </div>
        </div>
        <div class="squad-view-actions">
          <button class="btn btn-ghost btn-sm" data-action="enter-squad-edit">${editIco}<span>编辑</span></button>
          <button class="btn btn-accent btn-sm" data-action="dispatch-current-squad">${arrowIco}<span>去排轴</span></button>
        </div>
      </div>

      <div class="squad-section-label">前排 · 1–3 号位</div>
      <div class="squad-showcase-grid">
        ${sq.members.slice(0, 3).map((m, i) => renderViewCard(m, i)).join('')}
      </div>

      <div class="squad-section-label">后排 · 4–6 号位</div>
      <div class="squad-showcase-grid">
        ${sq.members.slice(3, 6).map((m, i) => renderViewCard(m, i + 3)).join('')}
      </div>

      ${sq.notes ? `
        <div class="sq-notes-box">
          <div class="sq-notes-label">编队备注与机制说明</div>
          <div class="sq-notes-text">${escapeHtml(sq.notes)}</div>
        </div>
      ` : ''}
    `;
    return;
  }

  $('#squad-view').classList.add('hidden');
  $('#squad-editor').classList.remove('hidden');

  $('#sq-name').value = sq.name || '';
  $('#sq-tag').value = sq.tag || '通用';
  $('#sq-tactics-type').value = sq.tacticsType || 'elemental_transcendence';
  $('#sq-tactics-value').value = sq.tacticsValue || '';
  $('#sq-notes').value = sq.notes || '';
  $('#sq-validation').innerHTML = validationHtml;

  const swapIco = `<svg class="ui-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 2 21 6 17 10"></polyline><path d="M3 6h18"></path><polyline points="7 22 3 18 7 14"></polyline><path d="M21 18H3"></path></svg>`;
  const plusIco = `<svg class="ui-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;

  $('#sq-slots').innerHTML = sq.members.map((m, idx) => {
    const s = byId.get(m.styleId);
    const thumb = s?.portrait
      ? `<img class="slot-thumb" src="${escapeHtml(s.portrait)}" alt="" />`
      : `<div class="slot-thumb-empty">${idx + 1}</div>`;
    const info = s
      ? `
        <div class="slot-char-row">
          <span class="slot-char">${escapeHtml(s.character)}</span>
          <span class="slot-lb">LB${s.lb}</span>
          <span class="slot-pos">${idx < 3 ? '前' : '后'}</span>
        </div>
        <div class="slot-style" title="${escapeHtml(s.styleName)}">${escapeHtml(s.styleName)}</div>
      `
      : `<div class="slot-style">槽位 ${idx + 1} · 未选择</div>`;

    return `
      <div class="slot-card">
        <div class="slot-top">
          ${thumb}
          <div class="slot-info">${info}</div>
          <button class="icon-action-btn" data-action="pick-slot" data-idx="${idx}" title="${s ? '更换风格' : '选择风格'}" aria-label="${s ? '更换风格' : '选择风格'}">${s ? swapIco : plusIco}</button>
        </div>
        <div class="slot-inputs">
          <div>
            <div class="slot-field-label">继承技 / 宝珠</div>
            <textarea class="slot-textarea" rows="2" data-slot-field="inheritedSkills" data-idx="${idx}" placeholder="选填，用 / 分隔">${escapeHtml(m.inheritedSkills || '')}</textarea>
          </div>
          <div>
            <div class="slot-field-label">职能说明</div>
            <textarea class="slot-textarea" rows="2" data-slot-field="roleNote" data-idx="${idx}" placeholder="角色定位与关键阈值">${escapeHtml(m.roleNote || '')}</textarea>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ==================== BATTLES & DISPATCH ====================
function formatTime(iso) {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const MODE_ICONS = {
  score_attack: `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"></path><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"></path></svg>`,
  astrarium: `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 14.9 8.6 22 9.3 16.6 14 18.2 21 12 17.3 5.8 21 7.4 14 2 9.3 9.1 8.6 12 2"></polygon></svg>`,
  anachronies_ex: `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 12 12 17 22 12"></polyline><polyline points="2 17 12 22 22 17"></polyline></svg>`,
  encounter: `<svg class="ui-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"></polyline><line x1="13" y1="19" x2="19" y2="13"></line><line x1="16" y1="16" x2="20" y2="20"></line></svg>`,
};

function renderBattles() {
  renderPluginBattleBar();
  const modes = state.battles.modes || {};
  $('#mode-cards').innerHTML = MODE_ORDER.map((key) => {
    const m = modes[key];
    if (!m) return '';
    const active = key === state.selectedModeKey ? 'active' : '';
    const hasCache = m.current ? 'ok' : '';
    return `<button class="mode-btn ${active}" data-mode="${key}">${MODE_ICONS[key] || ''}<span class="cache-dot ${hasCache}"></span><span>${escapeHtml(m.label)}</span></button>`;
  }).join('');

  const mode = modes[state.selectedModeKey];
  if (!mode) return;

  $('#bt-title').textContent = mode.label;
  $('#bt-sync-meta').textContent = `上次同步 ${formatTime(mode.lastSyncedAt)}`;
  $('#bt-json-text').value = JSON.stringify(mode.current, null, 2);
  const srcLink = $('#bt-source-link');
  if (srcLink) srcLink.href = mode.sourceUrl || 'https://hbr.quest/';

  const btContent = $('#bt-content');
  if (!mode.current) {
    btContent.innerHTML = `<div class="empty-state">尚未缓存【${escapeHtml(mode.label)}】数据。<br/>点击右上角同步图标，或直接在右侧发起排轴。</div>`;
  } else {
    const c = mode.current;
    const metaParts = [];
    if (c.period) metaParts.push(`<span>${escapeHtml(String(c.period).split('（')[0])}</span>`);
    if (c.drRate) metaParts.push(`<span>破坏率 ${escapeHtml(String(c.drRate).split('（')[0])}</span>`);
    (c.weaknesses || []).forEach((w) => {
      const elKey = Object.keys(ELEM_META).find((k) => String(w).startsWith(k));
      if (elKey) {
        metaParts.push(`<span class="inline-elem-weak">${renderElemBadge(elKey, false)}<span>${escapeHtml(w)}</span></span>`);
      } else {
        metaParts.push(`<span class="weak-dot-item">${escapeHtml(w)}</span>`);
      }
    });
    const fmtEnemyStat = (prefix, st) => {
      if (!st) return '';
      if (typeof st === 'string') return `${prefix} ${st}`;
      return `${prefix} DP ${st.dp?.toLocaleString?.() ?? st.dp} / HP ${st.hp?.toLocaleString?.() ?? st.hp} / B${st.border}${st.maxDr ? ` / DR上限${st.maxDr}` : ''}`;
    };
    const enemiesHtml = (c.enemies || []).map((en) => {
      const statStr = [
        fmtEnemyStat('普通', en.normalStats),
        fmtEnemyStat('EX', en.exStats),
      ].filter(Boolean);
      return `
        <div class="enemy-box">
          <strong>${escapeHtml(en.name)}</strong><br/>
          ${statStr.length ? `<div>${escapeHtml(statStr.join(' ｜ '))}</div>` : ''}
          ${en.pattern ? `<div style="white-space:pre-line;margin-top:4px">${escapeHtml(en.pattern)}</div>` : ''}
        </div>
      `;
    }).join('');

    const summaryHtml = c.summary
      ? (c.summary.length > 120
          ? `<details class="boss-summary-details"><summary>当期规则与机制说明</summary><div class="boss-desc">${escapeHtml(c.summary)}</div></details>`
          : `<div class="boss-desc">${escapeHtml(c.summary)}</div>`)
      : '';

    btContent.innerHTML = `
      <div class="boss-title">${escapeHtml(c.edition || '')} ${escapeHtml(c.name || '')}</div>
      ${metaParts.length ? `<div class="boss-meta-line">${metaParts.join('<span class="meta-sep">·</span>')}</div>` : ''}
      ${summaryHtml}
      ${enemiesHtml ? `<details class="enemy-details"><summary>查看敌人数值与行动轴</summary>${enemiesHtml}</details>` : ''}
    `;
  }

  const diffs = mode.current?.difficulties || [];
  if (diffs.length && !diffs.some((d) => d.id === state.selectedDiffId)) {
    state.selectedDiffId = diffs[0].id;
    if (!$('#disp-goal').value) $('#disp-goal').value = diffs[0].defaultGoal || '';
  } else if (!diffs.length) {
    state.selectedDiffId = null;
  }

  const diffEl = $('#diff-cards');
  const detailEl = $('#diff-detail');
  if (!diffs.length) {
    diffEl.innerHTML = '';
    detailEl.classList.add('hidden');
  } else {
    diffEl.innerHTML = diffs.map((d) => {
      let short;
      if (state.selectedModeKey === 'score_attack') {
        short = d.mode === 'EX'
          ? `EX · 规则 ${String(d.rule || '').split(' ')[0]}`
          : `${d.mode || ''} Lv.${d.level || ''}${d.rule && d.rule !== '无' ? ` · ${String(d.rule).split(' ')[0]}` : ''}`.trim();
      } else if (state.selectedModeKey === 'astrarium') {
        short = d.mode === 'Satellite' ? '卫星战 1～4' : d.level === 'X' ? 'Lv.X 基础' : String(d.level || d.label);
      } else if (state.selectedModeKey === 'anachronies_ex') {
        short = String(d.label || '').split('（')[0].replace(/^(当期|最新)\s*/, '');
      } else {
        short = `${d.mode || ''} ${d.level || ''}`.trim();
      }
      return `<button class="diff-pill ${d.id === state.selectedDiffId ? 'active' : ''}" data-diff-id="${escapeHtml(d.id)}" title="${escapeHtml(d.label)}">${escapeHtml(short)}</button>`;
    }).join('');

    const kpiEl = $('#disp-kpi-strip');
    const sel = diffs.find((d) => d.id === state.selectedDiffId);
    if (sel) {
      if (kpiEl) {
        const tiles = [
          sel.dp ? { k: 'DP', v: sel.dp } : null,
          sel.hp ? { k: 'HP', v: sel.hp } : null,
          sel.border != null ? { k: 'Border', v: String(sel.border) } : null,
          sel.rule && sel.rule !== '无' ? { k: '规则', v: String(sel.rule).split(' ')[0] } : null,
        ].filter(Boolean);
        if (tiles.length) {
          kpiEl.innerHTML = tiles.map((t) => `<div class="kpi-tile"><div class="kpi-label">${escapeHtml(t.k)}</div><div class="kpi-val">${escapeHtml(t.v)}</div></div>`).join('');
          kpiEl.classList.remove('hidden');
        } else {
          kpiEl.classList.add('hidden');
        }
      }
      detailEl.textContent = sel.label || '';
      detailEl.classList.remove('hidden');
    } else {
      if (kpiEl) kpiEl.classList.add('hidden');
      detailEl.classList.add('hidden');
    }
  }

  // Quick links to synced rotations for current mode
  const linkedEl = $('#bt-linked-rotations');
  if (linkedEl) {
    const matches = (state.rotations.rotations || []).filter((r) => r.modeKey === state.selectedModeKey);
    if (!matches.length) {
      linkedEl.classList.add('hidden');
      linkedEl.innerHTML = '';
    } else {
      linkedEl.classList.remove('hidden');
      linkedEl.innerHTML = `
        <div class="linked-rot-label">已同步表格轴（点击直达）：</div>
        <div class="linked-rot-list">
          ${matches.map((r) => `<button class="linked-rot-btn" data-jump-rot="${escapeHtml(r.id)}">${escapeHtml(r.title)}</button>`).join('')}
        </div>
      `;
    }
  }
}

// ==================== ROTATION TABLES ====================
function persistChecks() {
  try {
    localStorage.setItem('hbr_rot_checks_v1', JSON.stringify(state.checkedRows));
  } catch { /* ignore storage quota errors */ }
}

function findStyleForSlot(slot, phaseSquad) {
  if (!slot) return null;
  const styles = state.roster.styles || [];
  if (slot.styleId) {
    const exact = styles.find((s) => s.id === slot.styleId);
    if (exact) return exact;
  }
  if (phaseSquad && slot.char) {
    const byId = new Map(styles.map((s) => [s.id, s]));
    for (const m of phaseSquad.members || []) {
      const s = byId.get(m.styleId);
      if (s && (s.character === slot.char || s.character.includes(slot.char))) return s;
    }
  }
  if (slot.char) {
    return styles.find((s) => s.character === slot.char || s.character.includes(slot.char)) || null;
  }
  return null;
}

function isBasicAction(action) {
  return /^(普攻|眩晕待机|待机)/.test(String(action || '').trim());
}

function cleanActionForDisplay(action) {
  return String(action || '')
    .replace(/\s*[（(][^）)]*(?:满费|真\s*0\s*SP|半费|最稳|最后一次|普攻|DP|SP|必放)[^）)]*[）)]/gi, '')
    .trim();
}

function formatCleanTurnLabel(turn, badge) {
  const raw = String(turn || '').trim();
  const isAccent = badge === 'od' || badge === 'interrupt' || badge === 'break' || badge === 'kill' || /追加|OD/i.test(raw);
  return { text: raw, isAccent };
}

function extractEditorialCallout(r) {
  const skipRe = /^(?:\d+\s*[雷火冰光闇].*开局|保持\s*\[|山脇自追加回合|山脇获自追加回合|继续\s*OD|破盾触发|总\s*HP|完成后立即|全额满费|无需\s*T\d|敌\s*T\d+\s*Extinction|吹雪先于|绝不连发)/i;
  const triggerRe = /(0T\s*[^\s]+|抢按|插入\s*OD|前置\s*OD|后置\s*OD|抗炮|换非|退后卫|维持\s*\[|严格按左→右|必放|必按)/i;

  const lines = `${r.zeroTurn || ''}\n${r.extraTurn || ''}`
    .split('\n')
    .map((l) => l.replace(/^[★💥⚡\s]+/, '').trim())
    .filter(Boolean);

  for (const line of lines) {
    if (skipRe.test(line)) continue;
    if (!triggerRe.test(line)) continue;
    const cleaned = line
      .replace(/^先按\s*/, '')
      .replace(/^开\s*/, '')
      .replace(/（[^）]{14,}）/g, '')
      .replace(/\([^)]{14,}\)/g, '')
      .trim();
    if (!cleaned) continue;
    return cleaned.length > 56 ? `${cleaned.slice(0, 55)}…` : cleaned;
  }
  return '';
}

function resolveTargetInfo(slot, phaseSquad) {
  if (!slot) return null;
  let targetName = String(slot.target || '').trim();
  const styles = state.roster.styles || [];
  const squadStyles = (() => {
    if (!phaseSquad?.members) return [];
    const byId = new Map(styles.map((s) => [s.id, s]));
    return phaseSquad.members.map((m) => byId.get(m.styleId)).filter(Boolean);
  })();

  if (!targetName) {
    const src = `${slot.action || ''}\n${slot.note || ''}`;
    const patterns = [
      /目标(?:前卫|选)?\s*([^\s→：:（(，,·+]+)/,
      /给(?:前卫)?\s*([^\s+（(，,·→]+?)(?=\s*(?:\+|挂|叠|凑|续|$))/,
      /挂([^\s+（(，,·→]+?)しもべ/,
      /->\s*([^\s+）)]+?)(?=\s*(?:\+|SP|$))/,
    ];
    for (const re of patterns) {
      const m = src.match(re);
      if (m && m[1]) {
        const cand = m[1].trim();
        const hit = squadStyles.find((s) => s.character === cand || s.character.includes(cand));
        if (hit) {
          targetName = hit.character;
          break;
        }
      }
    }
  }
  if (!targetName) return null;

  const st = squadStyles.find((s) => s.character === targetName || s.character.includes(targetName))
    || styles.find((s) => s.character === targetName || s.character.includes(targetName))
    || null;
  return {
    label: st ? st.character : targetName,
    portrait: st?.portrait || null,
  };
}

function renderTargetChip(targetInfo) {
  if (!targetInfo) return '';
  const av = targetInfo.portrait
    ? `<img class="rot-target-av" src="${escapeHtml(targetInfo.portrait)}" alt="${escapeHtml(targetInfo.label)}" loading="lazy" />`
    : '';
  return `<span class="rot-target-chip" title="目标：${escapeHtml(targetInfo.label)}"><span class="rot-target-arrow">→</span>${av}<span>${escapeHtml(targetInfo.label)}</span></span>`;
}

function renderSlotCell(slot, phaseSquad, isFull) {
  if (!slot) return `<td class="slot-cell slot-empty"><span class="slot-dash">—</span></td>`;
  const st = findStyleForSlot(slot, phaseSquad);
  const charLabel = slot.char || st?.character || '';
  const rawAction = String(slot.action || '');
  const basic = isBasicAction(rawAction);
  const targetInfo = basic ? null : resolveTargetInfo(slot, phaseSquad);

  const avatar = st?.portrait
    ? `<img class="rot-avatar" src="${escapeHtml(st.portrait)}" alt="${escapeHtml(charLabel)}" loading="lazy" />`
    : `<div class="rot-avatar rot-avatar-fb">${escapeHtml((charLabel || '?').slice(0, 1))}</div>`;

  const tipParts = [charLabel, rawAction, targetInfo ? `目标:${targetInfo.label}` : '', slot.cost, slot.note].filter(Boolean).join(' · ');

  if (!isFull) {
    const cleanAct = cleanActionForDisplay(rawAction);
    const primElem = st?.elements?.[0] || '无';
    const actHtml = basic
      ? `<span class="rot-act-clean">${escapeHtml(cleanAct)}</span>`
      : `<span class="rot-act-group"><span class="rot-act-skill"><span class="elem-dot ${getElemCls(primElem)}"></span><span>${escapeHtml(cleanAct)}</span></span>${renderTargetChip(targetInfo)}</span>`;
    return `
      <td class="slot-cell ${basic ? 'is-basic' : 'is-skill'}" title="${escapeHtml(tipParts)}">
        <div class="rot-cell-clean">
          ${avatar}
          <span class="rot-char-clean">${escapeHtml(charLabel)}</span>
          ${actHtml}
        </div>
      </td>
    `;
  }

  const isFreeSkill = /^0\s*SP$/i.test(String(slot.cost || '').trim());
  const costHtml = slot.cost && !basic
    ? `<span class="rot-cost-inline ${isFreeSkill ? 'is-free' : ''}">${escapeHtml(slot.cost)}</span>`
    : '';
  const noteHtml = slot.note ? `<div class="rot-slot-note">${escapeHtml(slot.note)}</div>` : '';

  return `
    <td class="slot-cell ${basic ? 'is-basic' : 'is-skill'}" title="${escapeHtml(tipParts)}">
      <div class="rot-cell-full-head">
        ${avatar}
        <div class="rot-cell-full-body">
          <div class="rot-action-full">${escapeHtml(rawAction)}${costHtml}${renderTargetChip(targetInfo)}</div>
          <div class="rot-char-full">${escapeHtml(charLabel)}</div>
          ${noteHtml}
        </div>
      </div>
    </td>
  `;
}

function rotationToMarkdown(rot) {
  const lines = [
    `# ${rot.title}`,
    '',
    `- **模式**：${rot.modeLabel || rot.modeKey || '-'}｜**期数**：${rot.edition || '-'}｜**目标**：${rot.goal || '-'}`,
  ];
  if (rot.bonusNote) lines.push(`- **当期奖励**：${rot.bonusNote}`);
  if (rot.summary) lines.push(`- **总览**：${rot.summary}`);

  const fmtSlot = (sl) => {
    if (!sl) return '—';
    const tgt = sl.target ? ` → ${sl.target}` : '';
    return `${sl.char}：\`${sl.action}\`${sl.cost ? `(${sl.cost})` : ''}${tgt}${sl.note ? ` · ${sl.note}` : ''}`;
  };

  for (const ph of rot.phases || []) {
    lines.push('', `## ${ph.title}`, '');
    lines.push(`- **战术槽**：${ph.tactics || '-'}｜**OD 预算**：${ph.odBudget || '-'}`);
    if (ph.borderNote) lines.push(`- **Border 校验**：${ph.borderNote}`);
    if (ph.auditSummary) lines.push(`- **校验结论**：${ph.auditSummary}`);
    lines.push('', '| 回合 | 1号位（左） | 2号位（中） | 3号位（右） | 0T / 追加回合 | OD / DR / 护盾 | SP 账本 | 敌方动向 |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const r of ph.rows || []) {
      const clean = (t) => String(t || '—').replace(/\n/g, ' / ').replace(/\|/g, '｜');
      const odShield = [r.odDr, r.shield].filter(Boolean).join(' · ') || '—';
      const extra = [r.zeroTurn, r.extraTurn].filter(Boolean).join(' / ') || '—';
      lines.push(`| ${clean(r.turn)} | ${clean(fmtSlot(r.slot1))} | ${clean(fmtSlot(r.slot2))} | ${clean(fmtSlot(r.slot3))} | ${clean(extra)} | ${clean(odShield)} | ${clean(r.spAfter)} | ${clean(r.enemy)} |`);
    }
    if (ph.gearNotes?.length) {
      lines.push('', '**配装要点**：', ...ph.gearNotes.map((g) => `- ${g}`));
    }
  }
  return lines.join('\n');
}

function renderRotations() {
  const all = state.rotations.rotations || [];
  const filtered = state.rotFilterMode ? all.filter((r) => r.modeKey === state.rotFilterMode) : all;

  const listEl = $('#rot-list');
  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state" style="padding:22px 10px">暂无匹配的行动轴</div>`;
  } else {
    listEl.innerHTML = filtered.map((r) => {
      const active = r.id === state.selectedRotationId ? 'active' : '';
      const phaseCount = (r.phases || []).length;
      const rowCount = (r.phases || []).reduce((acc, p) => acc + (p.rows || []).length, 0);
      return `
        <div class="rot-item ${active}" data-rot-id="${escapeHtml(r.id)}">
          <div class="rot-item-title">${escapeHtml(r.title)}</div>
          <div class="rot-item-sub">
            <span class="rot-item-mode">${MODE_ICONS[r.modeKey] || ''}${escapeHtml(r.modeLabel || r.modeKey || '')}${r.edition ? ` · ${escapeHtml(r.edition.split('（')[0])}` : ''}</span>
            <span class="rot-item-count">${phaseCount}战·${rowCount}行</span>
          </div>
          <div class="rot-item-time">${escapeHtml(formatTime(r.updatedAt))} · ${r.updatedBy === 'agent' ? 'AI' : '我'}</div>
        </div>
      `;
    }).join('');
  }

  const rot = all.find((r) => r.id === state.selectedRotationId) || null;
  if (!rot) {
    $('#rot-empty').classList.remove('hidden');
    $('#rot-viewer').classList.add('hidden');
    return;
  }

  $('#rot-empty').classList.add('hidden');
  $('#rot-viewer').classList.remove('hidden');

  const layoutEl = $('#rotations-layout');
  if (layoutEl) layoutEl.classList.toggle('sidebar-collapsed', Boolean(state.rotSidebarCollapsed));

  $$('#rot-density-seg .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.density === state.rotDensity);
  });

  const isFull = state.rotDensity === 'full';

  $('#rot-title').textContent = rot.title || '未命名行动轴';
  const subtitleParts = [rot.modeLabel || rot.modeKey, rot.edition, rot.goal].filter(Boolean);
  $('#rot-meta').textContent = subtitleParts.join(' · ');

  const hasOverview = Boolean(rot.bonusNote || rot.summary);
  $('#rot-overview-drawer').classList.toggle('hidden', !hasOverview);
  const bonusEl = $('#rot-bonus-line');
  bonusEl.textContent = rot.bonusNote ? `当期奖励：${rot.bonusNote}` : '';
  bonusEl.classList.toggle('hidden', !rot.bonusNote);
  $('#rot-summary').textContent = rot.summary || '';
  $('#rot-summary').classList.toggle('hidden', !rot.summary);

  const phases = rot.phases || [];
  if (state.selectedPhaseIndex >= phases.length) state.selectedPhaseIndex = -1;

  const phaseTabsEl = $('#rot-phase-tabs');
  if (phases.length > 1) {
    phaseTabsEl.classList.remove('hidden');
    phaseTabsEl.innerHTML = [
      `<button class="phase-pill ${state.selectedPhaseIndex === -1 ? 'active' : ''}" data-phase-idx="-1">全部 (${phases.length})</button>`,
      ...phases.map((p, idx) => {
        const short = String(p.title || `阶段 ${idx + 1}`).split('（')[0];
        return `<button class="phase-pill ${state.selectedPhaseIndex === idx ? 'active' : ''}" data-phase-idx="${idx}">${escapeHtml(short)}</button>`;
      }),
    ].join('');
  } else {
    phaseTabsEl.classList.add('hidden');
    phaseTabsEl.innerHTML = '';
  }

  const byId = new Map((state.roster.styles || []).map((s) => [s.id, s]));
  const visiblePhases = state.selectedPhaseIndex === -1
    ? phases.map((p, idx) => ({ p, idx }))
    : [{ p: phases[state.selectedPhaseIndex], idx: state.selectedPhaseIndex }];

  const boltIco = `<svg class="turn-ico" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="13.2 2 4 13.5 11.4 13.5 10.8 22 20 10.5 12.6 10.5 13.2 2"/></svg>`;
  const sparkIco = `<svg class="turn-ico" width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.1 6.4L20.5 11l-6.4 2.1L12 19.5l-2.1-6.4L3.5 11l6.4-2.1L12 2z"/></svg>`;
  const targetIco = `<svg class="turn-ico" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/></svg>`;

  $('#rot-phases').innerHTML = visiblePhases.map(({ p, idx }) => {
    const sq = p.squadId ? state.squads.squads.find((q) => q.id === p.squadId) : null;
    const hasNotes = Boolean((p.gearNotes || []).length || p.borderNote || p.auditSummary);
    const parsedTitle = parsePhaseTitle(p.title || `阶段 ${idx + 1}`);
    const kpiChips = [
      ...parsedTitle.chips.map((c) => `<span class="phase-kpi-chip">${escapeHtml(c)}</span>`),
      p.tactics ? `<span class="phase-kpi-chip is-tactics">${escapeHtml(String(p.tactics).split('（')[0])}</span>` : '',
      p.odBudget ? `<span class="phase-kpi-chip is-od">OD ${escapeHtml(String(p.odBudget).split('（')[0].trim())}</span>` : '',
    ].filter(Boolean).join('');

    const squadRow = (sq || hasNotes)
      ? `
        <div class="phase-squad-row">
          <div class="phase-squad-members">
            ${sq ? (sq.members || []).map((m) => {
              const s = byId.get(m.styleId);
              if (!s) return '';
              const elDot = `<span class="elem-dot ${getElemCls(s.elements?.[0])}" title="${escapeHtml((s.elements || []).join('+'))}"></span>`;
              return `<span class="phase-member-chip" title="${escapeHtml(s.styleName)} · LB${s.lb}">${s.portrait ? `<img src="${escapeHtml(s.portrait)}" alt="" loading="lazy" />` : ''}${elDot}<span>${escapeHtml(s.character)}</span>${renderLbPips(s.lb)}</span>`;
            }).join('') : ''}
          </div>
          ${sq ? `
            <div class="phase-actions-inline">
              <button class="text-link-btn" data-jump-squad="${escapeHtml(sq.id)}">
                <span>查看编队</span>
                <svg class="ui-ico" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
              </button>
            </div>
          ` : ''}
        </div>
      `
      : '';

    const gearHtml = hasNotes
      ? `
        <details class="phase-notes">
          <summary>配装与自检</summary>
          <div class="phase-notes-body">
            ${p.borderNote ? `<div class="phase-note-line"><strong>Border 校验：</strong>${escapeHtml(p.borderNote)}</div>` : ''}
            ${p.auditSummary ? `<div class="phase-note-line"><strong>脚本结论：</strong>${escapeHtml(p.auditSummary)}</div>` : ''}
            ${(p.gearNotes || []).length ? `<ul class="phase-gear-list">${p.gearNotes.map((g) => `<li>${escapeHtml(g)}</li>`).join('')}</ul>` : ''}
          </div>
        </details>
      `
      : '';

    const rowsHtml = (p.rows || []).map((r, rIdx) => {
      const checkKey = `${rot.id}::${p.phaseKey || idx}::${rIdx}`;
      const isDone = Boolean(state.checkedRows[checkKey]);
      const { text: turnLabel, isAccent } = formatCleanTurnLabel(r.turn, r.badge);
      const callout = !isFull ? extractEditorialCallout(r) : '';
      const turnIco = (r.badge === 'od' || r.badge === 'interrupt' || /OD/i.test(turnLabel))
        ? boltIco
        : (r.badge === 'break' || r.badge === 'kill')
          ? targetIco
          : /追加/.test(turnLabel) ? sparkIco : '';

      const rowClasses = [
        'rot-row',
        isDone ? 'is-done' : '',
        isFull ? 'is-full' : 'is-compact',
        callout ? 'has-callout' : '',
      ].filter(Boolean).join(' ');

      const fullStatusCell = isFull
        ? `
          <td class="status-cell">
            <div class="ledger-status">
              ${r.zeroTurn ? `<div class="ledger-cue">${escapeHtml(r.zeroTurn).replace(/\n/g, '<br/>')}</div>` : ''}
              ${r.extraTurn ? `<div class="ledger-cue">${escapeHtml(r.extraTurn).replace(/\n/g, '<br/>')}</div>` : ''}
              ${r.odDr ? `<div class="ledger-od">${escapeHtml(r.odDr)}</div>` : ''}
              ${r.shield ? `<div class="ledger-shield">${escapeHtml(r.shield)}</div>` : ''}
              ${r.enemy ? `<div class="ledger-enemy">${escapeHtml(r.enemy)}</div>` : ''}
              ${r.spAfter ? `<div class="ledger-sp">SP：${escapeHtml(r.spAfter)}</div>` : ''}
            </div>
          </td>
        `
        : '';

      const mainRow = `
        <tr class="${rowClasses}" data-check-key="${escapeHtml(checkKey)}">
          <td class="chk-cell"><input type="checkbox" class="rot-chk" data-check-key="${escapeHtml(checkKey)}" ${isDone ? 'checked' : ''} /></td>
          <td class="turn-cell" data-toggle-key="${escapeHtml(checkKey)}" title="点击标记完成"><span class="turn-label-wrap turn-text ${isAccent ? 'is-accent' : ''}">${turnIco}<span>${escapeHtml(turnLabel)}</span></span></td>
          ${renderSlotCell(r.slot1, sq, isFull)}
          ${renderSlotCell(r.slot2, sq, isFull)}
          ${renderSlotCell(r.slot3, sq, isFull)}
          ${fullStatusCell}
        </tr>
      `;

      const calloutRow = callout
        ? `<tr class="rot-callout-row ${isDone ? 'is-done' : ''}" data-callout-for="${escapeHtml(checkKey)}"><td colspan="5"><span class="callout-arrow">↳</span>${escapeHtml(callout)}</td></tr>`
        : '';

      return mainRow + calloutRow;
    }).join('');

    return `
      <div class="phase-card">
        <div class="phase-head">
          <div class="phase-title">${escapeHtml(parsedTitle.main)}</div>
          ${kpiChips ? `<div class="phase-kpi-row">${kpiChips}</div>` : ''}
        </div>
        ${squadRow}
        ${gearHtml}
        <div class="rot-table-wrap">
          <table class="rot-table ${isFull ? 'mode-full' : 'mode-compact'}">
            <thead>
              <tr>
                <th class="col-chk"></th>
                <th class="col-turn">选招</th>
                <th class="col-slot">前左</th>
                <th class="col-slot">前中</th>
                <th class="col-slot">前右</th>
                ${isFull ? '<th class="col-status">备注 · 账本</th>' : ''}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }).join('');
}

// ==================== MODALS ====================
function openStyleModal(styleId) {
  state.editingStyleId = styleId;
  const s = styleId ? state.roster.styles.find((x) => x.id === styleId) : null;
  $('#ms-title').textContent = s ? `${s.character}` : '新增 SS 风格';
  $('#ms-delete').classList.toggle('hidden', !s);

  const pw = $('#ms-portrait-wrap');
  if (s?.portrait) {
    $('#ms-portrait-img').src = s.portrait;
    pw.classList.remove('hidden');
  } else {
    pw.classList.add('hidden');
  }

  $('#ms-char').value = s?.character || '';
  $('#ms-name').value = s?.styleName || '';
  $('#ms-squad').value = s?.squad || '31A';
  $('#ms-rarity').value = s?.rarity || '紫SS';
  $('#ms-role').value = s?.role || 'Attacker';
  $('#ms-elements').value = s ? s.elements.join('+') : '无';
  $('#ms-weapon').value = s?.weapon || '斩';
  $('#ms-lb').value = String(s?.lb ?? 0);
  $('#ms-slv').value = s?.slv || '20/20';
  $('#ms-level').value = s?.level || '84/84';
  $('#ms-master').value = s?.masterUnlocked === true ? 'true' : s?.masterUnlocked === false ? 'false' : 'null';
  $('#ms-str').value = s?.stats?.str ?? '';
  $('#ms-dex').value = s?.stats?.dex ?? '';
  $('#ms-int').value = s?.stats?.int ?? '';
  $('#ms-lck').value = s?.stats?.lck ?? '';
  $('#ms-notes').value = s?.notes || '';

  const estHint = $('#ms-est-hint');
  if (estHint) {
    const es = s?.estimatedStats;
    if (es && es.levelCap) {
      estHint.textContent = `满级上限 Lv.${es.levelCap}${es.ss1Lb4Bonus ? ' (SS1满破+10%)' : ''} · 估算均值：力${es.str} / 灵${es.dex} / 知${es.int} / 运${es.lck}`;
      estHint.classList.remove('hidden');
    } else {
      estHint.textContent = '';
      estHint.classList.add('hidden');
    }
  }

  const skillsWrap = $('#ms-skills-wrap');
  const skillsList = $('#ms-skills-list');
  if (skillsWrap && skillsList) {
    const sks = Array.isArray(s?.skills) ? s.skills : [];
    if (sks.length) {
      skillsList.innerHTML = sks.map((sk) => {
        const meta = [
          sk.passive ? '被动' : (sk.spCost != null ? `${sk.spCost} SP` : ''),
          sk.maxUses ? `${sk.maxUses}次` : '',
        ].filter(Boolean).join(' · ');
        const title = sk.jpName ? `${sk.name}（${sk.jpName}）` : sk.name;
        return `<span class="ms-skill-chip" title="${escapeHtml(title)}">${escapeHtml(sk.name)}${meta ? `<span class="ms-skill-meta mono">${escapeHtml(meta)}</span>` : ''}</span>`;
      }).join('');
      skillsWrap.classList.remove('hidden');
    } else {
      skillsList.innerHTML = '';
      skillsWrap.classList.add('hidden');
    }
  }

  $('#modal-style').classList.remove('hidden');
}

function openPickerModal(slotIdx) {
  state.pickerSlotIndex = slotIdx;
  $('#mp-title').textContent = `选择角色（槽位 ${slotIdx + 1}）`;
  $('#mp-search').value = '';
  $('#mp-squad').value = '';
  $('#mp-elem').value = '';
  renderPickerList();
  $('#modal-picker').classList.remove('hidden');
  $('#mp-search').focus();
}

function renderPickerList() {
  const q = $('#mp-search').value.trim().toLowerCase();
  const sq = $('#mp-squad').value;
  const el = $('#mp-elem').value;
  const list = state.roster.styles.filter((s) => {
    if (sq && s.squad !== sq) return false;
    if (el && !s.elements.includes(el)) return false;
    if (q && !`${s.character} ${s.styleName} ${s.squad} ${s.role} ${s.elements.join('+')}`.toLowerCase().includes(q)) return false;
    return true;
  });

  $('#mp-list').innerHTML = list.map((s) => `
    <div class="picker-item" data-pick-id="${escapeHtml(s.id)}">
      ${s.portrait ? `<img class="picker-thumb" src="${escapeHtml(s.portrait)}" alt="" loading="lazy" />` : `<div class="picker-thumb"></div>`}
      <div class="picker-meta">
        <div class="picker-char">${escapeHtml(s.character)} <span class="slot-lb">LB${s.lb}</span></div>
        <div class="picker-style">${escapeHtml(s.styleName)}</div>
      </div>
    </div>
  `).join('');
}

function showDispatchResult({ dispatched, isSync, conversationId, title, prompt, reason, withinCooldown, message }) {
  const box = $('#dispatch-result');
  box.classList.remove('hidden');
  clearInterval(state.pollTimer);

  if (withinCooldown) {
    box.className = 'dispatch-result warn';
    box.innerHTML = `<strong>低频保护</strong><br/>${escapeHtml(message)}`;
    return;
  }

  if (dispatched) {
    box.className = 'dispatch-result';
    const syncTipHtml = isSync
      ? `<div class="sync-tip">若该新对话弹出 <code>hbr.quest</code> 浏览器授权提示，请在 Antigravity 左侧点开允许；或直接使用「粘贴导入」无需授权等待。</div>`
      : '';
    box.innerHTML = `
      <div><strong>已发起：${escapeHtml(title)}</strong></div>
      <div>状态：<span id="conv-live-state">运行中...</span></div>
      ${syncTipHtml}
      <details style="margin-top:6px"><summary style="cursor:pointer">查看指令</summary><div class="prompt-preview">${escapeHtml(prompt)}</div></details>
    `;
    if (conversationId) {
      state.lastDispatchedConvId = conversationId;
      state.pollTimer = setInterval(async () => {
        try {
          const r = await api(`/api/conversations/${encodeURIComponent(conversationId)}`);
          const st = r.conversation?.state?.runState;
          const el = $('#conv-live-state');
          if (el && st) {
            el.textContent = st === 'RUN_STATE_RUNNING' ? '运行中...' : st === 'RUN_STATE_IDLE' ? '已完成（已自动同步）' : st;
            if (st === 'RUN_STATE_IDLE') {
              clearInterval(state.pollTimer);
              loadState(true, ['rotations.json']);
            }
          }
        } catch { clearInterval(state.pollTimer); }
      }, 4000);
    }
  } else {
    box.className = 'dispatch-result warn';
    box.innerHTML = `
      <div><strong>独立模式（${escapeHtml(reason || '未连接')}）</strong>，请复制指令发给 Antigravity：</div>
      <div style="margin-top:8px"><button class="btn btn-primary btn-sm" id="btn-copy-res-prompt">复制指令</button></div>
      <div class="prompt-preview">${escapeHtml(prompt)}</div>
    `;
    $('#btn-copy-res-prompt').addEventListener('click', () => copyText(prompt));
  }
}

async function copyText(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    toast('已复制到剪贴板');
  } catch {
    toast('复制失败，请手动复制');
  }
}

// ==================== EVENTS ====================
function bindEvents() {
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      $$('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${state.activeTab}`));
    });
  });

  $('#btn-reload-all').addEventListener('click', () => loadState(false));
  $('#btn-theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });
  $('#btn-open-account').addEventListener('click', () => {
    renderAccountModalFields();
    $('#modal-account').classList.remove('hidden');
  });

  $('#btn-save-account').addEventListener('click', async () => {
    try {
      const payload = {
        totalCombatPower: Number($('#acc-power').value || 0),
        startingSpBonus: Number($('#acc-sp').value || 0),
        squadSyncLevels: {
          '31C': Number($('#acc-sync-31c').value || 0),
          '31A': Number($('#acc-sync-31a').value || 0),
          '30G': Number($('#acc-sync-30g').value || 0),
        },
      };
      const res = await api('/api/account', { method: 'PATCH', body: JSON.stringify(payload) });
      state.account = res.account;
      renderHeader();
      $('#modal-account').classList.add('hidden');
      toast('账号配置已保存');
    } catch (e) { toast(`保存失败：${e.message}`); }
  });

  ['#filter-search', '#filter-elem', '#filter-role', '#filter-rarity', '#filter-lb'].forEach((sel) => {
    $(sel).addEventListener('input', renderRoster);
    $(sel).addEventListener('change', renderRoster);
  });

  $('#btn-add-style').addEventListener('click', () => openStyleModal(null));

  function applyAffectedStyles(affectedStyles) {
    if (!Array.isArray(affectedStyles) || !affectedStyles.length) return;
    const map = new Map(affectedStyles.map((x) => [x.id, x]));
    state.roster.styles = state.roster.styles.map((x) => map.get(x.id) || x);
  }

  // Click LB updates directly (stopPropagation); clicking anywhere else on card opens modal
  $('#roster-grid').addEventListener('click', async (ev) => {
    const lbBtn = ev.target.closest('button[data-action="set-lb"]');
    if (lbBtn) {
      ev.stopPropagation();
      const id = lbBtn.dataset.id;
      const lb = Number(lbBtn.dataset.lb);
      const target = state.roster.styles.find((s) => s.id === id);
      const prevCap = target?.estimatedStats?.levelCap;
      try {
        const res = await api(`/api/roster/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ lb }),
        });
        applyAffectedStyles(res.affectedStyles || [res.style]);
        renderRoster();
        renderSquads();
        const newCap = res.style?.estimatedStats?.levelCap;
        if (prevCap && newCap && prevCap !== newCap) {
          toast(`${res.style.character} → LB${lb}（同角色等级上限 Lv.${prevCap} → Lv.${newCap}）`);
        } else {
          toast(`${res.style.character} → LB${lb}${newCap ? `（Lv.${newCap}）` : ''}`);
        }
      } catch (e) { toast(`更新失败：${e.message}`); }
      return;
    }

    const card = ev.target.closest('.style-card[data-action="edit-style"]');
    if (card) openStyleModal(card.dataset.id);
  });

  $('#ms-save').addEventListener('click', async () => {
    const masterRaw = $('#ms-master').value;
    const payload = {
      character: $('#ms-char').value.trim(),
      styleName: $('#ms-name').value.trim(),
      squad: $('#ms-squad').value,
      rarity: $('#ms-rarity').value,
      role: $('#ms-role').value,
      elements: $('#ms-elements').value.split('+').map((x) => x.trim()).filter(Boolean),
      weapon: $('#ms-weapon').value,
      lb: Number($('#ms-lb').value),
      slv: $('#ms-slv').value.trim(),
      level: $('#ms-level').value.trim(),
      masterUnlocked: masterRaw === 'true' ? true : masterRaw === 'false' ? false : null,
      stats: {
        str: $('#ms-str').value === '' ? null : Number($('#ms-str').value),
        dex: $('#ms-dex').value === '' ? null : Number($('#ms-dex').value),
        int: $('#ms-int').value === '' ? null : Number($('#ms-int').value),
        lck: $('#ms-lck').value === '' ? null : Number($('#ms-lck').value),
      },
      notes: $('#ms-notes').value.trim(),
    };

    try {
      if (state.editingStyleId) {
        const res = await api(`/api/roster/${encodeURIComponent(state.editingStyleId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        applyAffectedStyles(res.affectedStyles || [res.style]);
        toast('已更新风格');
      } else {
        const res = await api('/api/roster', { method: 'POST', body: JSON.stringify(payload) });
        state.roster.styles.unshift(res.style);
        applyAffectedStyles(res.affectedStyles || []);
        toast('已新增风格');
      }
      $('#modal-style').classList.add('hidden');
      renderHeader();
      renderRoster();
      renderSquads();
    } catch (e) { toast(`保存失败：${e.message}`); }
  });

  $('#ms-delete').addEventListener('click', async () => {
    if (!state.editingStyleId || !confirm('确定删除该风格？')) return;
    try {
      const res = await api(`/api/roster/${encodeURIComponent(state.editingStyleId)}`, { method: 'DELETE' });
      state.roster.styles = state.roster.styles.filter((s) => s.id !== state.editingStyleId);
      applyAffectedStyles(res.affectedStyles || []);
      $('#modal-style').classList.add('hidden');
      renderHeader();
      renderRoster();
      renderSquads();
      toast('已删除');
    } catch (e) { toast(`删除失败：${e.message}`); }
  });

  // Squads
  $('#squad-list').addEventListener('click', (ev) => {
    const item = ev.target.closest('.squad-item');
    if (!item) return;
    state.selectedSquadId = item.dataset.squadId;
    state.squadEditMode = false;
    syncDraftFromSelected();
    renderSquads();
  });

  $('#squad-view').addEventListener('click', (ev) => {
    if (ev.target.closest('button[data-action="enter-squad-edit"]')) {
      state.squadEditMode = true;
      renderSquads();
      return;
    }
    if (ev.target.closest('button[data-action="dispatch-current-squad"]')) {
      if (!state.selectedSquadId) return;
      $('#disp-squad').value = state.selectedSquadId;
      $$('.tab-btn').find((b) => b.dataset.tab === 'battles')?.click();
    }
  });

  $('#btn-cancel-squad-edit').addEventListener('click', () => {
    state.squadEditMode = false;
    syncDraftFromSelected();
    renderSquads();
  });

  $('#btn-new-squad').addEventListener('click', async () => {
    try {
      const res = await api('/api/squads', {
        method: 'POST',
        body: JSON.stringify({
          name: `新编队 #${state.squads.squads.length + 1}`,
          tag: '通用',
          tacticsType: 'elemental_transcendence',
          tacticsValue: '',
          notes: '',
          members: [1, 2, 3, 4, 5, 6].map((slot) => ({ slot, styleId: '', inheritedSkills: '', roleNote: '' })),
        }),
      });
      state.squads.squads = res.squads;
      state.selectedSquadId = res.squad.id;
      state.squadEditMode = true;
      syncDraftFromSelected();
      renderHeader();
      renderSquads();
      toast('已新建编队');
    } catch (e) { toast(`创建失败：${e.message}`); }
  });

  $('#sq-slots').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-action="pick-slot"]');
    if (btn) openPickerModal(Number(btn.dataset.idx));
  });
  $('#sq-slots').addEventListener('input', (ev) => {
    const inp = ev.target.closest('[data-slot-field]');
    if (!inp || !state.draftSquad) return;
    state.draftSquad.members[Number(inp.dataset.idx)][inp.dataset.slotField] = inp.value;
  });

  ['#mp-search', '#mp-squad', '#mp-elem'].forEach((sel) => {
    $(sel).addEventListener('input', renderPickerList);
    $(sel).addEventListener('change', renderPickerList);
  });
  $('#mp-list').addEventListener('click', (ev) => {
    const item = ev.target.closest('.picker-item');
    if (!item || !state.draftSquad) return;
    state.draftSquad.members[state.pickerSlotIndex].styleId = item.dataset.pickId;
    $('#modal-picker').classList.add('hidden');
    renderSquads();
  });

  $('#btn-save-squad').addEventListener('click', async () => {
    if (!state.draftSquad) return;
    const payload = {
      name: $('#sq-name').value.trim() || '未命名编队',
      tag: $('#sq-tag').value,
      tacticsType: $('#sq-tactics-type').value,
      tacticsValue: $('#sq-tactics-value').value.trim(),
      notes: $('#sq-notes').value.trim(),
      members: state.draftSquad.members.map((m, i) => ({ ...m, slot: i + 1 })),
    };
    try {
      const res = await api(`/api/squads/${encodeURIComponent(state.draftSquad.id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      state.squads.squads = res.squads;
      state.squadEditMode = false;
      syncDraftFromSelected();
      renderSquads();
      toast('编队已保存');
    } catch (e) { toast(`保存失败：${e.message}`); }
  });

  $('#btn-delete-squad').addEventListener('click', async () => {
    if (!state.draftSquad || !confirm(`删除编队「${state.draftSquad.name}」？`)) return;
    try {
      const res = await api(`/api/squads/${encodeURIComponent(state.draftSquad.id)}`, { method: 'DELETE' });
      state.squads.squads = res.squads;
      state.selectedSquadId = state.squads.squads[0]?.id || null;
      syncDraftFromSelected();
      renderHeader();
      renderSquads();
      toast('已删除编队');
    } catch (e) { toast(`删除失败：${e.message}`); }
  });

  $('#btn-use-squad-dispatch').addEventListener('click', () => {
    if (!state.selectedSquadId) return;
    $('#disp-squad').value = state.selectedSquadId;
    $$('.tab-btn').find((b) => b.dataset.tab === 'battles')?.click();
  });

  // Battles
  $('#mode-cards').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.mode-btn');
    if (!btn) return;
    state.selectedModeKey = btn.dataset.mode;
    state.selectedDiffId = null;
    $('#disp-custom-diff').value = '';
    $('#disp-goal').value = '';
    $('#dispatch-result').classList.add('hidden');
    renderBattles();
  });

  $('#diff-cards').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.diff-pill');
    if (!btn) return;
    state.selectedDiffId = btn.dataset.diffId;
    const mode = state.battles.modes[state.selectedModeKey];
    const diff = mode?.current?.difficulties?.find((d) => d.id === state.selectedDiffId);
    if (diff?.defaultGoal) $('#disp-goal').value = diff.defaultGoal;
    renderBattles();
  });

  $('#btn-sync-battle').addEventListener('click', async () => {
    try {
      const res = await api('/api/sync-battle', {
        method: 'POST',
        body: JSON.stringify({ modeKey: state.selectedModeKey, force: $('#chk-force-sync').checked }),
      });
      if (res.syncedDirectly && res.mode) {
        state.battles.modes[state.selectedModeKey] = res.mode;
        renderBattles();
        toast(`已通过 master.hbr.quest API 同步「${res.mode.label}」`);
        return;
      }
      showDispatchResult(res);
    } catch (e) { toast(`同步失败：${e.message}`); }
  });

  $('#btn-toggle-import').addEventListener('click', () => {
    $('#bt-import-drawer').classList.toggle('hidden');
    $('#bt-json-editor').classList.add('hidden');
  });
  $('#btn-close-import').addEventListener('click', () => $('#bt-import-drawer').classList.add('hidden'));
  $('#btn-submit-import').addEventListener('click', async () => {
    const rawText = $('#bt-import-text').value.trim();
    if (!rawText) {
      toast('请先粘贴页面文本');
      return;
    }
    try {
      const res = await api('/api/import-battle-text', {
        method: 'POST',
        body: JSON.stringify({ modeKey: state.selectedModeKey, rawText }),
      });
      showDispatchResult(res);
      if (res.dispatched) {
        $('#bt-import-text').value = '';
        $('#bt-import-drawer').classList.add('hidden');
      }
    } catch (e) { toast(`导入失败：${e.message}`); }
  });

  $('#btn-toggle-json').addEventListener('click', () => {
    $('#bt-json-editor').classList.toggle('hidden');
    $('#bt-import-drawer').classList.add('hidden');
  });
  $('#btn-close-json').addEventListener('click', () => $('#bt-json-editor').classList.add('hidden'));
  $('#btn-save-battle-json').addEventListener('click', async () => {
    try {
      const parsed = JSON.parse($('#bt-json-text').value);
      const res = await api(`/api/battles/${encodeURIComponent(state.selectedModeKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ current: parsed }),
      });
      state.battles.modes[state.selectedModeKey] = res.mode;
      renderBattles();
      toast('JSON 缓存已更新');
    } catch (e) { toast(`JSON 有误：${e.message}`); }
  });

  async function sendDispatch(copyOnly) {
    const payload = {
      modeKey: state.selectedModeKey,
      difficultyId: state.selectedDiffId,
      customDifficulty: $('#disp-custom-diff').value.trim(),
      goal: $('#disp-goal').value.trim(),
      squadId: $('#disp-squad').value || null,
      model: $('#disp-model').value,
      extraNotes: $('#disp-notes').value.trim(),
    };
    if (copyOnly) {
      const mode = state.battles.modes[payload.modeKey];
      const diff = mode?.current?.difficulties?.find((d) => d.id === payload.difficultyId);
      const sq = payload.squadId ? state.squads.squads.find((q) => q.id === payload.squadId) : null;
      const text = [
        `请读取我的 HBR 指挥室最新 JSON 为我排轴：`,
        `- 仓库：${state.paths.roster}`,
        `- 账号配置：${state.paths.account}`,
        `- 已存编队：${state.paths.squads}`,
        `- 战斗缓存：${state.paths.battles}`,
        `- 排轴表格：${state.paths.rotations}（校验通过后请自动写入，网页会实时同步表格轴）`,
        `- 战斗模式：${mode.label}（${mode.current ? `${mode.current.edition || ''} ${mode.current.name}` : '请先同步最新一期'}）`,
        `- 难度/规则：${diff ? diff.label : (payload.customDifficulty || '推荐难度')}`,
        `- 目标：${payload.goal || diff?.defaultGoal || '高分稳过'}`,
        sq ? `- 参考编队：${sq.name}` : '- 编队：自动选最优解并写回 squads.json',
        payload.extraNotes ? `- 额外要求：${payload.extraNotes}` : '',
      ].filter(Boolean).join('\n');
      await copyText(text);
      return;
    }

    try {
      const res = await api('/api/dispatch-rotation', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showDispatchResult(res);
    } catch (e) { toast(`发起失败：${e.message}`); }
  }

  $('#btn-dispatch-rotation').addEventListener('click', () => sendDispatch(false));
  $('#btn-copy-prompt').addEventListener('click', () => sendDispatch(true));

  $('#bt-linked-rotations').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-jump-rot]');
    if (!btn) return;
    state.selectedRotationId = btn.dataset.jumpRot;
    state.selectedPhaseIndex = -1;
    renderRotations();
    $$('.tab-btn').find((b) => b.dataset.tab === 'rotations')?.click();
  });

  // Rotations Tab events
  $('#rot-filter-mode').addEventListener('change', (ev) => {
    state.rotFilterMode = ev.target.value;
    renderRotations();
  });
  $('#rot-list').addEventListener('click', (ev) => {
    const item = ev.target.closest('.rot-item[data-rot-id]');
    if (!item) return;
    state.selectedRotationId = item.dataset.rotId;
    state.selectedPhaseIndex = -1;
    renderRotations();
  });
  $('#rot-phase-tabs').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.phase-pill[data-phase-idx]');
    if (!btn) return;
    state.selectedPhaseIndex = Number(btn.dataset.phaseIdx);
    renderRotations();
  });
  $('#btn-toggle-rot-sidebar').addEventListener('click', () => {
    state.rotSidebarCollapsed = !state.rotSidebarCollapsed;
    try { localStorage.setItem('seraph_rot_sidebar_v1', state.rotSidebarCollapsed ? '1' : '0'); } catch { /* ignore */ }
    $('#rotations-layout')?.classList.toggle('sidebar-collapsed', state.rotSidebarCollapsed);
  });
  $('#rot-density-seg').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.seg-btn[data-density]');
    if (!btn) return;
    const mode = btn.dataset.density === 'full' ? 'full' : 'compact';
    if (mode === state.rotDensity) return;
    state.rotDensity = mode;
    try { localStorage.setItem('seraph_rot_density_v1', mode); } catch { /* ignore */ }
    renderRotations();
  });
  $('#btn-copy-rot-md').addEventListener('click', () => {
    const rot = (state.rotations.rotations || []).find((r) => r.id === state.selectedRotationId);
    if (!rot) return;
    copyText(rotationToMarkdown(rot));
  });
  $('#btn-reset-rot-checks').addEventListener('click', () => {
    const rotId = state.selectedRotationId;
    if (!rotId) return;
    for (const k of Object.keys(state.checkedRows)) {
      if (k.startsWith(`${rotId}::`)) delete state.checkedRows[k];
    }
    persistChecks();
    renderRotations();
    toast('已重置打勾记录');
  });
  $('#btn-delete-rot').addEventListener('click', async () => {
    const rot = (state.rotations.rotations || []).find((r) => r.id === state.selectedRotationId);
    if (!rot || !confirm(`确定删除行动轴「${rot.title}」？`)) return;
    try {
      const res = await api(`/api/rotations/${encodeURIComponent(rot.id)}`, { method: 'DELETE' });
      state.rotations.rotations = res.rotations;
      state.selectedRotationId = res.rotations[0]?.id || null;
      state.selectedPhaseIndex = -1;
      renderHeader();
      renderBattles();
      renderRotations();
      toast('已删除行动轴');
    } catch (e) { toast(`删除失败：${e.message}`); }
  });
  $('#rot-phases').addEventListener('click', (ev) => {
    const jumpBtn = ev.target.closest('button[data-jump-squad]');
    if (jumpBtn) {
      state.selectedSquadId = jumpBtn.dataset.jumpSquad;
      state.squadEditMode = false;
      syncDraftFromSelected();
      renderSquads();
      $$('.tab-btn').find((b) => b.dataset.tab === 'squads')?.click();
      return;
    }
    const turnCell = ev.target.closest('td.turn-cell[data-toggle-key]');
    if (turnCell) {
      const key = turnCell.dataset.toggleKey;
      const chk = turnCell.closest('tr')?.querySelector('input.rot-chk');
      if (chk) {
        chk.checked = !chk.checked;
        if (chk.checked) state.checkedRows[key] = true;
        else delete state.checkedRows[key];
        persistChecks();
        chk.closest('tr')?.classList.toggle('is-done', chk.checked);
        const callout = chk.closest('tbody')?.querySelector(`tr[data-callout-for="${CSS.escape(key)}"]`);
        if (callout) callout.classList.toggle('is-done', chk.checked);
      }
      return;
    }
    const chk = ev.target.closest('input.rot-chk');
    if (chk) {
      const key = chk.dataset.checkKey;
      if (chk.checked) state.checkedRows[key] = true;
      else delete state.checkedRows[key];
      persistChecks();
      chk.closest('tr')?.classList.toggle('is-done', chk.checked);
      const callout = chk.closest('tbody')?.querySelector(`tr[data-callout-for="${CSS.escape(key)}"]`);
      if (callout) callout.classList.toggle('is-done', chk.checked);
      return;
    }
  });

  $$('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => $(`#${btn.dataset.closeModal}`).classList.add('hidden'));
  });
  $$('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', () => bg.closest('.modal').classList.add('hidden'));
  });

  bindPluginEvents();
}

function getHbrPlugin() {
  return (state.plugins || []).find((p) => p.manifest?.id === 'hbr-planner') || null;
}

function renderPluginBattleBar() {
  const bar = $('#bt-plugin-bar');
  if (!bar) return;
  const p = getHbrPlugin();
  const show = Boolean(p && p.health?.status === 'ready' && p.health?.meta?.dataReady && state.selectedModeKey === 'score_attack');
  bar.classList.toggle('hidden', !show);
}

function renderPluginsModal() {
  const el = $('#plugins-list');
  if (!el) return;
  const list = state.plugins || [];
  if (!list.length) {
    el.innerHTML = `<div class="empty-state">未发现可用插件（将插件置于 plugins/&lt;id&gt;/plugin.mjs）</div>`;
    return;
  }

  el.innerHTML = list.map((p) => {
    const m = p.manifest;
    const h = p.health || {};
    const cfg = p.config || {};
    const statusMap = {
      ready: { cls: 'is-ready', label: '就绪' },
      needs_setup: { cls: 'is-warn', label: '待配置' },
      disabled: { cls: 'is-off', label: '已禁用' },
      error: { cls: 'is-err', label: '异常' },
    };
    const st = statusMap[h.status] || statusMap.disabled;
    const checksHtml = (h.checks || []).map((c) => `
      <div class="plugin-check-row">
        <span class="plugin-check-mark ${c.ok ? 'ok' : 'fail'}">${c.ok ? '✓' : '·'}</span>
        <span class="plugin-check-name">${escapeHtml(c.name)}</span>
        <span class="plugin-check-detail mono">${escapeHtml(c.detail || '')}</span>
      </div>
    `).join('');

    const fieldsHtml = (m.configSchema || []).map((f) => {
      const val = cfg[f.key];
      if (f.type === 'boolean') {
        return `<label class="checkbox-inline plugin-cfg-toggle"><input type="checkbox" data-pcfg-key="${escapeHtml(f.key)}" ${val ? 'checked' : ''} /> ${escapeHtml(f.label)}</label>`;
      }
      return `
        <div class="field-group">
          <label>${escapeHtml(f.label)}</label>
          <input type="${f.type === 'number' ? 'number' : 'text'}" class="text-input mono" data-pcfg-key="${escapeHtml(f.key)}" value="${escapeHtml(val ?? '')}" placeholder="${escapeHtml(f.placeholder || '')}" />
        </div>
      `;
    }).join('');

    const repoCheck = (h.checks || []).find((c) => c.name === '外部 hbr-planner 仓库');
    const needsSetupInstall = m.id === 'hbr-planner' && (!cfg.enabled || (repoCheck && !repoCheck.ok));
    const setupBoxHtml = needsSetupInstall ? `
      <div class="plugin-setup-box">
        <div class="plugin-setup-title">一键接入外部 hbr-planner 插件</div>
        <div class="plugin-setup-desc">将自动在仓库外（默认 <code>../hbr-planner</code>）下载官方仓库并自动探测本机 Python 3.10+。</div>
        <label class="checkbox-inline plugin-setup-consent">
          <input type="checkbox" data-psetup-consent="${escapeHtml(m.id)}" />
          <span>我已阅读并同意遵守 HBR Planner Source License 1.0（禁止向 Claude / Anthropic 提交上游代码）</span>
        </label>
        <div class="plugin-setup-actions">
          <button class="btn btn-accent btn-sm" data-psetup-run="${escapeHtml(m.id)}" type="button" disabled>一键下载并启用</button>
        </div>
      </div>
    ` : '';

    const actionsHtml = m.id === 'hbr-planner' && cfg.enabled ? `
      <div class="plugin-actions-row">
        <button class="btn btn-ghost btn-sm" data-paction="fetch" data-pid="${escapeHtml(m.id)}" type="button">拉取原表</button>
        <button class="btn btn-ghost btn-sm" data-paction="map-roster" data-pid="${escapeHtml(m.id)}" type="button">映射风格 ID</button>
        <button class="btn btn-ghost btn-sm" data-paction="export-account" data-pid="${escapeHtml(m.id)}" type="button">增量导出账号</button>
        <button class="btn btn-ghost btn-sm" data-paction="sync-battles" data-pid="${escapeHtml(m.id)}" type="button">同步战斗缓存</button>
      </div>
    ` : '';

    return `
      <div class="plugin-card" data-plugin-card="${escapeHtml(m.id)}">
        <div class="plugin-card-head">
          <div>
            <div class="plugin-card-title">
              <span>${escapeHtml(m.name)}</span>
              <span class="plugin-ver mono">v${escapeHtml(m.version)}</span>
            </div>
            <div class="plugin-card-desc">${escapeHtml(m.description || '')}</div>
          </div>
          <span class="plugin-badge ${st.cls}">${st.label}</span>
        </div>
        ${m.licenseNotice ? `<div class="plugin-license">${escapeHtml(m.licenseNotice)}</div>` : ''}
        ${setupBoxHtml}
        <div class="plugin-summary">${escapeHtml(h.summary || '')}</div>
        ${checksHtml ? `<div class="plugin-checks">${checksHtml}</div>` : ''}
        <div class="plugin-cfg-grid">${fieldsHtml}</div>
        <div class="plugin-footer-row">
          <button class="btn btn-primary btn-sm" data-psave="${escapeHtml(m.id)}" type="button">保存配置</button>
          ${actionsHtml}
        </div>
        <pre class="plugin-output mono hidden" data-poutput="${escapeHtml(m.id)}"></pre>
      </div>
    `;
  }).join('');
}

async function refreshPlugins() {
  try {
    const res = await api('/api/plugins');
    state.plugins = res.plugins || [];
    renderHeader();
    renderPluginsModal();
  } catch (e) {
    toast(`刷新插件失败：${e.message}`);
  }
}

function bindPluginEvents() {
  $('#btn-open-plugins')?.addEventListener('click', async () => {
    $('#modal-plugins').classList.remove('hidden');
    await refreshPlugins();
  });

  $('#plugins-list')?.addEventListener('change', (ev) => {
    const consent = ev.target.closest('input[data-psetup-consent]');
    if (!consent) return;
    const pid = consent.dataset.psetupConsent;
    const card = consent.closest('.plugin-card');
    const runBtn = card?.querySelector(`button[data-psetup-run="${CSS.escape(pid)}"]`);
    if (runBtn) runBtn.disabled = !consent.checked;
  });

  $('#plugins-list')?.addEventListener('click', async (ev) => {
    const setupBtn = ev.target.closest('button[data-psetup-run]');
    if (setupBtn) {
      const pid = setupBtn.dataset.psetupRun;
      const card = setupBtn.closest('.plugin-card');
      const consent = card?.querySelector(`input[data-psetup-consent="${CSS.escape(pid)}"]`);
      const repoInput = card?.querySelector('input[data-pcfg-key="repoPath"]');
      const eventInput = card?.querySelector('input[data-pcfg-key="defaultEvent"]');
      const outEl = card?.querySelector(`[data-poutput="${CSS.escape(pid)}"]`);
      if (!consent?.checked) {
        toast('请先勾选同意上游许可协议');
        return;
      }
      setupBtn.disabled = true;
      if (outEl) {
        outEl.classList.remove('hidden');
        outEl.textContent = '正在下载并配置 hbr-planner…';
      }
      try {
        const res = await api(`/api/plugins/${encodeURIComponent(pid)}/setup`, {
          method: 'POST',
          body: JSON.stringify({
            acceptLicense: true,
            repoPath: repoInput?.value?.trim() || '../hbr-planner',
            fetchEvent: eventInput?.value ? Number(eventInput.value) : undefined,
          }),
        });
        if (outEl) outEl.textContent = JSON.stringify(res, null, 2);
        toast(res.nextStep || 'hbr-planner 已接入');
        await refreshPlugins();
      } catch (e) {
        if (outEl) outEl.textContent = `错误：${e.message}`;
        toast(`接入失败：${e.message}`);
        setupBtn.disabled = false;
      }
      return;
    }

    const saveBtn = ev.target.closest('button[data-psave]');
    if (saveBtn) {
      const pid = saveBtn.dataset.psave;
      const card = saveBtn.closest('.plugin-card');
      const patch = {};
      card.querySelectorAll('[data-pcfg-key]').forEach((input) => {
        const key = input.dataset.pcfgKey;
        if (input.type === 'checkbox') patch[key] = input.checked;
        else if (input.type === 'number') patch[key] = input.value === '' ? null : Number(input.value);
        else patch[key] = input.value.trim();
      });
      try {
        await api(`/api/plugins/${encodeURIComponent(pid)}/config`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        toast('插件配置已保存');
        await refreshPlugins();
      } catch (e) {
        toast(`保存失败：${e.message}`);
      }
      return;
    }

    const actBtn = ev.target.closest('button[data-paction]');
    if (actBtn) {
      const pid = actBtn.dataset.pid;
      const act = actBtn.dataset.paction;
      const card = actBtn.closest('.plugin-card');
      const outEl = card?.querySelector(`[data-poutput="${CSS.escape(pid)}"]`);
      if (outEl) {
        outEl.classList.remove('hidden');
        outEl.textContent = `执行 ${act} 中…`;
      }
      try {
        const res = await api(`/api/plugins/${encodeURIComponent(pid)}/${act}`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        if (outEl) {
          outEl.textContent = JSON.stringify(res.summary || res.result || res, null, 2);
        }
        toast(`${act} 完成`);
        if (act === 'sync-battles' || act === 'map-roster') await loadState(true);
        else await refreshPlugins();
      } catch (e) {
        if (outEl) outEl.textContent = `错误：${e.message}`;
        toast(`执行失败：${e.message}`);
      }
    }
  });

  $('#btn-plugin-sync-master')?.addEventListener('click', async () => {
    try {
      const p = getHbrPlugin();
      const res = await api('/api/plugins/hbr-planner/sync-battles', {
        method: 'POST',
        body: JSON.stringify({ event: p?.config?.defaultEvent || undefined }),
      });
      state.battles.modes.score_attack = res.mode;
      renderBattles();
      toast('已从官方原表同步积分挑战');
    } catch (e) {
      toast(`同步失败：${e.message}`);
    }
  });

  $('#btn-plugin-toggle-score')?.addEventListener('click', () => {
    $('#bt-plugin-score-drawer')?.classList.toggle('hidden');
  });

  $('#ps-mode')?.addEventListener('change', (ev) => {
    const isEx = ev.target.value === 'ex';
    $('#ps-nobreak').checked = !isEx;
    $('#ps-nobreak').disabled = isEx;
    $('#ps-target').value = isEx ? 1800000 : 2800000;
    $('#ps-rule').value = isEx ? 'D' : 'A';
  });

  $('#btn-plugin-calc-score')?.addEventListener('click', async () => {
    const resEl = $('#ps-result');
    resEl.classList.remove('hidden');
    resEl.textContent = '计算中…';
    try {
      const p = getHbrPlugin();
      const mode = $('#ps-mode').value;
      const body = {
        event: p?.config?.defaultEvent || 108,
        mode,
        at: new Date().toISOString(),
        turn: Number($('#ps-turn').value || 7),
        rule: $('#ps-rule').value.trim() || 'none',
        noBreak: mode === 'normal' && $('#ps-nobreak').checked,
        target: Number($('#ps-target').value || 2800000),
      };
      const out = await api('/api/plugins/hbr-planner/score', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const r = out.result;
      if (r && typeof r === 'object' && r.damage !== undefined) {
        resEl.textContent = `所需最低单动伤害：${Number(r.damage).toLocaleString()}（预期得分 ${Number(r.score).toLocaleString()} / 回合倍率 ×${r.turn_factor}）`;
      } else {
        resEl.textContent = typeof r === 'string' ? r : JSON.stringify(r);
      }
    } catch (e) {
      resEl.textContent = `失败：${e.message}`;
    }
  });
}

initTheme();
initFilterChips();
bindEvents();
loadState(true);
connectLiveEvents();
