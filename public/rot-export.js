/* ============================================================
   Seraph High-DPI Long-Image PNG Exporter (Pure HTML5 Canvas)
   Zero external dependencies · Same-origin portraits · 2× Retina
   Respects current Light (緋紙) / Dark (墨夜) theme & Compact / Full view.
   ============================================================ */
(function initSeraphRotExport(global) {
  'use strict';

  const THEMES = {
    light: {
      canvas: '#F4F1EA',
      card: '#FAF8F4',
      paper: '#FFFFFF',
      recessed: '#ECE8DF',
      tableHead: '#F1ECE6',
      hairline: '#E6E0D7',
      hairlineStrong: '#D6CEC3',
      textPrimary: '#201C1B',
      textSecondary: '#5E5653',
      textTertiary: '#8D8580',
      accent: '#A3333D',
      accentSoft: '#F5E7E7',
      accentBorder: '#DFB6BA',
      gold: '#9A7230',
      goldSoft: '#F6EFE1',
      goldBorder: '#DFCFAF',
      success: '#296B56',
      successSoft: '#E6F1ED',
      warning: '#9B5A1F',
      warningSoft: '#F7ECE1',
      plum: '#6C4B8E',
      plumSoft: '#EFEBF5',
      link: '#36628E',
      linkSoft: '#E8EFF5',
      chipBg: '#F6F1EC',
      chipBorder: '#E5DBD1',
      rowAlt: '#FCFBF8',
      alertBg: '#FAF0F0',
      calloutBg: '#F7F3EC',
      frontBadgeBg: '#A3333D',
      backBadgeBg: '#47403D',
      badgeFg: '#FCFBF8',
      elemColors: {
        '火': '#B84732', '冰': '#356B94', '雷': '#9D741E',
        '光': '#9A7230', '闇': '#6C4B8E', '暗': '#6C4B8E', '無': '#756D69', '无': '#756D69',
      },
    },
    dark: {
      canvas: '#131110',
      card: '#1B1817',
      paper: '#211E1C',
      recessed: '#171413',
      tableHead: '#292422',
      hairline: '#332D2A',
      hairlineStrong: '#443C38',
      textPrimary: '#EFECE7',
      textSecondary: '#ABA39E',
      textTertiary: '#79726D',
      accent: '#E47B82',
      accentSoft: '#352223',
      accentBorder: '#5C3538',
      gold: '#DFB56B',
      goldSoft: '#332B1D',
      goldBorder: '#594A2E',
      success: '#6DC0A4',
      successSoft: '#1D322B',
      warning: '#E5A163',
      warningSoft: '#35261A',
      plum: '#B496D8',
      plumSoft: '#2C2436',
      link: '#7DB1E0',
      linkSoft: '#1E2C3A',
      chipBg: '#2B2624',
      chipBorder: '#3D3632',
      rowAlt: '#1F1C1A',
      alertBg: '#321E20',
      calloutBg: '#26221F',
      frontBadgeBg: '#E47B82',
      backBadgeBg: '#4A4340',
      badgeFg: '#171413',
      elemColors: {
        '火': '#E5806D', '冰': '#7DB1E0', '雷': '#E2BE63',
        '光': '#DFB56B', '闇': '#B496D8', '暗': '#B496D8', '無': '#9C9490', '无': '#9C9490',
      },
    },
  };

  const FONT_SANS = '"Noto Sans SC", "Noto Sans TC", "Microsoft YaHei UI", "PingFang SC", sans-serif';
  const FONT_SERIF = '"Noto Serif SC", "Noto Serif TC", "Songti SC", Georgia, serif';
  const FONT_MONO = '"IBM Plex Mono", Consolas, monospace';

  function font(size, weight = 400, family = FONT_SANS) {
    return `${weight} ${size}px ${family}`;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 1) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function wrapLines(ctx, text, maxWidth, fontStr) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    ctx.font = fontStr;
    const paragraphs = raw.split(/\r?\n/);
    const out = [];
    for (const para of paragraphs) {
      if (!para) {
        out.push('');
        continue;
      }
      let cur = '';
      for (const ch of Array.from(para)) {
        const next = cur + ch;
        if (ctx.measureText(next).width > maxWidth && cur) {
          out.push(cur);
          cur = ch;
        } else {
          cur = next;
        }
      }
      if (cur) out.push(cur);
    }
    return out;
  }

  function drawLines(ctx, lines, x, y, lineHeight, fontStr, color) {
    ctx.font = fontStr;
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    let cy = y;
    for (const line of lines) {
      ctx.fillText(line, x, cy);
      cy += lineHeight;
    }
    return cy;
  }

  function loadImageSafe(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function preloadPortraits(urls) {
    const unique = Array.from(new Set(urls.filter(Boolean)));
    const entries = await Promise.all(unique.map(async (u) => [u, await loadImageSafe(u)]));
    return new Map(entries);
  }

  function drawAvatar(ctx, img, x, y, size, radius, fallbackChar, palette) {
    ctx.save();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.clip();
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const ratio = Math.max(size / img.naturalWidth, size / img.naturalHeight);
      const dw = img.naturalWidth * ratio;
      const dh = img.naturalHeight * ratio;
      ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = palette.recessed;
      ctx.fillRect(x, y, size, size);
      ctx.font = font(Math.round(size * 0.44), 600);
      ctx.fillStyle = palette.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(fallbackChar || '?').slice(0, 1), x + size / 2, y + size / 2 + 1);
      ctx.textAlign = 'left';
    }
    ctx.restore();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.strokeStyle = palette.hairlineStrong;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawPill(ctx, text, x, y, opts) {
    const {
      fontStr = font(12, 500),
      bg,
      fg,
      border = null,
      padX = 8,
      height = 22,
      radius = 6,
    } = opts;
    ctx.font = fontStr;
    const tw = Math.ceil(ctx.measureText(text).width);
    const w = tw + padX * 2;
    fillRoundRect(ctx, x, y, w, height, radius, bg, border, 1);
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX, y + height / 2 + 0.5);
    return w;
  }

  function sanitizeFilename(name) {
    return String(name || 'rotation')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 64);
  }

  function formatNowStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /**
   * Builds a layout plan (pass 1) and renders onto a 2x Retina canvas (pass 2).
   */
  async function exportRotationPng(opts) {
    const {
      rot,
      phases,
      theme = 'light',
      isFull = false,
      modeLabel = '',
      getPhaseView,
      findStyleForSlot,
      resolveTargetInfo,
      isBasicAction,
      cleanActionForDisplay,
      formatCleanTurnLabel,
      extractEditorialCallout,
      parsePhaseTitle,
      formatRosterStatFallback,
      roleShortMap = {},
    } = opts;

    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch { /* ignore */ }
    }

    const P = THEMES[theme] || THEMES.light;
    const W = isFull ? 1360 : 1180;
    const PAD = 32;
    const INNER_W = W - PAD * 2;

    // Collect all phase views & portrait URLs
    const preparedPhases = (phases || []).map((ph, idx) => ({
      ph,
      idx,
      view: getPhaseView(ph),
    }));

    const portraitUrls = [];
    for (const { ph, view } of preparedPhases) {
      for (const ld of view.loadouts || []) {
        if (ld.portrait) portraitUrls.push(ld.portrait);
        if (ld.support?.portrait) portraitUrls.push(ld.support.portrait);
      }
      for (const r of ph.rows || []) {
        for (const sl of [r.slot1, r.slot2, r.slot3]) {
          if (!sl) continue;
          const st = findStyleForSlot(sl, view.loadouts);
          if (st?.portrait) portraitUrls.push(st.portrait);
          const tgt = !isBasicAction(sl.action) ? resolveTargetInfo(sl, view.loadouts) : null;
          if (tgt?.portrait) portraitUrls.push(tgt.portrait);
        }
      }
    }
    const imgMap = await preloadPortraits(portraitUrls);

    // Scratch measuring context
    const mCanvas = document.createElement('canvas');
    mCanvas.width = 4;
    mCanvas.height = 4;
    const mCtx = mCanvas.getContext('2d');

    // ========== PASS 1: MEASURE EVERY BLOCK ==========
    const blocks = [];
    let cursorY = PAD;

    // 1. Header Card
    {
      const cardPad = 24;
      const cw = INNER_W - cardPad * 2;
      const titleLines = wrapLines(mCtx, rot.title || '未命名行动轴', cw, font(26, 700, FONT_SERIF));
      const goalLines = rot.goal ? wrapLines(mCtx, rot.goal, cw, font(14, 500)) : [];
      const bonusLines = rot.bonusNote ? wrapLines(mCtx, `当期加成：${rot.bonusNote}`, cw - 20, font(13, 500)) : [];
      const summaryLines = rot.summary ? wrapLines(mCtx, rot.summary, cw, font(13, 400)) : [];

      let h = cardPad + 26 + 10 + titleLines.length * 36;
      if (goalLines.length) h += 6 + goalLines.length * 21;
      if (bonusLines.length) h += 12 + (bonusLines.length * 20 + 16);
      if (summaryLines.length) h += 12 + summaryLines.length * 20;
      h += cardPad;

      blocks.push({
        kind: 'header',
        y: cursorY,
        h,
        titleLines,
        goalLines,
        bonusLines,
        summaryLines,
        modeLabel,
        edition: rot.edition || '',
        densityLabel: isFull ? '详表模式' : '清爽模式',
      });
      cursorY += h + 20;
    }

    // 2. Per-Phase Cards
    for (const { ph, idx, view } of preparedPhases) {
      const cardPad = 22;
      const cw = INNER_W - cardPad * 2;
      const parsedTitle = parsePhaseTitle(ph.title || `阶段 ${idx + 1}`);
      const kpiChips = [
        ...parsedTitle.chips,
        ph.tactics ? String(ph.tactics).split('（')[0] : '',
        ph.odBudget ? `OD ${String(ph.odBudget).split('（')[0].trim()}` : '',
      ].filter(Boolean);

      let phH = cardPad + 30 + (kpiChips.length ? 30 : 0);

      // Audit summary strip
      const auditLines = ph.auditSummary
        ? wrapLines(mCtx, `验算通过：${ph.auditSummary}`, cw - 24, font(12.5, 400))
        : [];
      if (auditLines.length) phH += 12 + (auditLines.length * 19 + 18);

      // Panel Requirements
      const pr = view.panelRequirements;
      const hasPr = Boolean(pr && (pr.baseBorder || pr.effectiveBorder || pr.borderFormula || (pr.items || []).length || pr.rawText));
      let prMeasured = null;
      if (hasPr) {
        let bH = 14;
        const formulaLines = pr.borderFormula ? wrapLines(mCtx, pr.borderFormula, cw - 28, font(12.5, 400)) : [];
        if (pr.baseBorder != null || pr.effectiveBorder != null) bH += 28;
        if (formulaLines.length) bH += formulaLines.length * 19 + 4;
        const rawLines = (!pr.items?.length && pr.rawText) ? wrapLines(mCtx, pr.rawText, cw - 28, font(12.5, 400)) : [];
        if (rawLines.length) bH += rawLines.length * 19 + 4;
        const reqRows = [];
        if (pr.items?.length) {
          for (const it of pr.items) {
            const lineTxt = `${it.character || '要求'}${it.lb != null ? ` (LB${it.lb})` : ''}${it.roleTag ? ` · ${it.roleTag}` : ''}：${[it.requirement, it.detail].filter(Boolean).join(' — ')}`;
            const ls = wrapLines(mCtx, lineTxt, cw - 40, font(12.5, 400));
            reqRows.push({ status: it.status || 'pass', lines: ls });
            bH += ls.length * 19 + 6;
          }
        }
        bH += 12;
        prMeasured = { h: bH, pr, formulaLines, rawLines, reqRows };
        phH += 18 + 24 + bH;
      }

      // Loadouts Synchronized 6-Column Matrix (mirrors #roster / 全队对照!)
      const loadouts = view.loadouts || [];
      const kitLabelW = 78;
      const kitColCount = Math.max(1, loadouts.length);
      const kitColW = Math.floor((cw - kitLabelW) / kitColCount);
      const kitHeaderH = 78;
      const kitRowsMeasured = [];
      let loadoutsH = 0;

      if (loadouts.length) {
        const eqCats = [
          { key: 'booster', label: '增幅器' },
          { key: 'chip', label: '芯片' },
          { key: 'ring', label: '戒指' },
          { key: 'earring', label: '耳环' },
          { key: 'bracelet', label: '手环' },
          { key: 'necklace', label: '项链' },
          { key: 'soul', label: '专属魂' },
          { key: 'orb', label: '宝玉' },
          { key: 'charm', label: '吊饰' },
          { key: 'accessory', label: '其他装备' },
        ];
        const activeKitDefs = [
          { key: 'support', label: '支援', has: loadouts.some((ld) => Boolean(ld.support)) },
          { key: 'skills', label: '主动技能', has: true },
          { key: 'passives', label: '被动技能', has: loadouts.some((ld) => (ld.passives || []).length > 0) },
          ...eqCats.map((c) => ({
            ...c,
            isEquip: true,
            has: loadouts.some((ld) => (ld.equipment || []).some((e) => (e.category || 'accessory') === c.key)),
          })),
          { key: 'stats', label: '入场参考', has: loadouts.some((ld) => Boolean(ld.sockets || ld.statReq || ld.rosterStats?.str || ld.estimatedStats?.str)) },
          { key: 'note', label: '作用补充', has: loadouts.some((ld) => Boolean(ld.roleTag || (ld.roleSummary || []).length || (ld.gearHints || []).length)) },
        ].filter((d) => d.has);

        const cellInnerW = kitColW - 14;
        for (const rdef of activeKitDefs) {
          const cells = loadouts.map((ld) => {
            const segs = [];
            if (rdef.key === 'support') {
              if (ld.support) {
                const sn = `${ld.support.character || ld.support.label || ''}${ld.support.lb != null ? ` ${ld.support.lb}突` : ''}`;
                segs.push({ color: P.textPrimary, weight: 600, lines: wrapLines(mCtx, sn, cellInnerW, font(11.5, 600)) });
                if (ld.support.styleName) segs.push({ color: P.textSecondary, weight: 400, lines: wrapLines(mCtx, ld.support.styleName, cellInnerW, font(10.5, 400)) });
              }
            } else if (rdef.key === 'skills') {
              for (const sk of ld.skills || []) {
                const tag = sk.kind === 'orb' ? '[宝玉] ' : sk.kind === 'inherited' ? '[继承] ' : '';
                const col = sk.kind === 'orb' ? P.plum : sk.kind === 'inherited' ? P.link : P.textPrimary;
                segs.push({ color: col, weight: 600, lines: wrapLines(mCtx, `${tag}${sk.name}`, cellInnerW, font(11, 600)) });
              }
            } else if (rdef.key === 'passives') {
              for (const p of ld.passives || []) {
                segs.push({ color: P.textSecondary, weight: 500, lines: wrapLines(mCtx, `◆ ${p}`, cellInnerW, font(11, 500)) });
              }
            } else if (rdef.isEquip) {
              const items = (ld.equipment || []).filter((e) => (e.category || 'accessory') === rdef.key);
              for (const eq of items) {
                const nm = `${eq.name || eq.display}${eq.count ? ` ×${eq.count}` : ''}`;
                segs.push({ color: P.textPrimary, weight: 600, lines: wrapLines(mCtx, nm, cellInnerW, font(11.5, 600)) });
                if (eq.detail) segs.push({ color: P.textSecondary, weight: 400, lines: wrapLines(mCtx, eq.detail, cellInnerW, font(10.5, 400)) });
                if (eq.extra) segs.push({ color: P.success, weight: 600, lines: wrapLines(mCtx, eq.extra, cellInnerW, font(10.5, 600)) });
              }
            } else if (rdef.key === 'stats') {
              if (ld.sockets) segs.push({ color: P.gold, weight: 600, lines: wrapLines(mCtx, ld.sockets, cellInnerW, font(10.5, 600)) });
              if (ld.statReq) segs.push({ color: P.accent, weight: 600, lines: wrapLines(mCtx, ld.statReq, cellInnerW, font(10.5, 600)) });
              const st = ld.rosterStats?.str ? ld.rosterStats : (ld.estimatedStats?.str ? ld.estimatedStats : null);
              if (st) {
                const line1 = [st.str ? `力${st.str}` : '', st.dex ? `巧${st.dex}` : '', st.vit ? `体${st.vit}` : ''].filter(Boolean).join(' ');
                const line2 = [st.spr ? `精${st.spr}` : '', st.int ? `智${st.int}` : '', st.lck ? `运${st.lck}` : ''].filter(Boolean).join(' ');
                if (line1) segs.push({ color: P.textSecondary, weight: 500, lines: [line1] });
                if (line2) segs.push({ color: P.textSecondary, weight: 500, lines: [line2] });
              }
            } else if (rdef.key === 'note') {
              const rTxt = [ld.roleTag, ...(ld.roleSummary || [])].filter(Boolean).join('：');
              if (rTxt) segs.push({ color: P.textPrimary, weight: 500, lines: wrapLines(mCtx, rTxt, cellInnerW, font(10.5, 500)) });
              if ((ld.gearHints || []).length) segs.push({ color: P.textTertiary, weight: 400, lines: wrapLines(mCtx, ld.gearHints.join('；'), cellInnerW, font(10.5, 400)) });
            }
            let ch = 12;
            for (const s of segs) ch += s.lines.length * 15 + 2;
            return { segs, h: Math.max(30, ch) };
          });
          const rowH = Math.max(32, ...cells.map((c) => c.h));
          kitRowsMeasured.push({ label: rdef.label, key: rdef.key, cells, h: rowH });
          loadoutsH += rowH;
        }
        loadoutsH += kitHeaderH;
        phH += 18 + 26 + loadoutsH;
      }

      // General gear notes
      const generalNotes = view.generalGearNotes || [];
      const genLinesList = generalNotes.map((g) => wrapLines(mCtx, `• ${g}`, cw - 24, font(12, 400)));
      let genH = 0;
      if (genLinesList.length) {
        genH = 32 + genLinesList.reduce((acc, ls) => acc + ls.length * 18 + 4, 0) + 10;
        phH += 12 + genH;
      }

      // Turn-by-turn Table
      const colTurnW = 108;
      const colStatusW = isFull ? 320 : 0;
      const colSlotW = Math.floor((cw - colTurnW - colStatusW) / 3);
      const tableHeaderH = 38;
      const measuredRows = [];
      let tableBodyH = 0;

      for (const r of ph.rows || []) {
        const { text: turnLabel, isAccent } = formatCleanTurnLabel(r.turn, r.badge);
        const turnLines = wrapLines(mCtx, turnLabel, colTurnW - 20, font(13, 700));

        const slotsMeasured = [r.slot1, r.slot2, r.slot3].map((sl) => {
          if (!sl) return { empty: true, h: 42 };
          const st = findStyleForSlot(sl, view.loadouts);
          const charLabel = sl.char || st?.character || '';
          const rawAction = String(sl.action || '');
          const basic = isBasicAction(rawAction);
          const actLabel = isFull ? rawAction : cleanActionForDisplay(rawAction);
          const costStr = !basic && sl.cost != null && String(sl.cost).trim() !== ''
            ? (typeof sl.cost === 'number' ? `${sl.cost} SP` : String(sl.cost))
            : '';
          const targetInfo = basic ? null : resolveTargetInfo(sl, view.loadouts);
          const elem = st?.elements?.[0] || '無';
          const textW = colSlotW - 18 - 32 - 10; // cell pad + avatar + gap

          const headText = `${charLabel}${costStr ? `  [${costStr}]` : ''}`;
          const actWithTarget = `${actLabel}${targetInfo ? ` → ${targetInfo.label}` : ''}`;
          const actLines = wrapLines(mCtx, actWithTarget, textW, font(13, basic ? 400 : 600));
          const noteLines = (isFull && sl.note) ? wrapLines(mCtx, sl.note, textW, font(11.5, 400)) : [];

          let sh = 12 + 18 + actLines.length * 18 + (noteLines.length ? 3 + noteLines.length * 16 : 0) + 10;
          if (sh < 52) sh = 52;
          return {
            empty: false,
            portrait: st?.portrait || null,
            charLabel,
            basic,
            elem,
            headText,
            costStr,
            isFree: /^0\s*SP/i.test(costStr),
            actLabel,
            targetLabel: targetInfo?.label || '',
            actLines,
            noteLines,
            h: sh,
          };
        });

        let statusLines = [];
        let statusH = 0;
        if (isFull) {
          const sw = colStatusW - 20;
          const pushS = (txt, color, weight = 400) => {
            if (!txt) return;
            const ls = wrapLines(mCtx, txt, sw, font(11.5, weight));
            statusLines.push({ color, weight, lines: ls });
            statusH += ls.length * 16.5 + 3;
          };
          if (r.alert) pushS(`! ${r.alert}`, P.accent, 600);
          if (r.zeroTurn) pushS(r.zeroTurn, P.plum, 500);
          if (r.extraTurn) pushS(r.extraTurn, P.plum, 500);
          if (r.odDr) pushS(r.odDr, P.gold, 500);
          if (r.shield) pushS(r.shield, P.success, 500);
          if (r.enemy) pushS(r.enemy, P.textSecondary, 400);
          if (r.spAfter) pushS(`SP：${r.spAfter}`, P.textTertiary, 400);
          statusH += 16;
        }

        const mainH = Math.max(
          52,
          turnLines.length * 18 + 22,
          ...slotsMeasured.map((s) => s.h),
          statusH,
        );

        // Compact mode sub-rows (alerts & editorial callouts)
        const subRows = [];
        if (!isFull) {
          const alertText = r.alert ? String(r.alert).trim() : '';
          const callout = extractEditorialCallout(r);
          if (alertText) {
            const ls = wrapLines(mCtx, `!  ${alertText}`, cw - 28, font(12, 600));
            subRows.push({ isAlert: true, lines: ls, h: ls.length * 18 + 12 });
          }
          if (callout && callout !== alertText) {
            const ls = wrapLines(mCtx, `↳  ${callout}`, cw - 28, font(12, 500));
            subRows.push({ isAlert: false, lines: ls, h: ls.length * 18 + 12 });
          }
        }

        const totalRowH = mainH + subRows.reduce((a, s) => a + s.h, 0);
        measuredRows.push({
          turnLabel,
          isAccent,
          turnLines,
          slotsMeasured,
          statusLines,
          mainH,
          subRows,
          totalRowH,
        });
        tableBodyH += totalRowH;
      }

      const tableH = tableHeaderH + tableBodyH;
      phH += 18 + 26 + tableH + cardPad;

      blocks.push({
        kind: 'phase',
        y: cursorY,
        h: phH,
        title: parsedTitle.main,
        kpiChips,
        auditLines,
        prMeasured,
        loadouts,
        kitLabelW,
        kitColW,
        kitHeaderH,
        kitRowsMeasured,
        loadoutsH,
        genLinesList,
        genH,
        colTurnW,
        colSlotW,
        colStatusW,
        tableHeaderH,
        tableH,
        measuredRows,
        rowCount: (ph.rows || []).length,
      });
      cursorY += phH + 20;
    }

    const FOOTER_H = 38;
    const TOTAL_H = cursorY + FOOTER_H;

    // Choose 2x Retina scale, gracefully clamping only for ultra-long exports (> 16000px logical)
    const maxCanvasPx = 32000;
    const scale = Math.min(2, maxCanvasPx / Math.max(W, TOTAL_H));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(TOTAL_H * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // ========== PASS 2: DRAW ==========
    ctx.fillStyle = P.canvas;
    ctx.fillRect(0, 0, W, TOTAL_H);

    for (const blk of blocks) {
      if (blk.kind === 'header') {
        fillRoundRect(ctx, PAD, blk.y, INNER_W, blk.h, 14, P.card, P.hairline, 1);
        // Crimson top accent bar
        fillRoundRect(ctx, PAD + 1, blk.y + 1, INNER_W - 2, 4, 2, P.accent);

        let y = blk.y + 24;
        let px = PAD + 24;
        if (blk.modeLabel) {
          px += drawPill(ctx, blk.modeLabel, px, y, {
            fontStr: font(12, 600),
            bg: P.accentSoft,
            fg: P.accent,
            border: P.accentBorder,
            height: 24,
          }) + 8;
        }
        if (blk.edition) {
          px += drawPill(ctx, blk.edition, px, y, {
            fontStr: font(12, 500),
            bg: P.goldSoft,
            fg: P.gold,
            border: P.goldBorder,
            height: 24,
          }) + 8;
        }
        drawPill(ctx, blk.densityLabel, px, y, {
          fontStr: font(11.5, 500),
          bg: P.recessed,
          fg: P.textSecondary,
          height: 24,
        });
        y += 34;

        y = drawLines(ctx, blk.titleLines, PAD + 24, y, 36, font(26, 700, FONT_SERIF), P.textPrimary);
        if (blk.goalLines.length) {
          y += 6;
          y = drawLines(ctx, blk.goalLines, PAD + 24, y, 21, font(14, 500), P.accent);
        }
        if (blk.bonusLines.length) {
          y += 12;
          const bh = blk.bonusLines.length * 20 + 16;
          fillRoundRect(ctx, PAD + 24, y, INNER_W - 48, bh, 8, P.goldSoft, P.goldBorder, 1);
          drawLines(ctx, blk.bonusLines, PAD + 34, y + 8, 20, font(13, 500), P.gold);
          y += bh;
        }
        if (blk.summaryLines.length) {
          y += 12;
          drawLines(ctx, blk.summaryLines, PAD + 24, y, 20, font(13, 400), P.textSecondary);
        }
      } else if (blk.kind === 'phase') {
        fillRoundRect(ctx, PAD, blk.y, INNER_W, blk.h, 14, P.card, P.hairline, 1);
        const x0 = PAD + 22;
        const cw = INNER_W - 44;
        let y = blk.y + 22;

        // Phase title
        ctx.font = font(18, 700, FONT_SERIF);
        ctx.fillStyle = P.textPrimary;
        ctx.textBaseline = 'top';
        ctx.fillText(blk.title, x0, y);
        y += 30;

        // KPI Chips
        if (blk.kpiChips.length) {
          let kx = x0;
          for (const chip of blk.kpiChips) {
            const isOd = /^OD\s/.test(chip);
            kx += drawPill(ctx, chip, kx, y, {
              fontStr: font(11.5, 500),
              bg: isOd ? P.plumSoft : P.recessed,
              fg: isOd ? P.plum : P.textSecondary,
              height: 22,
              radius: 6,
            }) + 6;
          }
          y += 30;
        }

        // Audit summary
        if (blk.auditLines.length) {
          y += 12;
          const ah = blk.auditLines.length * 19 + 18;
          fillRoundRect(ctx, x0, y, cw, ah, 8, P.successSoft, P.hairline, 1);
          drawLines(ctx, blk.auditLines, x0 + 12, y + 9, 19, font(12.5, 400), P.success);
          y += ah;
        }

        // Panel Requirements
        if (blk.prMeasured) {
          y += 18;
          ctx.font = font(14, 700);
          ctx.fillStyle = P.textPrimary;
          ctx.textBaseline = 'top';
          ctx.fillText('属性面板要求', x0, y);
          y += 24;

          const pm = blk.prMeasured;
          fillRoundRect(ctx, x0, y, cw, pm.h, 10, P.paper, P.hairline, 1);
          let py = y + 12;
          if (pm.pr.baseBorder != null || pm.pr.effectiveBorder != null) {
            let bx = x0 + 14;
            if (pm.pr.baseBorder != null) {
              bx += drawPill(ctx, `基础 Border ${pm.pr.baseBorder}`, bx, py, {
                fontStr: font(12, 600, FONT_MONO),
                bg: P.recessed,
                fg: P.textPrimary,
                height: 22,
              }) + 8;
            }
            if (pm.pr.effectiveBorder != null) {
              drawPill(ctx, `有效 Border ${pm.pr.effectiveBorder}`, bx, py, {
                fontStr: font(12, 600, FONT_MONO),
                bg: P.accentSoft,
                fg: P.accent,
                border: P.accentBorder,
                height: 22,
              });
            }
            py += 28;
          }
          if (pm.formulaLines.length) {
            py = drawLines(ctx, pm.formulaLines, x0 + 14, py, 19, font(12.5, 400), P.textSecondary) + 4;
          }
          if (pm.rawLines.length) {
            py = drawLines(ctx, pm.rawLines, x0 + 14, py, 19, font(12.5, 400), P.textSecondary) + 4;
          }
          for (const rr of pm.reqRows) {
            const dotColor = rr.status === 'upgrade' ? P.warning : rr.status === 'floor' ? P.link : P.success;
            ctx.fillStyle = dotColor;
            ctx.beginPath();
            ctx.arc(x0 + 18, py + 9, 3.5, 0, Math.PI * 2);
            ctx.fill();
            py = drawLines(ctx, rr.lines, x0 + 28, py, 19, font(12.5, 400), P.textPrimary) + 6;
          }
          y += pm.h;
        }

        // Loadouts 6-Column Synchronized Matrix
        if (blk.kitRowsMeasured.length && blk.loadouts.length) {
          y += 18;
          ctx.font = font(14, 700);
          ctx.fillStyle = P.textPrimary;
          ctx.textBaseline = 'top';
          ctx.fillText('出战阵容与装备配置（全队对照）', x0, y);
          y += 26;

          const places = ['前左', '前中', '前右', '后左', '后中', '后右'];
          fillRoundRect(ctx, x0, y, cw, blk.loadoutsH, 10, P.paper, P.hairlineStrong, 1);
          ctx.save();
          roundRectPath(ctx, x0, y, cw, blk.loadoutsH, 10);
          ctx.clip();

          // Left label column background
          ctx.fillStyle = P.tableHead;
          ctx.fillRect(x0, y, blk.kitLabelW, blk.loadoutsH);

          // Corner header
          ctx.font = font(12, 700);
          ctx.fillStyle = P.textSecondary;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('部位', x0 + blk.kitLabelW / 2, y + blk.kitHeaderH / 2);
          ctx.textAlign = 'left';

          // Combatant headers
          blk.loadouts.forEach((ld, mIdx) => {
            const cx = x0 + blk.kitLabelW + mIdx * blk.kitColW;
            const isFront = (ld.slot || (mIdx + 1)) <= 3;
            const isFirstRear = !isFront && mIdx > 0 && ((blk.loadouts[mIdx - 1].slot || mIdx) <= 3);
            const placeTxt = places[(ld.slot || (mIdx + 1)) - 1] || `${isFront ? '前' : '后'}${mIdx + 1}`;

            // Top vanguard/rear strip
            ctx.fillStyle = isFront ? P.accentSoft : P.linkSoft;
            ctx.fillRect(cx, y, blk.kitColW, 22);
            ctx.font = font(11, 700);
            ctx.fillStyle = isFront ? P.accent : P.link;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(placeTxt, cx + blk.kitColW / 2, y + 11.5);
            ctx.textAlign = 'left';

            // Avatar + Character + LB + Style
            drawAvatar(ctx, imgMap.get(ld.portrait), cx + 8, y + 30, 36, 18, ld.character, P);
            const tx = cx + 50;
            ctx.font = font(12.5, 700);
            ctx.fillStyle = P.textPrimary;
            ctx.textBaseline = 'top';
            ctx.fillText(ld.character || '', tx, y + 30);
            if (ld.lb != null) {
              const nw = ctx.measureText(ld.character || '').width;
              ctx.font = font(10.5, 700, FONT_MONO);
              ctx.fillStyle = P.accent;
              ctx.fillText(`${ld.lb}突`, tx + nw + 4, y + 32);
            }
            const styleLs = wrapLines(ctx, ld.styleName || '—', blk.kitColW - 56, font(10.5, 400));
            drawLines(ctx, styleLs.slice(0, 2), tx, y + 48, 13.5, font(10.5, 400), P.textSecondary);

            // Column separator
            ctx.strokeStyle = isFirstRear ? P.hairlineStrong : P.hairline;
            ctx.lineWidth = isFirstRear ? 2 : 1;
            ctx.beginPath();
            ctx.moveTo(cx + 0.5, y);
            ctx.lineTo(cx + 0.5, y + blk.loadoutsH);
            ctx.stroke();
          });

          // Horizontal rows
          let ky = y + blk.kitHeaderH;
          for (const kr of blk.kitRowsMeasured) {
            if (kr.key === 'support' || kr.key === 'stats') {
              ctx.fillStyle = kr.key === 'stats' ? P.tableHead : P.card;
              ctx.fillRect(x0 + blk.kitLabelW, ky, cw - blk.kitLabelW, kr.h);
            }
            ctx.strokeStyle = P.hairline;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0, ky + 0.5);
            ctx.lineTo(x0 + cw, ky + 0.5);
            ctx.stroke();

            // Row label
            ctx.font = font(11.5, 600);
            ctx.fillStyle = P.textSecondary;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(kr.label, x0 + blk.kitLabelW / 2, ky + kr.h / 2);
            ctx.textAlign = 'left';

            kr.cells.forEach((cell, ci) => {
              const cx = x0 + blk.kitLabelW + ci * blk.kitColW;
              if (!cell.segs.length) {
                ctx.font = font(11.5, 400);
                ctx.fillStyle = P.textTertiary;
                ctx.textBaseline = 'middle';
                ctx.fillText('—', cx + 10, ky + kr.h / 2);
                return;
              }
              let cy = ky + 6;
              for (const seg of cell.segs) {
                cy = drawLines(ctx, seg.lines, cx + 8, cy, 15, font(11, seg.weight), seg.color) + 2;
              }
            });
            ky += kr.h;
          }

          ctx.restore();
          roundRectPath(ctx, x0, y, cw, blk.loadoutsH, 10);
          ctx.strokeStyle = P.hairlineStrong;
          ctx.lineWidth = 1;
          ctx.stroke();
          y += blk.loadoutsH;
        }

        // General gear notes
        if (blk.genLinesList.length) {
          y += 12;
          fillRoundRect(ctx, x0, y, cw, blk.genH, 10, P.recessed, P.hairline, 1);
          ctx.font = font(12.5, 700);
          ctx.fillStyle = P.textPrimary;
          ctx.textBaseline = 'top';
          ctx.fillText('重点机制与全队配装提示', x0 + 12, y + 10);
          let gy = y + 32;
          for (const ls of blk.genLinesList) {
            gy = drawLines(ctx, ls, x0 + 12, gy, 18, font(12, 400), P.textSecondary) + 4;
          }
          y += blk.genH;
        }

        // Turn-by-Turn Action Table
        y += 18;
        ctx.font = font(14, 700);
        ctx.fillStyle = P.textPrimary;
        ctx.textBaseline = 'top';
        ctx.fillText(`逐回合行动轴（${blk.rowCount} 步）`, x0, y);
        y += 26;

        // Table outer box
        fillRoundRect(ctx, x0, y, cw, blk.tableH, 10, P.paper, P.hairlineStrong, 1);

        // Table header
        ctx.save();
        roundRectPath(ctx, x0, y, cw, blk.tableH, 10);
        ctx.clip();

        ctx.fillStyle = P.tableHead;
        ctx.fillRect(x0, y, cw, blk.tableHeaderH);

        const colXs = [
          x0,
          x0 + blk.colTurnW,
          x0 + blk.colTurnW + blk.colSlotW,
          x0 + blk.colTurnW + blk.colSlotW * 2,
          x0 + blk.colTurnW + blk.colSlotW * 3,
        ];
        const colHeaders = ['回合', '前左 (1)', '前中 (2)', '前右 (3)'];
        if (isFull) colHeaders.push('账本 · 敌方动向');

        ctx.font = font(12.5, 700);
        ctx.fillStyle = P.textSecondary;
        ctx.textBaseline = 'middle';
        colHeaders.forEach((hText, ci) => {
          ctx.fillText(hText, colXs[ci] + 12, y + blk.tableHeaderH / 2 + 0.5);
        });

        let ry = y + blk.tableHeaderH;
        blk.measuredRows.forEach((mr, rIdx) => {
          // Alternating subtle tint
          if (rIdx % 2 === 1) {
            ctx.fillStyle = P.rowAlt;
            ctx.fillRect(x0, ry, cw, mr.mainH);
          }
          // Top divider
          ctx.strokeStyle = P.hairline;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0, ry + 0.5);
          ctx.lineTo(x0 + cw, ry + 0.5);
          ctx.stroke();

          // Column vertical dividers inside main row
          for (let ci = 1; ci < colHeaders.length; ci++) {
            ctx.beginPath();
            ctx.moveTo(colXs[ci] + 0.5, ry);
            ctx.lineTo(colXs[ci] + 0.5, ry + mr.mainH);
            ctx.stroke();
          }

          // Turn cell
          drawLines(
            ctx,
            mr.turnLines,
            colXs[0] + 12,
            ry + 14,
            18,
            font(13, 700),
            mr.isAccent ? P.accent : P.textPrimary,
          );

          // 3 Slot cells
          mr.slotsMeasured.forEach((sm, si) => {
            const sx = colXs[si + 1];
            if (sm.empty) {
              ctx.font = font(13, 400);
              ctx.fillStyle = P.textTertiary;
              ctx.textBaseline = 'middle';
              ctx.fillText('—', sx + 14, ry + mr.mainH / 2);
              return;
            }
            const avX = sx + 10;
            const avY = ry + 10;
            drawAvatar(ctx, imgMap.get(sm.portrait), avX, avY, 32, 16, sm.charLabel, P);

            const tx = avX + 40;
            let ty = ry + 10;

            // Character name + SP cost pill
            ctx.font = font(12, 600);
            ctx.fillStyle = P.textSecondary;
            ctx.textBaseline = 'top';
            ctx.fillText(sm.charLabel, tx, ty);
            if (sm.costStr) {
              const nameW = ctx.measureText(sm.charLabel).width;
              drawPill(ctx, sm.costStr, tx + nameW + 6, ty - 2, {
                fontStr: font(10.5, 600, FONT_MONO),
                bg: sm.isFree ? P.successSoft : P.chipBg,
                fg: sm.isFree ? P.success : P.textSecondary,
                border: sm.isFree ? null : P.chipBorder,
                padX: 5,
                height: 17,
                radius: 4,
              });
            }
            ty += 18;

            // Element dot + action text (+ target)
            if (!sm.basic) {
              const dotCol = P.elemColors[sm.elem] || P.textTertiary;
              ctx.fillStyle = dotCol;
              ctx.beginPath();
              ctx.arc(tx + 4, ty + 8, 3.5, 0, Math.PI * 2);
              ctx.fill();
              ty = drawLines(ctx, sm.actLines, tx + 12, ty, 18, font(13, 600), P.textPrimary);
            } else {
              ty = drawLines(ctx, sm.actLines, tx, ty, 18, font(12.5, 400), P.textTertiary);
            }

            if (sm.noteLines.length) {
              ty += 3;
              drawLines(ctx, sm.noteLines, tx, ty, 16, font(11.5, 400), P.textTertiary);
            }
          });

          // Full mode status column
          if (isFull) {
            let sy = ry + 10;
            const stX = colXs[4] + 10;
            for (const seg of mr.statusLines) {
              sy = drawLines(ctx, seg.lines, stX, sy, 16.5, font(11.5, seg.weight), seg.color) + 3;
            }
          }

          ry += mr.mainH;

          // Compact mode sub-rows
          for (const sr of mr.subRows) {
            ctx.fillStyle = sr.isAlert ? P.alertBg : P.calloutBg;
            ctx.fillRect(x0, ry, cw, sr.h);
            ctx.strokeStyle = P.hairline;
            ctx.beginPath();
            ctx.moveTo(x0, ry + 0.5);
            ctx.lineTo(x0 + cw, ry + 0.5);
            ctx.stroke();
            drawLines(
              ctx,
              sr.lines,
              x0 + 14,
              ry + 6,
              18,
              font(12, sr.isAlert ? 600 : 500),
              sr.isAlert ? P.accent : P.textSecondary,
            );
            ry += sr.h;
          }
        });

        ctx.restore();
        // Re-stroke rounded outer border cleanly
        roundRectPath(ctx, x0, y, cw, blk.tableH, 10);
        ctx.strokeStyle = P.hairlineStrong;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Footer watermark
    ctx.font = font(11.5, 400, FONT_MONO);
    ctx.fillStyle = P.textTertiary;
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `SERAPH 炽天使指挥室 · ${formatNowStamp()} · ${isFull ? '详表' : '清爽'} (${Math.round(scale * 100)}%)`,
      PAD + 4,
      TOTAL_H - FOOTER_H / 2,
    );

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas 导出 PNG 失败'))), 'image/png');
    });

    const filename = `seraph-${sanitizeFilename(rot.title)}-${isFull ? 'full' : 'compact'}.png`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    return { filename, width: canvas.width, height: canvas.height };
  }

  global.SeraphRotExport = { exportRotationPng };
})(window);
