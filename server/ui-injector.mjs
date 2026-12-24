/**
 * 原生 Settings 页面「简体中文与热更新」区块 + 按需浮现顶栏恢复胶囊注入脚本生成器 (`ui-injector.mjs`)。
 * - 所有挂载节点均标记 `data-ag-localization-skip="true"`，防止汉化引擎误改自身文案与符号。
 * - 通信走 CDP `Runtime.addBinding({ name: '__agyZhKitBridge' })` 内存直连，零 HTTP/TCP 端口暴露。
 */

export function buildInjectedUiScript(bundleVersion, initialState) {
  return `(${injectedClient.toString()})(${JSON.stringify(bundleVersion)}, ${JSON.stringify(initialState)})`;
}

function injectedClient(bundleVersion, initialState) {
  try {
    const SECTION_ID = 'agy-zh-kit-settings-section';
    const CAPSULE_ID = 'ag-zh-kit-restore-capsule';
    const STYLE_ID = 'agy-zh-kit-inline-style';

    if (window.__AGYZhKitState?.version === bundleVersion && !window.__AGYZhKitState.disposed) {
      window.__AGYZhKitUpdate?.(initialState);
      return { mounted: true, reused: true };
    }
    window.__AGYZhKitDispose?.();

    const state = {
      version: bundleVersion,
      data: initialState || {},
      capsuleDismissed: false,
      restoreConfirmUntil: 0,
      restoreConfirmTimer: null,
      queue: [],
      disposed: false,
      observer: null,
      rafPending: false,
    };
    window.__AGYZhKitState = state;

    function sendAction(action, payload = {}) {
      const msg = JSON.stringify({
        action,
        payload,
        ts: Date.now(),
        seq: Math.random().toString(36).slice(2, 9),
      });
      state.queue.push(msg);
      if (state.queue.length > 20) state.queue.shift();
      if (typeof window.__agyZhKitBridge === 'function') {
        try {
          window.__agyZhKitBridge(msg);
        } catch {
          // 队列兜底确保不丢指令
        }
      }
    }

    window.__AGYZhKitDrainQueue = () => {
      const copy = state.queue.slice();
      state.queue.length = 0;
      return copy;
    };

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = `
        @keyframes agyZhSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        #${SECTION_ID} .agy-zh-btn {
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          height: 28px; padding: 0 11px; border-radius: 8px; font-size: 12px; font-weight: 500;
          line-height: 1; white-space: nowrap; cursor: pointer; user-select: none;
          border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
          background: transparent; color: var(--foreground, inherit);
          transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
        }
        #${SECTION_ID} .agy-zh-btn:not(.agy-zh-btn-primary):not(.agy-zh-btn-danger):hover:not(:disabled) {
          background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
          border-color: color-mix(in srgb, currentColor 24%, transparent);
        }
        #${SECTION_ID} .agy-zh-btn:disabled { opacity: 0.55; cursor: default; }
        #${SECTION_ID} .agy-zh-btn.agy-zh-btn-primary {
          background-color: #2563eb;
          background-image: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%);
          color: #ffffff !important;
          font-weight: 600;
          border: 1px solid #1d4ed8;
          box-shadow: 0 1px 2px rgb(37 99 235 / 0.22), inset 0 1px 0 rgb(255 255 255 / 0.18);
          transition: background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 100ms ease;
        }
        #${SECTION_ID} .agy-zh-btn.agy-zh-btn-primary:hover:not(:disabled) {
          background-color: #1d4ed8;
          background-image: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%);
          color: #ffffff !important;
          border-color: #1e40af;
          box-shadow: 0 3px 10px rgb(37 99 235 / 0.36), inset 0 1px 0 rgb(255 255 255 / 0.22);
          transform: translateY(-0.5px);
        }
        #${SECTION_ID} .agy-zh-btn.agy-zh-btn-primary:active:not(:disabled) {
          background-color: #1e40af;
          background-image: none;
          color: #ffffff !important;
          border-color: #1e3a8a;
          box-shadow: 0 1px 2px rgb(30 64 175 / 0.28);
          transform: translateY(0.5px);
        }
        #${SECTION_ID} .agy-zh-btn.agy-zh-btn-danger {
          color: #dc2626;
          border-color: color-mix(in srgb, #dc2626 42%, transparent);
          background-color: color-mix(in srgb, #dc2626 8%, transparent);
        }
        #${SECTION_ID} .agy-zh-btn.agy-zh-btn-danger:hover:not(:disabled) {
          background-color: #dc2626;
          color: #ffffff !important;
          border-color: #b91c1c;
          box-shadow: 0 2px 8px rgb(220 38 38 / 0.30);
        }
        #${SECTION_ID} .agy-zh-badge {
          display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px;
          font-size: 11px; font-weight: 600; line-height: 1.35; white-space: nowrap;
        }
        #${SECTION_ID} .agy-zh-badge-ok {
          color: #059669; background: color-mix(in srgb, #10b981 14%, transparent);
        }
        #${SECTION_ID} .agy-zh-badge-warn {
          color: #d97706; background: color-mix(in srgb, #f59e0b 16%, transparent);
        }
        #${SECTION_ID} .agy-zh-badge-info {
          color: #2563eb; background: color-mix(in srgb, #3b82f6 14%, transparent);
        }
        #${SECTION_ID} .agy-zh-seg {
          display: inline-flex; align-items: center; padding: 2px; border-radius: 9px;
          background: var(--secondary, color-mix(in srgb, currentColor 7%, transparent));
          border: 1px solid var(--border, color-mix(in srgb, currentColor 12%, transparent));
          gap: 2px; flex-shrink: 0;
        }
        #${SECTION_ID} .agy-zh-seg-btn {
          height: 24px; padding: 0 9px; border: none; border-radius: 7px; font-size: 11.5px;
          font-weight: 500; cursor: pointer; background: transparent; white-space: nowrap;
          color: var(--muted-foreground, color-mix(in srgb, currentColor 65%, transparent));
          transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
        }
        #${SECTION_ID} .agy-zh-seg-btn.is-active {
          background: var(--background, #ffffff); color: var(--foreground, inherit);
          box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
        }
        #${SECTION_ID} .agy-zh-spin { animation: agyZhSpin 0.9s linear infinite; display: inline-block; }
        #${SECTION_ID} .agy-zh-meta {
          font-size: 12px; color: var(--muted-foreground, color-mix(in srgb, currentColor 65%, transparent));
          line-height: 1.5;
        }
        #${SECTION_ID} .agy-zh-actions {
          display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; flex-shrink: 0;
        }
        #${SECTION_ID} .agy-zh-row {
          padding: 10px 12px; width: 100%; display: flex; justify-content: space-between;
          gap: 14px; align-items: center; box-sizing: border-box;
        }
        #${SECTION_ID} .agy-zh-switch {
          position: relative; display: inline-flex; align-items: center; border-radius: 999px;
          height: 24px; width: 44px; flex-shrink: 0; border: none; padding: 0; cursor: pointer;
          transition: background-color 180ms ease;
        }
        #${SECTION_ID} .agy-zh-switch-thumb {
          display: inline-block; width: 16px; height: 16px; border-radius: 999px; background: #ffffff;
          box-shadow: 0 1px 2px rgb(0 0 0 / 0.22); transition: transform 180ms ease;
        }
        @media (prefers-color-scheme: dark) {
          #${SECTION_ID} .agy-zh-badge-ok { color: #34d399; }
          #${SECTION_ID} .agy-zh-badge-warn { color: #fbbf24; }
          #${SECTION_ID} .agy-zh-badge-info { color: #60a5fa; }
          #${SECTION_ID} .agy-zh-btn.agy-zh-btn-danger { color: #f87171; border-color: color-mix(in srgb, #f87171 42%, transparent); }
          #${SECTION_ID} .agy-zh-btn.agy-zh-btn-danger:hover:not(:disabled) { background-color: #dc2626; color: #ffffff !important; border-color: #b91c1c; }
        }
      `;
      (document.head || document.documentElement).appendChild(st);
    }

    function escapeHtml(text) {
      return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function buildSectionElement() {
      const wrap = document.createElement('div');
      wrap.id = SECTION_ID;
      wrap.className = 'space-y-2';
      wrap.setAttribute('data-ag-localization-skip', 'true');
      wrap.innerHTML = `
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5">
              <h3 class="m-0 font-medium">简体中文与热更新</h3>
              <span class="agy-zh-meta" data-role="plugin-ver">AGY ZH Kit</span>
            </div>
          </div>
        </div>
        <div>
          <div class="agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border">
            <div class="agy-zh-row">
              <div class="min-w-0 flex-1 flex flex-col gap-1">
                <div class="flex min-w-0 items-center gap-2 flex-wrap">
                  <span class="min-w-0 font-medium" style="font-size:13px;">界面汉化状态</span>
                  <span class="agy-zh-badge agy-zh-badge-info" data-role="status-badge">检测中</span>
                </div>
                <span class="agy-zh-meta" data-role="status-desc">正在探测当前客户端版本与汉化包状态...</span>
              </div>
              <div class="agy-zh-actions">
                <button type="button" class="agy-zh-btn" data-action="repatch">一键重汉化并重启</button>
                <button type="button" class="agy-zh-btn" data-action="check-upstream">检查新词典</button>
                <button type="button" class="agy-zh-btn" data-action="restore">还原英文</button>
              </div>
            </div>
            <div class="agy-zh-row">
              <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                <span class="min-w-0" style="font-size:13px;">官方更新后自动恢复引导</span>
                <span class="agy-zh-meta">客户端更新覆盖汉化或丢失调试端口时，后台自动预构建并引导 1 秒恢复中文与顶栏胶囊。</span>
              </div>
              <div class="agy-zh-seg" role="group" aria-label="更新后自动恢复方式">
                <button type="button" class="agy-zh-seg-btn" data-mode="prompt">一键确认</button>
                <button type="button" class="agy-zh-seg-btn" data-mode="auto">全自动重启</button>
                <button type="button" class="agy-zh-seg-btn" data-mode="manual">仅手动</button>
              </div>
            </div>
            <div class="agy-zh-row" data-role="maintainer-row" hidden>
              <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                <span class="min-w-0" style="font-size:13px;">重汉化后自动同步至 GitHub</span>
                <span class="agy-zh-meta">构建校验通过后自动执行 Zero-PII 隐私扫描，更新仓库记录与 Release。</span>
              </div>
              <div class="agy-zh-actions">
                <button type="button" class="agy-zh-btn" data-action="sync-github">立即同步</button>
                <button type="button" class="agy-zh-switch" role="switch" aria-checked="true" data-action="toggle-sync">
                  <span class="agy-zh-switch-thumb"></span>
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

      wrap.addEventListener('click', (event) => {
        const btn = event.target.closest('button');
        if (!btn || btn.disabled) return;
        const action = btn.getAttribute('data-action');
        const mode = btn.getAttribute('data-mode');
        if (mode) {
          sendAction('set_auto_mode', { mode });
          return;
        }
        if (action === 'repatch') {
          sendAction('repatch_and_relaunch');
          return;
        }
        if (action === 'check-upstream') {
          sendAction('check_upstream');
          return;
        }
        if (action === 'restore') {
          const now = Date.now();
          if (state.restoreConfirmUntil > now) {
            state.restoreConfirmUntil = 0;
            clearTimeout(state.restoreConfirmTimer);
            renderSection(wrap);
            sendAction('restore_english');
          } else {
            state.restoreConfirmUntil = now + 3500;
            clearTimeout(state.restoreConfirmTimer);
            state.restoreConfirmTimer = setTimeout(() => {
              state.restoreConfirmUntil = 0;
              const sec = document.getElementById(SECTION_ID);
              if (sec) renderSection(sec);
            }, 3600);
            renderSection(wrap);
          }
          return;
        }
        if (action === 'sync-github') {
          sendAction('sync_github_now');
          return;
        }
        if (action === 'toggle-sync') {
          sendAction('set_auto_sync_github', { enabled: !state.data.autoSyncGithub });
        }
      });

      return wrap;
    }

    function renderSection(sec) {
      const d = state.data || {};
      const q = (role) => sec.querySelector(`[data-role="${role}"]`);
      const badge = q('status-badge');
      const desc = q('status-desc');
      const verLabel = q('plugin-ver');
      const repatchBtn = sec.querySelector('[data-action="repatch"]');
      const checkBtn = sec.querySelector('[data-action="check-upstream"]');
      const restoreBtn = sec.querySelector('[data-action="restore"]');
      const maintRow = q('maintainer-row');
      const syncBtn = sec.querySelector('[data-action="sync-github"]');
      const syncSwitch = sec.querySelector('[data-action="toggle-sync"]');

      if (verLabel) verLabel.textContent = `v${escapeHtml(d.pluginVersion || '2.0.0')}`;

      let badgeCls = 'agy-zh-badge ';
      let badgeText = '检测中';
      if (d.busy || d.building) {
        badgeCls += 'agy-zh-badge-info';
        badgeText = d.building ? '正在后台预构建...' : (d.busyLabel || '处理中...');
      } else if (d.isLocalized) {
        badgeCls += 'agy-zh-badge-ok';
        badgeText = '● 已汉化';
      } else if (d.prebuildReady) {
        badgeCls += 'agy-zh-badge-warn';
        badgeText = '● 未汉化 · 新包就绪';
      } else {
        badgeCls += 'agy-zh-badge-warn';
        badgeText = '● 未汉化（官方原版）';
      }
      if (badge) {
        badge.className = badgeCls;
        badge.textContent = badgeText;
      }

      const parts = [];
      if (d.appVersion) parts.push(`客户端 ${d.appVersion}`);
      if (d.upstreamTag) parts.push(`词典 ${d.upstreamTag}`);
      if (d.origShaShort) parts.push(`原包 ${d.origShaShort}`);
      if (d.hasBackup) parts.push('已备份可还原');
      if (d.hasProxyLauncher) parts.push('独立代理已关联');
      let line = parts.join(' · ') || '正在读取本地状态...';
      if (d.statusMessage) line += ` — ${d.statusMessage}`;
      if (desc) desc.textContent = line;

      const relaunchTip = d.hasProxyLauncher
        ? '重启时将自动通过独立代理打开（保留调试端口）'
        : '重启时将自动保留调试端口';
      const isLocked = Boolean(d.busy || d.building);
      if (repatchBtn) {
        repatchBtn.disabled = isLocked;
        repatchBtn.className = d.isLocalized ? 'agy-zh-btn' : 'agy-zh-btn agy-zh-btn-primary';
        repatchBtn.title = relaunchTip;
        if (d.building) {
          repatchBtn.textContent = '正在构建...';
        } else if (d.isLocalized) {
          repatchBtn.textContent = '重新构建并重启';
        } else {
          repatchBtn.innerHTML =
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="flex-shrink:0;"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg><span>一键重汉化并重启</span>';
        }
      }
      if (checkBtn) {
        checkBtn.disabled = isLocked || Boolean(d.checkingUpstream);
        checkBtn.textContent = d.checkingUpstream ? '检查中...' : '检查新词典';
      }
      if (restoreBtn) {
        const confirming = state.restoreConfirmUntil > Date.now();
        restoreBtn.disabled = isLocked || !d.hasBackup || !d.isLocalized;
        restoreBtn.className = confirming ? 'agy-zh-btn agy-zh-btn-danger' : 'agy-zh-btn';
        restoreBtn.title = relaunchTip;
        restoreBtn.textContent = confirming ? '确认还原并重启?' : '还原英文';
      }

      sec.querySelectorAll('[data-mode]').forEach((el) => {
        el.classList.toggle('is-active', el.getAttribute('data-mode') === (d.autoMode || 'prompt'));
      });

      if (maintRow) {
        maintRow.hidden = !d.maintainerMode;
        if (d.maintainerMode) {
          const on = Boolean(d.autoSyncGithub);
          if (syncSwitch) {
            syncSwitch.setAttribute('aria-checked', String(on));
            syncSwitch.style.background = on ? 'var(--primary, #2563eb)' : 'var(--secondary, #cbd5e1)';
            const thumb = syncSwitch.querySelector('.agy-zh-switch-thumb');
            if (thumb) thumb.style.transform = on ? 'translateX(24px)' : 'translateX(4px)';
          }
          if (syncBtn) {
            syncBtn.disabled = isLocked || Boolean(d.syncingGithub);
            syncBtn.textContent = d.syncingGithub ? '同步中...' : '立即同步';
          }
        }
      }
    }

    function ensureSettingsMounted() {
      const dlg = document.querySelector('.settings-modal-container');
      if (!dlg) return;
      const anchor =
        dlg.querySelector('#autoCheckForUpdates') ||
        dlg.querySelector('#runInBackground') ||
        dlg.querySelector('#keepComputerAwake');
      if (!anchor) return;
      const appBlock = anchor.closest('.space-y-2');
      if (!appBlock || !appBlock.parentElement) return;
      ensureStyle();
      let sec = document.getElementById(SECTION_ID);
      if (!sec) {
        sec = buildSectionElement();
        appBlock.insertAdjacentElement('afterend', sec);
      } else if (sec.previousElementSibling !== appBlock) {
        appBlock.insertAdjacentElement('afterend', sec);
      }
      renderSection(sec);
    }

    function createCapsuleHost() {
      const host = document.createElement('div');
      host.id = CAPSULE_ID;
      host.setAttribute('data-ag-localization-skip', 'true');
      host.style.marginRight = '6px';
      host.style.display = 'inline-flex';
      host.style.alignItems = 'center';
      host.style.flexShrink = '0';
      host.style.webkitAppRegion = 'no-drag';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          :host {
            display: inline-flex; align-items: center; height: 28px; margin-right: 6px;
            flex-shrink: 0; vertical-align: middle; -webkit-app-region: no-drag; pointer-events: auto;
            font-family: "Google Sans Flex", "Google Sans", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif;
            font-size: 12px; font-weight: 500; line-height: 18px;
          }
          @keyframes agyCapSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
          .wrap {
            display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 4px 0 9px;
            border-radius: 10px; white-space: nowrap; cursor: pointer;
            background: #fffbeb;
            color: #92400e;
            border: 1px solid #d97706;
            transition: background-color 150ms cubic-bezier(0.16, 1, 0.3, 1), border-color 150ms ease;
          }
          .wrap:hover {
            background: #fef3c7;
            border-color: #b45309;
          }
          .wrap.is-building {
            background: color-mix(in srgb, #2563eb 11%, transparent);
            color: #1d4ed8;
            border-color: color-mix(in srgb, #2563eb 34%, transparent);
            cursor: default;
          }
          @media (prefers-color-scheme: dark) {
            .wrap {
              color: #fde68a;
              background: color-mix(in srgb, #f59e0b 24%, transparent);
              border-color: color-mix(in srgb, #fbbf24 55%, transparent);
            }
            .wrap:hover {
              background: color-mix(in srgb, #f59e0b 32%, transparent);
              border-color: color-mix(in srgb, #fbbf24 72%, transparent);
            }
            .wrap.is-building { color: #93c5fd; background: color-mix(in srgb, #3b82f6 18%, transparent); }
          }
          .main-btn {
            display: inline-flex; align-items: center; gap: 5px; height: 100%; border: none;
            background: transparent; color: inherit; font: inherit; padding: 0; cursor: inherit;
          }
          .spin { animation: agyCapSpin 0.9s linear infinite; display: inline-flex; }
          .dismiss {
            display: inline-flex; align-items: center; justify-content: center;
            width: 18px; height: 18px; border-radius: 6px; border: none; padding: 0;
            background: transparent; color: inherit; opacity: 0.65; cursor: pointer; font-size: 13px; line-height: 1;
          }
          .dismiss:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
        </style>
        <div class="wrap" data-role="wrap" title="检测到客户端更新后未汉化，点击立即自动替换并重启恢复中文">
          <button type="button" class="main-btn" data-role="main">
            <span data-role="icon">🌏</span>
            <span data-role="text">汉化已就绪 · 点此重启生效</span>
          </button>
          <button type="button" class="dismiss" data-role="dismiss" title="本次暂不显示（仍可在设置 → 通用 中重汉化）">×</button>
        </div>
      `;
      shadow.querySelector('[data-role="main"]').addEventListener('click', (event) => {
        event.stopPropagation();
        if (state.data.building || state.data.busy) return;
        sendAction('repatch_and_relaunch');
      });
      shadow.querySelector('[data-role="dismiss"]').addEventListener('click', (event) => {
        event.stopPropagation();
        state.capsuleDismissed = true;
        ensureCapsuleMounted();
      });
      return host;
    }

    function ensureCapsuleMounted() {
      const d = state.data || {};
      const shouldShow =
        !d.isLocalized &&
        !state.capsuleDismissed &&
        (d.autoMode || 'prompt') !== 'manual';

      const existing = document.getElementById(CAPSULE_ID);
      if (!shouldShow) {
        if (existing) existing.remove();
        return;
      }

      const cxCap = document.getElementById('ag-codex-quota-capsule');
      const umCap = document.getElementById('ag-usage-monitor-capsule');
      const anchor = cxCap || umCap;
      const container =
        anchor?.parentElement ||
        document.querySelector('.agy-layout-vars.flex.items-center.justify-end') ||
        document.querySelector('[class*="@container/titlebar"] > div:last-child');
      if (!container) return;

      const host = existing || createCapsuleHost();
      host.style.marginRight = '6px';
      if (anchor && anchor.parentElement === container) {
        if (host.parentElement !== container || host.nextElementSibling !== anchor) {
          container.insertBefore(host, anchor);
        }
      } else if (host.parentElement !== container) {
        container.prepend(host);
      }

      const wrap = host.shadowRoot?.querySelector('[data-role="wrap"]');
      const icon = host.shadowRoot?.querySelector('[data-role="icon"]');
      const text = host.shadowRoot?.querySelector('[data-role="text"]');
      if (wrap && icon && text) {
        if (d.building) {
          wrap.classList.add('is-building');
          icon.className = 'spin';
          icon.textContent = '↻';
          text.textContent = '正在准备中文包...';
        } else if (d.busy) {
          wrap.classList.add('is-building');
          icon.className = 'spin';
          icon.textContent = '↻';
          text.textContent = d.busyLabel || '正在重启生效...';
        } else {
          wrap.classList.remove('is-building');
          icon.className = '';
          icon.textContent = '🌏';
          text.textContent = d.prebuildReady
            ? '汉化已就绪 · 点此重启生效'
            : '点此一键恢复中文';
        }
      }
    }

    function syncAll() {
      if (state.disposed) return;
      ensureSettingsMounted();
      ensureCapsuleMounted();
    }

    function scheduleSync() {
      if (state.disposed || state.rafPending) return;
      state.rafPending = true;
      requestAnimationFrame(() => {
        state.rafPending = false;
        syncAll();
      });
    }

    window.__AGYZhKitUpdate = (nextState) => {
      if (state.disposed) return;
      const wasLocalized = Boolean(state.data?.isLocalized);
      state.data = nextState || state.data;
      if (wasLocalized && !state.data.isLocalized) state.capsuleDismissed = false;
      syncAll();
    };

    const dispose = () => {
      state.disposed = true;
      clearTimeout(state.restoreConfirmTimer);
      state.observer?.disconnect();
      document.getElementById(SECTION_ID)?.remove();
      document.getElementById(CAPSULE_ID)?.remove();
      document.getElementById(STYLE_ID)?.remove();
      if (window.__AGYZhKitDispose === dispose) {
        delete window.__AGYZhKitUpdate;
        delete window.__AGYZhKitDrainQueue;
        delete window.__AGYZhKitDispose;
        delete window.__AGYZhKitState;
      }
    };
    window.__AGYZhKitDispose = dispose;

    state.observer = new MutationObserver(scheduleSync);
    if (document.documentElement) {
      state.observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    syncAll();
    return {
      mounted: true,
      hasSettingsSection: Boolean(document.getElementById(SECTION_ID)),
      hasCapsule: Boolean(document.getElementById(CAPSULE_ID)),
    };
  } catch (err) {
    window.__AGYZhKitDispose?.();
    return { mounted: false, error: String(err?.message || err) };
  }
}
