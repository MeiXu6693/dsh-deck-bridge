/**
 * Android integrations for DSH Web. Use host slots, theme and components.
 * The device connection belongs to Deck. DSH owns app permissions, voice
 * providers, session selection and prompt submission.
 */
window.__ModuleLoader__.load({id:`dsh-deck-bridge`,factory:require=>{
  const React = require('react');
  const {
    Button, DisclosureRow, IconChevronRightOutlineRegular, Modal,
    SegmentedControl, StateDot, Switch,
  } = require('@deepseek-ai/dsh-client-ui-primitives');
  const inject = ['slots', 'remote', 'conversation', 'sessions', 'uiWorkspace', 'workspaces'];

  /** 原生桥的设置快照；桥缺失或 JSON 坏掉时按空对象渲染。 */
  function readSettings() {
    try {
      const bridge = window.DeckShellBridge;
      if (!bridge || typeof bridge.getAppSettings !== 'function') return null;
      return JSON.parse(bridge.getAppSettings());
    } catch (error) {
      return null;
    }
  }

  /** 调原生桥；方法不存在或抛错都静默忽略，页面不因桥缺席而崩。 */
  function callBridge(method) {
    try {
      const bridge = window.DeckShellBridge;
      if (!bridge || typeof bridge[method] !== 'function') return null;
      const args = Array.prototype.slice.call(arguments, 1);
      return bridge[method].apply(bridge, args);
    } catch (error) {
      // 静默会让「点了没反应」这种问题查半天；留一行给 devtools，页面照旧不崩。
      if (typeof console !== 'undefined' && console.warn) console.warn('[deck] bridge call failed:', method, error);
      return null;
    }
  }

  function hasBridge(method) {
    const bridge = window.DeckShellBridge;
    return Boolean(bridge) && typeof bridge[method] === 'function';
  }

  /** 原生 primitives 的开关/按钮自己带语义；这里不再自建状态点或标签。 */
  const NOOP = () => {};

  // DSH 不导出通用设置行和分组。沿用 settings-general 的布局与主题变量，
  // 不引用编译生成的私有选择器。交互控件交给 DSH primitives 渲染。
  const wirelessHint = '首次配对请允许通知，选择「使用配对码配对设备」。若未自动识别，在 Deck 通知中填 6 位配对码，端口自动查找。';
  const S = {
    section: {
      display: 'flex', flexDirection: 'column', gap: '28px', padding: '8px 0',
      width: '100%', minWidth: '0', overflowWrap: 'anywhere', color: 'var(--dsw-alias-label-primary)',
    },
    group: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: '0' },
    groupTitle: {
      margin: '0', fontSize: '13px', lineHeight: '22px', fontWeight: 500,
      color: 'var(--dsw-alias-label-primary)',
    },
    card: {
      border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2))',
      borderRadius: 'var(--dsw-radius-xl)',
      background: 'var(--dsw-alias-settings-card-fill, transparent)',
      minWidth: '0', padding: '0 16px',
    },
    row: {
      display: 'flex', alignItems: 'center', gap: '8px', padding: '16px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
    },
    // 整行可点的变体：把行做成原生 <button>，去掉按钮自带外观只留行几何。
    rowButton: {
      display: 'flex', alignItems: 'center', gap: '8px', padding: '16px 0',
      width: '100%', minWidth: '0', textAlign: 'left', font: 'inherit', color: 'inherit',
      background: 'none', border: 'none', cursor: 'pointer',
    },
    rowText: {
      display: 'flex', flexDirection: 'column', flex: '1 1 0%', gap: '4px',
      minWidth: '0', paddingRight: '16px',
    },
    title: { fontSize: '14px', lineHeight: '22px', fontWeight: 400, color: 'var(--dsw-alias-label-primary)' },
    desc: { fontSize: '12px', lineHeight: '18px', fontWeight: 400, color: 'var(--dsw-alias-label-tertiary)' },
    control: { display: 'inline-flex', alignItems: 'center', gap: '8px', flex: '0 0 auto' },
    // 值列：长文本（版本区间等）在右侧换行，不再把标题列挤成竖排。
    value: {
      fontSize: '14px', lineHeight: '22px', color: 'var(--dsw-alias-label-secondary)',
      textAlign: 'right', minWidth: '0', overflowWrap: 'anywhere',
    },
    // 行尾容器：值/控件/按钮整块右对齐，空间不足时整块收缩，标题列优先保留。
    trailing: {
      display: 'inline-flex', alignItems: 'center', gap: '8px',
      flex: '0 1 auto', minWidth: '0', justifyContent: 'flex-end',
    },
    // 只有值的行尾最多占一半宽度：长状态在右列换行，标题/说明仍有一半空间。
    trailingValue: {
      display: 'inline-flex', alignItems: 'center', gap: '8px',
      flex: '0 1 auto', minWidth: '0', justifyContent: 'flex-end', maxWidth: '50%',
    },
    trailingFixed: { display: 'inline-flex', alignItems: 'center', flex: '0 0 auto' },
    chevron: { display: 'inline-flex', flex: '0 0 auto', color: 'var(--dsw-alias-label-tertiary)' },
    note: { margin: '0 0 16px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
    noteError: { margin: '0 0 16px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
    // 面板 A 顶部的只读摘要行（原生说明文字：12/18 tertiary）。
    summary: { margin: '0', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
    // 面板 A 的可滚动区域：和主页面同一套分区间距，只多了最大高度。
    panel: {
      display: 'flex', flexDirection: 'column', gap: '28px',
      maxHeight: '56vh', overflowY: 'auto', overflowWrap: 'anywhere', paddingRight: '2px',
    },
  };

  /** 一张卡片里最后一行不画分隔线（原生设置页同样只在行间画）。 */
  function lastRow(element) {
    if (!element?.props?.style) return element;
    return { ...element, props: { ...element.props, style: { ...element.props.style, borderBottom: 'none' } } };
  }

  /**
   * 一行设置：左侧标题/说明，右侧值文案 + 原生控件 + 可选原生按钮或右箭头。
   * 纯函数（不调用 hook），设置页里可以直接按数组展开。
   */
  function row(props) {
    const value = props.value === undefined || props.value === null ? '' : String(props.value);
    const stacked = Boolean(props.action && props.control);
    const trailing = [];
    if (value !== '') trailing.push(React.createElement('span', { key: 'value', style: S.value }, value));
    if (props.control) trailing.push(React.createElement('span', { key: 'control', style: S.control }, props.control));
    if (props.action) {
      // 按钮不参与收缩：标题/说明先让位，按钮保持可点尺寸。
      trailing.push(React.createElement('span', { key: 'action', style: S.trailingFixed },
        React.createElement(Button, {
          variant: 'outline', size: 'sm', onClick: props.action.onClick,
        }, props.action.label)));
    }
    if (props.onClick) {
      trailing.push(React.createElement('span', { key: 'chevron', style: S.chevron, 'aria-hidden': 'true' },
        React.createElement(IconChevronRightOutlineRegular, { size: 14 })));
    }
    const valueOnly = value !== '' && !props.control && !props.action;
    const tail = trailing.length
      ? React.createElement('span', { key: 'trailing', style: stacked ? {
        ...S.trailing, flexWrap: 'wrap', justifyContent: 'space-between', width: '100%', rowGap: S.row.gap,
      } : valueOnly ? S.trailingValue : S.trailing }, trailing)
      : null;
    const text = React.createElement('div', { style: S.rowText },
      React.createElement('div', { style: S.title }, props.title),
      props.desc ? React.createElement('div', { style: S.desc }, props.desc) : null);
    const label = [props.title, props.desc, value].filter(Boolean).join('，');
    if (props.onClick) {
      return React.createElement('button', {
        key: props.id || props.title,
        type: 'button',
        'data-deck-row': '',
        'aria-label': label,
        style: Object.assign({}, S.rowButton, props.last ? null : { borderBottom: S.row.borderBottom }),
        onClick: props.onClick,
      }, text, tail);
    }
    return React.createElement('div', {
      key: props.id || props.title,
      'data-deck-row': '',
      'aria-label': label,
      style: {
        ...S.row, ...(props.last ? { borderBottom: 'none' } : {}),
        ...(stacked ? { flexDirection: 'column', alignItems: 'stretch', gap: S.row.gap } : {}),
      },
    }, text, tail);
  }

  /** 开关行：原生 Switch 负责 role/aria-checked/焦点环。 */
  function switchRow(props) {
    return row({
      id: props.id,
      title: props.title,
      desc: props.desc,
      last: props.last,
      control: React.createElement(Switch, {
        checked: props.checked, onChange: props.onChange, label: props.title,
        disabled: props.disabled === true,
      }),
    });
  }

  /** 一组设置：原生 h3 组标题 + 一张原生卡片，卡片里的行由调用方给顺序。 */
  function group(props) {
    const list = (props.rows || []).filter(item => item !== null && item !== undefined && item !== false);
    const marked = list.map((item, index) => (index + 1 === list.length ? lastRow(item) : item));
    return React.createElement('section', { key: props.title, 'data-deck-group': '', style: S.group,
      ...(props.overview ? { 'data-deck-overview': '' } : {}),
    },
      React.createElement('h3', { style: S.groupTitle }, props.title),
      React.createElement('div', { style: S.card },
        marked,
        props.note
          ? React.createElement('p', {
            role: props.role || (props.failed ? 'alert' : 'status'),
            style: props.failed ? S.noteError : S.note,
          }, props.note)
          : null));
  }

  /** 弹窗里的行也装进同一张卡片；最后一行同样去掉分隔线。 */
  function card(rows) {
    const list = (rows || []).filter(item => item !== null && item !== undefined && item !== false);
    return React.createElement('div', { style: S.card },
      list.map((item, index) => (index + 1 === list.length ? lastRow(item) : item)));
  }

  /** 面板 A 顶部的只读摘要：无障碍已开启 · 手机助手已连接。 */
  function phoneSummaryText(phoneRows) {
    const entries = phoneRows || [];
    const find = key => entries.find(entry => entry.key === key);
    const parts = [];
    const accessibility = find('accessibility');
    const helper = find('phoneHelper');
    if (accessibility) {
      parts.push('无障碍' + (accessibility.status || (accessibility.enabled === true ? '已开启' : '未开启')));
    }
    if (helper) {
      parts.push('手机助手' + (helper.status || (helper.enabled === true ? '已连接' : '未连接')));
    }
    return parts.length ? parts.join(' · ') : '手机控制状态未知';
  }

  function PhonePanel(props) {
    const editable = typeof props.enabled === 'boolean' && hasBridge('setPhoneControlEnabled');
    return React.createElement(Modal, {
      open: true,
      title: '手机连接',
      closeLabel: '关闭',
      onClose: props.onClose,
      footer: React.createElement(Button, { onClick: props.onClose }, '完成'),
    },
      React.createElement('div', {
        'data-deck-phone-panel': '',
        style: S.panel,
      },
        React.createElement('p', { 'data-deck-phone-summary': '', style: S.summary }, phoneSummaryText(props.phoneRows)),
        group({
          title: '手机控制',
          rows: [switchRow({
            title: '手机控制',
            desc: editable ? '允许任务操作手机，可随时关闭。' : '当前 Deck 客户端不支持这项设置。',
            checked: props.enabled === true,
            disabled: !editable,
            onChange: props.onToggleControl,
          })],
          note: props.controlError || (props.enabled === false ? '如需连接，请先打开手机控制。' : ''),
          role: 'status', failed: Boolean(props.controlError),
        }),
        props.phoneAuth ? group({
          title: '连接方式',
          rows: props.connectionRows,
          note: props.phoneActionNote,
        }) : null));
  }
  /** 没有原生组件可放按钮时的说明行：同一套行几何，只显示文字。 */
  function noticeRow(props) {
    return React.createElement('div', { 'data-deck-row': '', style: S.row },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.title }, props.title),
        props.detail ? React.createElement('div', { style: S.desc }, props.detail) : null));
  }

  // Use the same typed Remote as DSH's Plugins page. The Android side owns
  // the dialog, the single-use request id and ordering with runtime restarts.
  async function runPluginJob(pluginManager) {
    const bridge = window.DeckShellBridge;
    let job;
    const deadline = Date.now() + 180000;
    do {
      const raw = callBridge('takeDeckPluginJob');
      if (!raw) return;
      job = JSON.parse(raw);
      if (!job.waiting) break;
      await new Promise(resolve => setTimeout(resolve, 250));
      if (bridge !== window.DeckShellBridge || Date.now() >= deadline) return;
    } while (job.waiting);
    const name = 'dsh-deck-bridge';
    const value = async request => {
      const answer = await request;
      if (!answer?.ok) throw Error(answer?.error?.message || 'DSH 插件管理器不可用');
      return answer.value;
    };
    let reply;
    try {
      // Only wait for service discovery. Never replay an update after disconnect.
      const until = Date.now() + 10000;
      while (!pluginManager() && Date.now() < until && bridge === window.DeckShellBridge) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (bridge !== window.DeckShellBridge) return;
      const manager = pluginManager();
      if (!manager) throw Error('DSH 插件管理器尚未就绪');
      const bundles = await value(manager.listBundles({ names: [name] }));
      const bundle = bundles.find(item => item.name === name);
      if ((!bundle?.installed || !bundle.enabled) && !job.target) {
        callBridge('finishDeckPluginJob', job.id, JSON.stringify({ ok: true, disabled: true }));
        return;
      }
      if (!bundle?.installed || !bundle.enabled || bundle.update !== 'registry' || !bundle.version) {
        throw Error('请在 DSH 插件页检查 Android Use 的安装来源与启用状态');
      }
      const installed = bundle.version;
      if (!job.target) {
        const list = await value(manager.listVersions(name, {}));
        if (list.status !== 'listed') throw Error(list.reason || '无法查询插件版本');
        // DSH returns only newer versions, in descending order.
        const next = list.versions.find(item => item.bundle && !item.incompatible && !item.deprecated &&
          (installed.includes('-') || !item.prerelease));
        reply = { ok: true, installed, target: next?.version || installed };
      } else {
        if (bridge !== window.DeckShellBridge) return;
        if (manager !== pluginManager()) throw Error('DSH 已重连，请重新检查插件版本');
        if (installed !== job.from) throw Error('当前组合包已变化，请重新检查');
        const update = await value(manager.updateBundle(name, job.target, {
          requestId: crypto.randomUUID(), registry: 'https://registry.npmjs.org',
        }));
        const result = update?.result;
        if (!result?.changed || result.error || ['failed', 'cancelled'].includes(result.application)) {
          throw Error(result?.error?.diagnostic || result?.error?.message || '插件未更新，请在 DSH 插件页检查');
        }
        reply = { ok: true, installed: result.version || update.to };
      }
    } catch (error) {
      reply = { ok: false, unavailable: !pluginManager(), error: String(error.message || error).slice(0, 500) };
    }
    if (bridge === window.DeckShellBridge) callBridge('finishDeckPluginJob', job.id, JSON.stringify(reply));
  }

  // The Android Use plugin updates through DSH's plugin manager; the deck host
  // includes it in the same one-click pass as the runtime and the APK.
  const updateTitles = { runtime: 'DSH 运行时', plugin: 'Android Use 插件', apk: 'APP 版本' };
  const updateItems = Object.keys(updateTitles);
  const updateLabels = {
    idle: '尚未检查', checking: '检查中…', checkfailed: '检查失败', current: '已是最新',
    verify: '待核对', pending: '待适配', unsupported: '基础环境不足',
    unavailable: '无可用安装包', available: '可更新',
    downloading: '下载中…', applying: '应用中…', done: '已更新', failed: '更新失败',
    waiting: '等待安装', permission: '已下载', opening: '打开安装器…', install: '等待确认',
  };
  const livePhases = new Set(['checking', 'downloading', 'applying']);
  const canDownload = row => row?.phase === 'available' || row?.phase === 'failed';
  const liveUpdate = updates => updateItems.some(key => livePhases.has(updates?.rows?.[key]?.phase));
  const updateBusy = updates => liveUpdate(updates) || ['opening', 'install'].includes(updates?.rows?.apk?.phase);

  function deckUpdateNote(updates) {
    const rows = updates?.rows || {};
    const running = updateItems.filter(key => livePhases.has(rows[key]?.phase));
    if (!running.length) return '';
    const key = running[0];
    const row = rows[key];
    const percent = row.total > 0 ? Math.min(100, Math.round(row.received * 100 / row.total)) + '%' : '';
    const version = row.version ? (row.current ? row.current + ' → ' + row.version : row.version) : '';
    return '更新中：' + [updateTitles[key], version, row.message || percent].filter(Boolean).join(' · ') +
      (running.length > 1 ? '（共 ' + running.length + ' 项）' : '');
  }

  /** 字节数转成人看的大小；未知或为 0 时返回空串。 */
  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value <= 0) return '';
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return Math.round(value / 1024) + ' KB';
    return (value / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /**
   * 一行更新状态：原生行里放相位/百分比/版本/细节的文案。
   * 原生对 npm 阶段不报字节，只报「已下载 N 个归档、已解包 M 个包」，
   * 这些以前只塞进 title（悬停提示），手机上根本看不到；现在并进行内文案。
   */
  function updateLine(props) {
    const target = props.row || {};
    const phase = target.phase || 'idle';
    const progress = phase === 'downloading' || phase === 'applying';
    const percent = target.total > 0 ? Math.min(100, Math.round(target.received * 100 / target.total)) : null;
    const downloaded = progress && percent === null ? formatBytes(target.received) : '';
    const status = props.title === updateTitles.plugin && phase === 'unavailable' ? '暂不可用' : progress
      ? (percent !== null ? percent + '%' : downloaded ? '已下载 ' + downloaded : updateLabels[phase])
      : updateLabels[phase];
    const version = target.current
      ? target.current + (target.version && target.version !== target.current ? ' → ' + target.version : '')
      : target.version || '';
    const detail = [status, version].filter(Boolean).join(' · ');
    const note = target.message && target.message !== detail ? target.message : '';
    const label = note ? detail + ' · ' + note : detail;
    return row({
      id: props.title,
      title: props.title,
      // 状态/版本放标题下方第二行：右侧只留「更新」按钮，长版本号不会把标题挤成竖排。
      desc: label,
      action: props.action ? { label: props.action.label, onClick: props.action.run } : null,
    });
  }

  /** 检查更新弹窗：原生 Modal + 原生行 + 原生按钮。 */
  function UpdateDialog(props) {
    const rows = props.updates?.rows || {};
    const busy = updateBusy(props.updates);
    const sameChannel = props.updates?.channel === props.selectedChannel;
    const separate = canDownload(rows.runtime) && canDownload(rows.plugin);
    const canUpdateAll = !separate && sameChannel && updateItems.every(key =>
      rows[key]?.phase && !['idle', 'checking', 'checkfailed'].includes(rows[key].phase)) &&
      updateItems.some(key => canDownload(rows[key]));
    return React.createElement(Modal, {
      open: true, title: '检查更新', closeLabel: '关闭', onClose: props.onClose,
      footer: props.supported && React.createElement(React.Fragment, null,
        React.createElement(Button, { variant: 'outline', onClick: props.check, disabled: busy }, '重新检查'),
        React.createElement(Button, {
          variant: 'primary', onClick: () => props.start('all'), disabled: !canUpdateAll || busy,
        }, '一键更新')),
    }, !props.supported
      ? React.createElement('p', { role: 'status' }, '当前宿主未提供更新接口。')
      : React.createElement(React.Fragment, null,
        props.notice && React.createElement('p', { role: 'status' }, props.notice),
        separate && React.createElement('p', { role: 'status' }, '暂不支持联合切换。请先更新一项，重启后重新检查。'),
        busy && React.createElement('p', null, '关掉这个弹窗不会中断更新，随时可以回来查看进度。'),
        ...updateItems.map(key => {
          const title = updateTitles[key];
          const target = rows[key] || {};
          const canContinue = key === 'apk' && ['permission', 'waiting'].includes(target.phase);
          const verify = key === 'runtime' && target.phase === 'verify';
          const action = !busy && sameChannel && (canDownload(target) || canContinue || verify)
            ? { label: verify ? '核对并更新' : canContinue ? '继续安装' : target.phase === 'failed' ? '重试' : '更新', run: () => props.start(key) }
            : null;
          return updateLine({ title, row: target, action });
        })));
  }

  /** Deck 设置页：原生行 + 原生弹窗，全部状态来自原生桥的设置快照。 */
  function AppSettingsSection(ctx, pluginManager) {
    const [settings, setSettings] = React.useState(readSettings);
    const [permissionHint, setPermissionHint] = React.useState('');
    const [phoneActionNote, setPhoneActionNote] = React.useState({ text: '', where: '' });
    const [controlError, setControlError] = React.useState('');
    const [methodsOpen, setMethodsOpen] = React.useState(false);
    const [phonePanelOpen, setPhonePanelOpen] = React.useState(false);
    const [floatingOpen, setFloatingOpen] = React.useState(false);
    const [volumeKeyOpen, setVolumeKeyOpen] = React.useState(false);
    const [updateDialog, setUpdateDialog] = React.useState(null);
    const [updateNotice, setUpdateNotice] = React.useState('');
    const refresh = () => {
      setSettings(readSettings());
    };

    React.useEffect(() => {
      // 打开设置页先重查手机/Shizuku 状态：原生是异步刷新的，稍后再读一次。
      callBridge('refreshPhoneStatus');
      const first = setTimeout(refresh, 900);
      const later = setTimeout(refresh, 2400);
      return () => { clearTimeout(first); clearTimeout(later); };
    }, []);

    React.useEffect(() => {
      // 授权页/系统设置回来时补一次读数，权限状态立刻反映。
      if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') {
        return undefined;
      }
      const onVisible = () => { if (!document.hidden) refresh(); };
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('deck-permissions-changed', refresh);
      return () => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('deck-permissions-changed', refresh);
      };
    }, []);

    const state = settings || {};
    const deckUpdates = state.deckUpdates;
    const live = liveUpdate(deckUpdates);
    const updateSupported = typeof window.DeckShellBridge?.checkDeckUpdates === 'function' &&
      typeof window.DeckShellBridge?.downloadDeckUpdate === 'function';
    const busy = updateBusy(deckUpdates);

    React.useEffect(() => {
      if (!live && !updateDialog) return undefined;
      const timer = setInterval(refresh, 700);
      return () => { clearInterval(timer); };
    }, [live, updateDialog]);

    const act = (method, ...args) => {
      callBridge.apply(null, [method].concat(args));
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
    };
    // 原生说明：权限跳转只开系统页（运行时权限走系统弹窗）；返回 false 表示这一项
    // 没有可跳的页面 —— 就地提示，别留一个点了没反应的入口。
    const openPermission = (key) => {
      // 旧版 APK 没有 openPermissionTarget：不给假入口，就地提示。
      if (!hasBridge('openPermissionTarget')) {
        setPermissionHint(key);
        return;
      }
      const opened = callBridge('openPermissionTarget', key);
      if (opened === false) {
        setPermissionHint(key);
        return;
      }
      setPermissionHint('');
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
    };
    // 手机授权/连接动作：在页面里直接调原生桥，按返回的下一步在页面上提示，不打开原生设置页。
    // 旧版 APK 没有 phoneAuth 能力标记时只显示状态，不给点了没反应的行。
    const phoneAuth = state.phoneAuth === true;
    const phoneActionNotes = {
      connected: '手机助手已连接。',
      connecting: '正在连接手机助手…',
      pairing: wirelessHint,
      shizuku_permission: '请在 Shizuku 的授权弹框里允许 Deck。',
      shizuku_open: '请打开 Shizuku 并启动服务，回来后再点一次。',
      shizuku_ready: 'Shizuku 已授权。',
      not_installed: '未安装 Shizuku，先安装后再授权。',
    };
    const runPhoneAction = (method, where) => {
      if (!phoneAuth || !hasBridge(method)) return;
      // Some older native bridges enabled control as a side effect of connecting.
      // Require a separate switch action before invoking any connection method.
      const current = readSettings()?.phoneControl;
      if (current?.enabled !== true) {
        refresh();
        if (where !== 'panel') openPhonePanel();
        if (where === 'panel') setPhoneActionNote({ where, text: '请先打开上方的手机控制。' });
        return;
      }
      let result = null;
      try {
        const raw = callBridge(method);
        result = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (error) {
        result = null;
      }
      let nextNote = '';
      if (result && result.ok === true) {
        nextNote = phoneActionNotes[result.action] || '';
        setPermissionHint('');
      } else {
        nextNote = result && result.action === 'not_installed'
          ? phoneActionNotes.not_installed
          : '没能完成手机授权，请稍后再试。';
      }
      setPhoneActionNote({ text: nextNote, where });
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
      setTimeout(() => callBridge('refreshPhoneStatus'), 300);
    };

    const togglePhoneControl = (on) => {
      if (typeof on !== 'boolean') return;
      const done = callBridge('setPhoneControlEnabled', on);
      setControlError(done === true ? '' : '手机控制没有写入成功，请重试。');
      if (done === true) {
        setPhoneActionNote({ text: '', where: '' });
        refresh();
      }
    };
    const openPhonePanel = () => {
      setPhoneActionNote({ text: '', where: '' });
      setControlError('');
      setPhonePanelOpen(true);
    };
    const closePhonePanel = () => {
      setPhoneActionNote({ text: '', where: '' });
      setPhonePanelOpen(false);
    };
    const host = state.host || {};
    const phone = typeof state.phone === 'string' && state.phone ? state.phone : '不可用';
    const phoneControl = state.phoneControl || {};
    const controlEnabled = phoneControl.enabled;
    const phoneSetupValue = phoneControl.compatible === false ? '兼容性未确认' : controlEnabled === false ? '去设置'
      : phoneControl.ready === true ? '已连接'
      : controlEnabled === true ? '去连接' : '';
    const shizuku = typeof state.shizuku === 'string' ? state.shizuku : '';
    const wireless = typeof state.wireless === 'string' ? state.wireless : '';
    const previewAutoHide = state.previewAutoHide === true;
    const channel = state.runtimeChannel === 'alpha' ? 'alpha' : 'latest';
    const updateFailed = updateItems.some(key => deckUpdates?.rows?.[key]?.phase === 'failed');
    const note = deckUpdateNote(deckUpdates);

    const checkUpdates = (target) => {
      if (!updateSupported) return;
      const accepted = callBridge('checkDeckUpdates', target);
      if (accepted === true && hasBridge('takeDeckPluginJob')) void runPluginJob(pluginManager);
      setUpdateNotice(accepted === true ? '' : accepted === false
        ? '已有更新任务在进行' : '暂时无法连接更新服务');
      refresh();
    };
    const openUpdates = (requestedChannel) => {
      // 先读一次最新快照：关着弹窗时页面可能还没轮询到刚才的进度，
      // 用旧快照判断「有没有在跑」会重复发起检查，弹出「已有更新任务在进行」。
      const fresh = readSettings() || state;
      if (fresh !== state) setSettings(fresh);
      const latest = fresh.deckUpdates;
      const inProgress = updateBusy(latest);
      const target = requestedChannel || (inProgress && latest.channel) || channel;
      setUpdateDialog(target);
      setUpdateNotice('');
      if (!inProgress || target !== latest.channel) checkUpdates(target);
    };
    const startDownload = (key) => {
      const accepted = callBridge('downloadDeckUpdate', key) === true;
      if (accepted === true && hasBridge('takeDeckPluginJob')) void runPluginJob(pluginManager);
      setUpdateNotice(accepted ? '' : '无法开始，更新状态可能已变化');
      refresh();
    };

    const toggleAutoHide = () => {
      const next = !previewAutoHide;
      // 先在本地生效再写原生，不整页刷新。
      setSettings(Object.assign({}, state, { previewAutoHide: next }));
      callBridge('setPreviewAutoHide', next);
    };
    // 面板 B 的三个开关都写原生 setFloatingPreference，写成功才改本地快照。
    const setFloatingPref = (key) => {
      const next = !state[key];
      if (callBridge('setFloatingPreference', key, next) === true) {
        setSettings(Object.assign({}, state, { [key]: next }));
      }
    };

    const phoneState = Array.isArray(state.permissionGroups)
      ? state.permissionGroups.flatMap(group => Array.isArray(group.rows) ? group.rows : []) : [];
    const permission = key => phoneState.find(item => item.key === key);
    const statusOf = key => permission(key)?.status || '';
    const toggleVolumeKeyDarkScreen = () => {
      const next = !state.volumeKeyDarkScreen;
      if (callBridge('setVolumeKeyDarkScreen', next) === true) {
        setSettings(Object.assign({}, state, { volumeKeyDarkScreen: next }));
      }
    };
    const changeChannel = (next) => {
      if (!busy && next !== channel) openUpdates(next);
    };

    // 主页与授权面板共用连接入口及配对提示，操作结果只回到发起位置。
    const connectionRows = where => {
      const action = method => hasBridge(method) ? () => runPhoneAction(method, where) : undefined;
      return [
        row({ id: 'helper', title: '手机助手', value: statusOf('phoneHelper'),
          desc: '自动选择可用的连接方式', onClick: action('connectPhone') }),
        shizuku && row({ id: 'shizuku', title: 'Shizuku', value: shizuku,
          desc: '启动 Shizuku 并授权 Deck 使用', onClick: action('grantShizuku') }),
        wireless && row({ id: 'wireless', title: '无线调试', value: wireless,
          desc: hasBridge('connectWireless') ? wirelessHint : undefined, onClick: action('connectWireless') }),
      ].filter(Boolean);
    };
    return React.createElement('div', {
      'aria-label': 'Deck 设置',
      'data-deck-settings': 'app',
      style: S.section,
    },
      group({ title: '连接', overview: true, rows: [
        row({
          title: 'DSH 连接',
          desc: state.runtimeVersion ? '本机 · ' + state.runtimeVersion : '本机运行环境',
          value: host.alive ? '运行中' : '未连接',
        }),
        row({
          title: '手机连接',
          desc: '管理手机控制与连接方式',
          value: phone,
          onClick: openPhonePanel,
        }),
        ...(phoneAuth && hasBridge('connectPhone') ? [row({
          id: 'phone-setup', title: '手机操作',
          desc: phoneControl.compatible === false ? '请更新 Android Use 组合包并重启，旧版修改过的运行时需重新安装'
            : controlEnabled === false ? '打开手机控制后可连接' : '自动选择可用的手机助手',
          value: phoneSetupValue,
          onClick: () => runPhoneAction('connectPhone', '连接'),
        })] : []),
        phoneAuth ? React.createElement(DisclosureRow, {
          key: 'methods', title: '连接方式', open: methodsOpen,
          icon: React.createElement(IconChevronRightOutlineRegular, { size: 14 }),
          expandable: true, expandOnRowClick: true, onToggle: () => setMethodsOpen(!methodsOpen),
        }, methodsOpen ? connectionRows('连接').map((item, i, rows) =>
          i === rows.length - 1 ? lastRow(item) : item) : null
        ) : shizuku ? row({ id: 'shizuku', title: 'Shizuku', value: shizuku }) : null,
      ],
        note: phoneActionNote.where === '连接' ? phoneActionNote.text : '' }),

      group({ title: '通知与后台任务', rows: [
        row({
          title: '通知',
          desc: permission('notifications')?.detail,
          value: statusOf('notifications'),
          onClick: () => openPermission('notifications'),
        }),
        row({
          title: '不限制电池用量',
          desc: permission('battery')?.detail,
          value: statusOf('battery'),
          onClick: () => openPermission('battery'),
        }),
      ],
        note: permissionHint
          ? '这一项没有可直接跳转的系统页，按上面的说明在系统设置里手动开启。'
          : '' }),

      group({ title: '手机预览与操控', rows: [
        row({
          title: '悬浮窗设置',
          desc: '悬浮胶囊与预览小窗',
          value: statusOf('overlay'),
          onClick: () => setFloatingOpen(true),
        }),
        row({
          title: '音量键熄屏',
          desc: typeof state.volumeKeyDarkScreen === 'boolean' ? '用音量键熄掉手机屏幕' : '请更新 Deck 客户端后使用',
          value: typeof state.volumeKeyDarkScreen === 'boolean'
            ? (state.volumeKeyDarkScreen ? '已开启' : '已关闭') : '',
          onClick: () => setVolumeKeyOpen(true),
        }),
        !phoneAuth && row({
          title: '手机助手', desc: permission('phoneHelper')?.detail, value: statusOf('phoneHelper'),
        }),
      ],
        note: phoneActionNote.where === '手机预览与操控' ? phoneActionNote.text : '' }),

      group({
        title: '诊断与关于',
        rows: [
          row({ title: 'APP 版本', value: state.version || '未知' }),
          row({
            title: 'DSH 运行时',
            desc: state.runtimeVersion || '未知',
            control: React.createElement(SegmentedControl, {
              id: 'deck-runtime-channel', value: updateDialog || channel, label: '运行时通道',
              options: [{ value: 'latest', label: 'latest' }, { value: 'alpha', label: 'alpha' }],
              onChange: changeChannel, disabled: busy,
            }),
            action: { label: '检查更新', onClick: () => openUpdates() },
          }),
          row({
            title: '系统设置',
            desc: '打开 Android 应用信息',
            onClick: () => act('openSystemSettings'),
          }),
        ],
        note, failed: updateFailed,
      }),
      phonePanelOpen && PhonePanel({
        enabled: controlEnabled,
        phoneRows: phoneState,
        onClose: closePhonePanel,
        controlError,
        onToggleControl: togglePhoneControl,
        phoneAuth,
        phoneActionNote: phoneActionNote.where === 'panel' ? phoneActionNote.text : '',
        connectionRows: connectionRows('panel'),
      }),
      updateDialog && UpdateDialog({
        selectedChannel: updateDialog, updates: deckUpdates, supported: updateSupported, notice: updateNotice,
        onClose: () => setUpdateDialog(null), check: () => checkUpdates(updateDialog), start: startDownload,
      }),
      volumeKeyOpen && React.createElement(Modal, {
        open: true, title: '音量键熄屏', closeLabel: '关闭', onClose: () => setVolumeKeyOpen(false),
        footer: React.createElement(Button, { onClick: () => setVolumeKeyOpen(false) }, '完成'),
      }, card([
        switchRow({
          title: '音量键熄屏',
          desc: typeof state.volumeKeyDarkScreen === 'boolean' ? '需要开启 Deck 无障碍服务。关闭后音量键照常调节音量。' : '请更新 Deck 客户端后使用。',
          checked: state.volumeKeyDarkScreen === true, onChange: toggleVolumeKeyDarkScreen,
          disabled: typeof state.volumeKeyDarkScreen !== 'boolean',
        }),
      ]),
        React.createElement('p', { style: S.note }, '优先物理熄屏，需要已连接且支持此功能的手机助手；否则自动使用最低亮度透明遮罩。')),
      floatingOpen && React.createElement(Modal, {
        open: true, title: '悬浮窗设置', closeLabel: '关闭', onClose: () => setFloatingOpen(false),
        footer: React.createElement(Button, { onClick: () => setFloatingOpen(false) }, '完成'),
      },
        card([
          switchRow({
            title: '悬浮胶囊', desc: '任务运行时显示悬浮胶囊。',
            checked: state.floatingVisible === true, onChange: () => setFloatingPref('floatingVisible'),
          }),
          switchRow({
            title: '自动隐藏', desc: '任务结束后自动收起预览小窗。',
            checked: previewAutoHide, onChange: toggleAutoHide,
          }),
        ])));
  }

  let settingsRequestId = 0;

  /** 配置文件弹窗的 Bridge 请求；超时或桥报错都以拒绝结束。 */
  function settingsDocumentRequest(action, data = {}) {
    const bridge = window.DeckSettingsDocumentBridge;
    const id = ++settingsRequestId;
    return new Promise((resolve, reject) => {
      const timer = action === 'export' ? null : window.setTimeout(() => {
        bridge.removeEventListener('message', onMessage);
        reject(new Error('No settings response'));
      }, 5000);
      function onMessage(event) {
        let response;
        try { response = JSON.parse(event.data); } catch { return; }
        if (response.id !== id) return;
        window.clearTimeout(timer);
        bridge.removeEventListener('message', onMessage);
        resolve(response);
      }
      bridge.addEventListener('message', onMessage);
      try {
        bridge.postMessage(JSON.stringify({ id, action, ...data }));
      } catch (error) {
        window.clearTimeout(timer);
        bridge.removeEventListener('message', onMessage);
        reject(error);
      }
    });
  }

  /** 配置文件弹窗：原生 Modal 装原生按钮，正文是浏览器原生 textarea。 */
  function SettingsDocumentModal() {
    const [panel, setPanel] = React.useState(null);
    const [draft, setDraft] = React.useState('');
    const [saving, setSaving] = React.useState(false);
    const [exporting, setExporting] = React.useState(false);
    const [notice, setNotice] = React.useState(null);
    const chinese = !(document.documentElement.lang || 'zh').toLowerCase().startsWith('en');
    const copy = chinese ? {
      title: '配置文件', loading: '正在读取配置文件…', readError: '无法打开配置文件',
      saveError: '无法保存配置文件', changed: '文件已被修改，请关闭并重新打开。',
      saved: '已保存。重启 DSH 后生效。', close: '关闭', cancel: '取消', save: '保存', saving: '正在保存…',
      export: '导出', exporting: '正在导出…', exported: '已导出配置文件', exportError: '无法导出配置文件',
    } : {
      title: 'Configuration file', loading: 'Reading configuration…', readError: 'Could not open the configuration file',
      saveError: 'Could not save the configuration file', changed: 'The file changed. Close and reopen it.',
      saved: 'Saved. Restart DSH to apply the configuration.', close: 'Close', cancel: 'Cancel', save: 'Save', saving: 'Saving…',
      export: 'Export', exporting: 'Exporting…', exported: 'Configuration file exported', exportError: 'Could not export the configuration file',
    };

    React.useEffect(() => {
      let active = true;
      let opening = false;
      const opener = {
        open() {
          if (opening) return true;
          opening = true;
          setPanel({ loading: true });
          setNotice(null);
          settingsDocumentRequest('read').then(result => {
            if (!active) return;
            if (result.ok === true && typeof result.text === 'string' && typeof result.revision === 'string') {
              setDraft(result.text);
              setPanel({ original: result.text, revision: result.revision });
            } else {
              setPanel({ failed: true });
            }
          }, () => { if (active) setPanel({ failed: true }); })
            .finally(() => { opening = false; });
          return true;
        },
      };
      window.DeckSettingsDocument = opener;
      return () => {
        active = false;
        if (window.DeckSettingsDocument === opener) delete window.DeckSettingsDocument;
      };
    }, []);

    if (panel === null) return null;
    const busy = saving || exporting;
    const close = () => { if (!busy && !panel.loading) setPanel(null); };
    const editorReady = typeof panel.revision === 'string';
    const save = async () => {
      if (!editorReady || busy || draft === panel.original) return;
      setSaving(true);
      setNotice(null);
      try {
        const result = await settingsDocumentRequest('save', { revision: panel.revision, text: draft });
        if (result.ok === true) {
          setPanel({ ...panel, saved: true });
          setNotice({ text: copy.saved, success: true });
        } else {
          setNotice({ text: result.error === 'changed' ? copy.changed : copy.saveError });
        }
      } catch {
        setNotice({ text: copy.saveError });
      } finally {
        setSaving(false);
      }
    };
    const exportFile = async () => {
      if (!editorReady || busy) return;
      setExporting(true);
      setNotice(null);
      try {
        const result = await settingsDocumentRequest('export');
        if (result.ok === true) setNotice({ text: copy.exported, success: true });
        else if (!result.cancelled) setNotice({ text: copy.exportError });
      } catch {
        setNotice({ text: copy.exportError });
      } finally {
        setExporting(false);
      }
    };
    return React.createElement(Modal, {
      open: true,
      onClose: close,
      closeLabel: copy.close,
      title: copy.title,
      description: 'cordis.patch.yml',
      footer: React.createElement(React.Fragment, null,
        editorReady && React.createElement(Button, { variant: 'outline', onClick: exportFile, disabled: busy },
          exporting ? copy.exporting : copy.export),
        React.createElement(Button, { variant: 'outline', onClick: close, disabled: busy || panel.loading }, panel.saved ? copy.close : copy.cancel),
        editorReady && !panel.saved && React.createElement(Button, {
          variant: 'primary', onClick: save, disabled: busy || draft === panel.original,
        }, saving ? copy.saving : copy.save)),
    }, panel.loading ? React.createElement('p', { role: 'status' }, copy.loading)
      : panel.failed ? React.createElement('p', { role: 'alert' }, copy.readError)
        : React.createElement(React.Fragment, null,
          React.createElement('textarea', {
            'aria-label': copy.title,
            spellCheck: false,
            autoCorrect: 'off',
            autoCapitalize: 'off',
            readOnly: busy || panel.saved,
            rows: 16,
            value: draft,
            onChange: event => setDraft(event.target.value),
          }),
          notice && React.createElement('p', { role: notice.success ? 'status' : 'alert' }, notice.text)));
  }
  // ---- 分享导入 ----
  // 原生 ShareIntake 把系统分享复制成一批文件；界面由 React 组件渲染原生 Modal，
  // 数据集通过 DSH 自己的上传/session API 送进会话，不再自建 DOM 覆盖层。

  const SHARE_EVENT = 'deck-share:pending';

  function shareBridge() {
    const bridge = window.DeckShellBridge;
    if (!bridge || typeof bridge.pendingShare !== 'function') return null;
    return bridge;
  }

  function readShare() {
    const bridge = shareBridge();
    if (bridge === null) return null;
    try {
      const raw = bridge.pendingShare();
      if (!raw) return null;
      const value = JSON.parse(raw);
      return typeof value?.token === 'string' && value.token && Array.isArray(value.files) ? value : null;
    } catch (error) {
      return null;
    }
  }

  function decodeChunk(raw) {
    const binary = atob(raw);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function readShareFile(bridge, token, index, file) {
    const total = file.bytes;
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error('读取分享文件失败');
    const step = 256 * 1024;
    const parts = [];
    for (let offset = 0; offset < total;) {
      const length = Math.min(step, total - offset);
      const chunk = bridge.readShareFile(token, index, offset, length);
      if (!chunk) throw new Error('读取分享文件失败');
      const part = decodeChunk(chunk);
      if (part.length === 0 || part.length > length) throw new Error('读取分享文件失败');
      parts.push(part);
      offset += part.length;
    }
    return new File(parts, file.name || ('file-' + (index + 1)), { type: file.mime || '' });
  }

  function sizeText(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
    return (value / 1024 / 1024).toFixed(1) + ' MB';
  }

  function shareTargets(api) {
    const list = api.sessions.list.getSnapshot();
    const workspace = api.workspaces.list.getSnapshot();
    const archived = new Set(workspace.archivedSessionIds);
    return list.ids.map(id => list.byId[id])
      .filter(item => item && item.origin !== 'subagent' && !archived.has(item.sessionId))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 5)
      .map(item => ({
        id: item.sessionId,
        label: (item.title || item.displayTitle || '会话 ' + item.sessionId.replace('session-', '').slice(0, 8))
          + (item.running ? ' · 运行中' : ''),
      }));
  }

  async function newShareSession(api) {
    const workspaces = api.workspaces.list.getSnapshot().items;
    const sessions = api.sessions.list.getSnapshot().byId;
    const workspace = workspaces.reduce((recent, item) => {
      const updatedAt = item.sessionIds.reduce(
        (latest, id) => Math.max(latest, sessions[id]?.updatedAt ?? 0), Date.parse(item.createdAt) || 0,
      );
      return !recent || updatedAt > recent.updatedAt ? { item, updatedAt } : recent;
    }, null)?.item ?? await api.workspaces.initializeDefault();
    if (!workspace) throw new Error('没有可用的工作区');
    return api.sessions.create({ workspaceId: workspace.workspaceId });
  }

  // DSH owns the draft and its uploads. The pinned client's attachment factory
  // lives on its conversation controller. Refuse a missing factory before editing.
  function appendShare(api, binding, batch) {
    const id = binding.sessionId;
    const conversation = api.conversation;
    const scope = api.sessions.scope(id);
    const blocked = new Error('目标会话暂时无法接收分享，请重试或选择其他会话');
    if (!scope || api.sessions.binding(id) !== binding || binding.session.getSnapshot().subagent !== null
      || api.workspaces.list.getSnapshot().archivedSessionIds?.includes(id)) throw blocked;
    const input = conversation.input.for(scope);
    if (!input.canInsertReferences()) throw blocked;
    const uploads = batch.files;
    if (uploads.length && (typeof conversation.createDrafts !== 'function'
      || typeof conversation.releaseDraftAttachments !== 'function')) {
      throw new Error('此版本的会话不支持导入附件');
    }
    const files = uploads.map((file, index) => readShareFile(shareBridge(), batch.token, index, file));
    const drafts = files.length ? conversation.createDrafts(id, files, true) : [];
    let attached = false;
    try {
      if (drafts.length) {
        attached = input.addAttachments(drafts.map(draft => draft.id));
        if (!attached) throw blocked;
      }
      if (batch.text?.trim() && conversation.input.requestDraftInitialization(binding, {
        prompt: batch.text, whenDraftExists: 'append',
      }) !== 'applied') throw blocked;
    } catch (error) {
      if (attached) for (const draft of drafts) input.removeAttachment(draft.id);
      if (drafts.length) conversation.releaseDraftAttachments(drafts);
      throw error;
    }
  }

  function ShareIntakeModal({ ctx: api }) {
    const [pending, setPending] = React.useState(readShare);
    const [selected, setSelected] = React.useState('new');
    const [hint, setHint] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const batch = React.useRef({ token: pending?.token });

    function check() {
      const next = readShare();
      if (batch.current.token === next?.token) return;
      batch.current.active?.abort();
      batch.current = { token: next?.token };
      setBusy(false);
      setHint('');
      setSelected('new');
      setPending(next);
    }

    React.useEffect(() => {
      window.addEventListener(SHARE_EVENT, check);
      check();
      return () => {
        window.removeEventListener(SHARE_EVENT, check);
        batch.current.active?.abort();
      };
    }, []);

    if (pending === null) return null;
    const files = pending.files;
    const failures = Array.isArray(pending.failures) ? pending.failures : [];
    const available = files.length > 0 || Boolean(pending.text?.trim());
    const targets = shareTargets(api);
    const finish = () => {
      try { shareBridge()?.finishShare(pending.token, true); } finally { check(); }
    };

    const confirm = async () => {
      const entry = batch.current;
      if (entry.token !== pending.token || entry.active || !available) return;
      const controller = new AbortController();
      entry.active = controller;
      setBusy(true);
      setHint('正在准备…');
      let ref;
      try {
        if (selected === 'new' && !entry.created) entry.created = await newShareSession(api);
        if (controller.signal.aborted) return;
        const id = selected === 'new' ? entry.created : selected;
        ref = api.sessions.retain(id, {
          source: 'controllerOperation', signal: controller.signal, facets: { conversation: true },
        });
        const binding = await ref.ready;
        if (controller.signal.aborted) return;
        check();
        if (entry !== batch.current || binding.sessionId !== id) return;
        appendShare(api, binding, pending);
        // The draft now owns the content. Navigation failure must not enqueue it twice.
        try { api.uiWorkspace.openSession(id); } finally { finish(); }
      } catch (error) {
        if (!controller.signal.aborted) {
          setHint(error?.message || '导入失败');
          setBusy(false);
        }
      } finally {
        ref?.release();
        entry.active = undefined;
      }
    };

    const options = [{ id: 'new', label: '新建会话' }, ...targets];
    return React.createElement('div', { 'data-deck-share': '' },
      React.createElement(Modal, {
        open: true,
        title: '导入到 Deck',
        description: files.length > 0 ? files.length + ' 个文件' : '分享内容',
        closeLabel: '关闭',
        onClose: () => { if (!batch.current.active) finish(); },
        footer: React.createElement(React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: () => { if (!batch.current.active) finish(); } }, '取消'),
          React.createElement(Button, { variant: 'primary', disabled: busy || !available, onClick: confirm }, busy ? '正在导入…' : '导入')),
      },
        pending.text?.trim() ? React.createElement('p', null, pending.text) : null,
        files.length > 0 && card(files.map((file, index) => row({
          id: 'file-' + index,
          title: file.name || ('文件 ' + (index + 1)),
          value: sizeText(file.bytes),
        }))),
        failures.map((failure, index) => React.createElement('p', { key: 'failure-' + index, role: 'alert' },
          (failure.name || '文件') + ' 未收下：' + ({ too_large: '超过大小上限', no_permission: '未获得读取许可', over_limit: '超过附件数上限' }[failure.reason] || '读取失败'))),
        React.createElement('p', null, '导入到'),
        React.createElement('div', { 'data-deck-share-targets': '' }, options.map(option =>
          React.createElement(Button, {
            key: option.id,
            size: 'sm',
            variant: option.id === selected ? 'primary' : 'outline',
            'aria-pressed': option.id === selected ? 'true' : 'false',
            onClick: () => { if (!busy) setSelected(option.id); },
          }, option.label))),
        hint ? React.createElement('p', { role: 'status' }, hint) : null));
  }

  function approvalCard(props, input) {
    const factory = props.renderFactorySlot;
    if (typeof factory !== 'function') return null;
    return factory('conversation.approval.card', input);
  }

  /** hand_to_user 行：原生行 + 原生按钮，只把会话和调用传给原生桥。 */
  function PhoneHandoffToolView(props) {
    const chinese = !(document.documentElement.lang || 'zh').toLowerCase().startsWith('en');
    const settled = props.phase === 'result';
    const failed = settled && props.block.isError;
    const title = settled
      ? (failed ? (chinese ? '接管未完成' : 'Handoff did not complete')
        : (chinese ? '已交还控制权' : 'Control returned'))
      : (chinese ? '点「我来操作」打开副屏' : 'Tap “Take control” to open the screen');
    let message;
    try {
      const args = JSON.parse(props.block.argsRaw || props.block.call?.argsRaw || '{}');
      if (typeof args.message === 'string') message = args.message;
    } catch (error) { /* Arguments may still be streaming. */ }
    const error = failed && props.block.content?.find(item => item.type === 'text')?.text;
    return React.createElement('div', { 'data-deck-phone-handoff': '' },
      React.createElement(DisclosureRow, {
        icon: React.createElement(StateDot, { state: failed ? 'error' : settled ? 'done' : 'ongoing' }),
        title,
        running: props.phase === 'start',
        open: false,
        expandable: false,
        onToggle: NOOP,
        collapsedContent: (error || message) ? React.createElement('span', null, error || message) : null,
        headerAccessory: props.phase === 'start'
          ? React.createElement(Button, {
            variant: 'primary', size: 'sm', onClick: () => props.openHandoff(props.callId),
          }, chinese ? '我来操作' : 'Take control')
          : null,
      }));
  }

  function PhoneLeaseDock(props) {
    const { sessionId } = props;
    const [requestId, setRequestId] = React.useState('');
    const dismissed = React.useRef('');
    const current = () => {
      if (!sessionId) return '';
      const value = callBridge('getPhoneTakeover', sessionId);
      return typeof value === 'string' ? value : '';
    };
    React.useEffect(() => {
      const refresh = () => {
        const id = current();
        setRequestId(id === dismissed.current ? '' : id);
      };
      refresh();
      const timer = setInterval(refresh, 1500);
      return () => clearInterval(timer);
    }, [sessionId]);
    const valid = () => dismissed.current !== requestId && current() === requestId;
    if (!requestId || !valid()) return null;
    return approvalCard(props, {
      requestKey: requestId,
      title: '另一个会话正在使用手机',
      description: '可以继续等待，也可以强行接管副屏。',
      allowLabel: '强行接管',
      canAnswer: valid,
      onAllow: async () => {
        if (!valid() || callBridge('acceptPhoneTakeover', sessionId, requestId) !== true) {
          throw new Error('takeover rejected');
        }
        setRequestId('');
      },
      onReject: async () => {
        dismissed.current = requestId;
        setRequestId('');
      },
    });
  }


  /** 当前文档语言，沿用设置页的判定方式。 */
  function chineseDocument() {
    try {
      return !(document.documentElement.lang || 'zh').toLowerCase().startsWith('en');
    } catch (error) {
      return true;
    }
  }

  /** 官方 CUA 的 profile 表单入口。 */
  const CUA_CONFIG_IDS = ['ui-cua'];

  /** 读官方 CUA 的 profile 表单；宿主不支持时返回 null，不影响设置页其余内容。 */
  function cuaConfigForm(ctx) {
    try {
      const forms = ctx?.get?.('configForms');
      if (!forms || typeof forms.get !== 'function') return null;
      let served = null;
      try {
        const namespaces = forms.describe?.().getSnapshot?.().view?.namespaces;
        if (Array.isArray(namespaces)) served = new Set(namespaces.map(row => row && row.ns));
      } catch (error) { /* 旧版宿主没有 describe face */ }
      for (const id of CUA_CONFIG_IDS) {
        if (served && !served.has(id)) continue;
        let form = null;
        try { form = forms.get(id); } catch (error) { form = null; }
        if (!form) continue;
        if (served) return form;
        let snapshot = null;
        try { snapshot = typeof form.getSnapshot === 'function' ? form.getSnapshot() : null; } catch (error) { snapshot = null; }
        if (snapshot && (snapshot.status === 'ready' || snapshot.status === 'loading')) return form;
        if (snapshot && snapshot.value && typeof snapshot.value.enabled === 'boolean') return form;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  /**
   * 官方 ui-cua 的“显示实时预览”落到 Deck 原生副屏预览：
   * ui-cua.blockPreview 是唯一 UI 入口；首次接入时先保留原副屏预览选择。
   */
  function installCuaPreviewSync(ctx) {
    if (typeof window === 'undefined' || !ctx || typeof ctx.inject !== 'function') return;
    const nativeBridge = window.DeckShellBridge;
    if (!nativeBridge || typeof nativeBridge.getAppSettings !== 'function' ||
        typeof nativeBridge.setFloatingPreference !== 'function') return;
    ctx.inject(['configForms'], (scope) => {
      if (typeof scope.effect !== 'function') return;
      scope.effect(() => {
        const forms = scope.get?.('configForms') || scope.configForms;
        if (!forms || typeof forms.get !== 'function') return undefined;
        let form = null;
        let formOff = null;
        let faceOff = null;
        let disposed = false;
        let initialized = false;
        const readNativeVisible = () => {
          const settings = readSettings();
          return settings && typeof settings.previewVisible === 'boolean' ? settings.previewVisible : null;
        };
        const setNativeVisible = (visible) => {
          try {
            window.DeckShellBridge.setFloatingPreference('previewVisible', visible);
          } catch (error) { /* 原生桥缺席时保持页面可用 */ }
        };
        const formForPreview = () => {
          let found = null;
          try { found = forms.get('ui-cua'); } catch (error) { found = null; }
          if (!found) found = cuaConfigForm(scope);
          return found;
        };
        const sync = () => {
          if (disposed || !form || typeof form.getSnapshot !== 'function') return;
          let snapshot;
          try { snapshot = form.getSnapshot(); } catch (error) { return; }
          if (!snapshot || snapshot.status === 'loading') return;
          const blockPreview = snapshot.value?.blockPreview;
          if (typeof blockPreview !== 'boolean') return;
          const nativeVisible = readNativeVisible();
          if (nativeVisible === null) return;
          if (!initialized) {
            initialized = true;
            // 保留 Deck 原来的副屏预览选择，之后才让 ui-cua 的开关成为唯一入口。
            if (nativeVisible !== !blockPreview && snapshot.writable !== false && typeof form.set === 'function') {
              try {
                const writing = form.set('blockPreview', !nativeVisible);
                if (writing && typeof writing.catch === 'function') writing.catch(() => {});
              } catch (error) { /* 配置不可写时保持现状 */ }
            }
            return;
          }
          const next = !blockPreview;
          if (nativeVisible !== next) setNativeVisible(next);
        };
        const attach = () => {
          const next = formForPreview();
          if (next !== form) {
            if (typeof formOff === 'function') { try { formOff(); } catch (error) { /* 已释放 */ } }
            form = next;
            formOff = form && typeof form.subscribe === 'function' ? form.subscribe(sync) : null;
          }
          sync();
        };
        const face = typeof forms.describe === 'function' ? forms.describe() : null;
        if (face && typeof face.subscribe === 'function') faceOff = face.subscribe(attach);
        attach();
        return () => {
          disposed = true;
          if (typeof formOff === 'function') { try { formOff(); } catch (error) { /* 已释放 */ } }
          if (typeof faceOff === 'function') { try { faceOff(); } catch (error) { /* 已释放 */ } }
        };
      }, 'dsh-deck-bridge.preview-sync');
    });
  }

  /** 解析官方意图里的本地化展示文本；没有 locale 服务时退回中英文。 */
  function resolveCuaDisplay(scope, value) {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    let locale = null;
    try {
      locale = scope?.get?.('locale') || null;
    } catch (error) {
      locale = null;
    }
    if (locale && typeof locale.resolveText === 'function') {
      try {
        const resolved = locale.resolveText(value);
        if (typeof resolved === 'string' && resolved !== '') return resolved;
      } catch (error) { /* 退回静态字段 */ }
    }
    let active = '';
    try {
      active = locale?.getSnapshot?.().active || '';
    } catch (error) {
      active = '';
    }
    if (typeof active === 'string' && active !== '') {
      if (typeof value[active] === 'string') return value[active];
      const base = active.split(/[-_]/)[0];
      if (typeof value[base] === 'string') return value[base];
    }
    if (typeof value.zh === 'string') return value.zh;
    if (typeof value.en === 'string') return value.en;
    return '';
  }

  /** 识别官方首次使用说明和官方应用授权问题，其他问答保持 DSH 通用卡片。 */
  function isOfficialFirstUseItem(item) {
    return Boolean(item) && item.id === 'cua-first-use'
      && item.intent === undefined
      && item.multiSelect !== true
      && item.question === 'New feature: computer use'
      && Array.isArray(item.options) && item.options.length === 1
      && item.options[0]?.label === 'Got it'
      && typeof item.detail === 'string'
      && item.detail.startsWith('DeepSeek Harness can now operate desktop apps for you.');
  }

  function selectCuaComposer(pending) {
    if (pending?.kind !== 'question' || !Array.isArray(pending.questions) ||
        pending.questions.length !== 1) return null;
    const item = pending.questions[0];
    if (isOfficialFirstUseItem(item)) return { kind: 'first-use', pending, item };
    if ((item.id === 'cua-app-access' || item.id === 'cua-system-input') &&
        item.intent?.kind === 'approval') {
      return { kind: 'approval', pending, item, intent: item.intent };
    }
    return null;
  }

  const CUA_RISK = {
    zh: {
      label: '风险提示',
      title: '自动电脑操作风险提示',
      detail: '智能体只能访问你已授权的应用，并可在后台读取应用内容、操作应用。\n\n'
        + '网络游戏、即时通讯等应用可能对自动化操作有所限制。违反相关规则可能导致你在该应用中的账号被暂停使用或封禁。\n\n'
        + '请自行承担使用风险。如需停止自动化操作，可随时点击 DeepSeek Harness 中的停止按钮。',
    },
    en: {
      label: 'Risks',
      title: 'Computer use risks',
      detail: 'The agent can access only apps you approve, and can read and control them in the background.\n\n'
        + 'Online games, messaging apps, and other apps may restrict automation. Violating their rules could result in your account with that app being suspended or banned.\n\n'
        + 'Proceed at your own risk. To stop automated control at any time, press Stop in DeepSeek Harness.',
    },
  };

  /** 官方应用授权问题的呈现；回答继续走原待处理问题的 answer 通道。 */
  function AndroidApprovalComposer(props) {
    const matched = props?.matched;
    const pending = matched?.pending;
    const item = matched?.item;
    const intent = matched?.intent;
    if (!pending || !item || !intent) return null;
    const countdown = typeof props.useQuestionCard === 'function'
      ? props.useQuestionCard(pending.key, snapshot => snapshot?.autoReject)
      : undefined;
    const resolveText = value => typeof props.resolveText === 'function'
      ? props.resolveText(value)
      : resolveCuaDisplay(null, value);
    const answer = label => pending.answer({ answers: [{ id: item.id, selected: [label] }] });
    let allowLabel;
    if (intent.display === undefined) allowLabel = intent.approve;
    else if (intent.display.approve !== undefined) allowLabel = resolveText(intent.display.approve);
    const title = intent.display?.question === undefined
      ? item.question : resolveText(intent.display.question);
    let description = item.detail === undefined
      ? undefined
      : intent.display?.detail === undefined ? item.detail : resolveText(intent.display.detail);
    if (item.id === 'cua-app-access') {
      // 授权管理入口在官方 ui-cua 插件页，不在 Deck 设置。
      const sessionOnly = intent.remember === undefined;
      if (/[\u4e00-\u9fff]/.test(title)) {
        description = sessionOnly
          ? '允许后，智能体将能在本会话内查看并操作此应用。'
          : '允许后，智能体将能够查看并操作此应用。你可随时在「插件 → 自动电脑操作 → 已保存的应用权限」中管理应用权限。';
      } else if (/^[\x00-\x7F]*$/.test(title)) {
        description = sessionOnly
          ? 'Once allowed, the agent can view and operate this app for this session.'
          : 'Once allowed, the agent can view and operate this app. You can manage app permissions in Plugins → Computer use → Saved application permissions.';
      }
    }
    const warning = item.id === 'cua-app-access'
      ? (chineseDocument() ? CUA_RISK.zh : CUA_RISK.en) : undefined;
    const remember = intent.remember;
    const card = approvalCard(props, {
      requestKey: pending.key,
      ...(warning === undefined ? {} : { warning }),
      title,
      ...(description === undefined ? {} : { description }),
      ...(intent.subject === undefined ? {} : { subject: intent.subject }),
      ...(allowLabel === undefined ? {} : { allowLabel }),
      canAnswer: () => pending.snapshot().channel !== 'none' && pending.snapshot().closed !== true,
      onAllow: () => answer(intent.approve),
      onReject: () => answer(intent.reject),
      ...(remember === undefined ? {} : {
        remember: {
          onAllow: () => answer(remember.approve),
          onReject: () => answer(remember.reject),
        },
      }),
      ...(countdown === undefined ? {} : {
        rejectCountdown: { remainingMs: countdown.remainingMs, onClear: countdown.hold },
      }),
    });
    return card || React.createElement('div', { 'data-deck-cua-approval': '' },
      noticeRow({ title, detail: description || '' }));
  }

  const FIRST_USE_STYLE = {
    root: {
      display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 16px',
      width: '100%', maxWidth: 'var(--dsh-chat-content-width, 720px)', minWidth: '0',
      borderRadius: 'var(--dsw-radius-xl)', background: 'var(--dsw-specific-input-major)',
      color: 'var(--dsw-alias-label-primary)', boxSizing: 'border-box',
    },
    title: { margin: '0', fontSize: '15px', lineHeight: '22px', fontWeight: 500 },
    body: {
      margin: '0', fontSize: '13px', lineHeight: '20px',
      color: 'var(--dsw-alias-label-secondary)',
    },
    list: {
      display: 'flex', flexDirection: 'column', gap: '4px', margin: '0', padding: '0 0 0 18px',
      fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)',
    },
    actions: { display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '4px' },
  };

  const FIRST_USE_COPY = {
    zh: {
      title: '新功能：自动电脑操作',
      lead: 'DeepSeek Harness 现在可以在手机上协助你操作应用。',
      points: [
        ['按应用授权', '智能体访问任何应用前，都会先征得你的同意。'],
        ['副屏操作', '操作在 Deck 的独立副屏中完成，需要你接手时会等待。'],
        ['随时停止', '在对话中点击停止即可终止所有操作。'],
      ],
      hint: '可在「插件 → 自动电脑操作」中开启或关闭自动电脑操作，并在其中管理应用授权。',
      acknowledge: '知道了',
      countdown: seconds => '知道了 (' + seconds + 's)',
    },
    en: {
      title: 'New feature: computer use',
      lead: 'DeepSeek Harness can now operate apps on your phone for you.',
      points: [
        ['Per-app approval', 'You will be asked to approve any app before the agent accesses it.'],
        ['Separate display', 'Actions run on Deck\'s separate display and wait when you need to take over.'],
        ['Stop anytime', 'Pressing Stop in the conversation stops all operations.'],
      ],
      hint: 'Turn computer use on or off in Plugins → Computer use, and manage app permissions there.',
      acknowledge: 'Got it',
      countdown: seconds => 'Got it (' + seconds + 's)',
    },
  };

  /** 官方首次使用说明；沿用原问题的唯一答案标签和截止时间。 */
  function AndroidFirstUseComposer(props) {
    const matched = props?.matched;
    const pending = matched?.pending;
    const item = matched?.item;
    if (!pending || !item) return null;
    const copy = chineseDocument() ? FIRST_USE_COPY.zh : FIRST_USE_COPY.en;
    const countdown = typeof props.useQuestionCard === 'function'
      ? props.useQuestionCard(pending.key, snapshot => snapshot?.autoReject)
      : undefined;
    const [answered, setAnswered] = React.useState(false);
    const waiting = React.useRef(false);
    const active = React.useRef(true);
    React.useEffect(() => {
      active.current = true;
      return () => { active.current = false; };
    }, []);
    const canAnswer = () => pending.snapshot().channel !== 'none' && pending.snapshot().closed !== true;
    const submit = () => {
      if (waiting.current || !canAnswer()) return;
      waiting.current = true;
      setAnswered(true);
      const label = item.options?.[0]?.label;
      if (typeof label !== 'string' || label === '') {
        waiting.current = false;
        setAnswered(false);
        return;
      }
      void pending.answer({ answers: [{ id: item.id, selected: [label] }] }).catch(() => {
        if (!active.current || !canAnswer()) return;
        waiting.current = false;
        setAnswered(false);
      });
    };
    const hold = answered ? undefined : countdown?.hold;
    let buttonLabel = copy.acknowledge;
    if (countdown !== undefined) {
      const seconds = Math.max(0, Math.ceil(countdown.remainingMs / 1000));
      buttonLabel = copy.countdown(seconds);
    }
    return React.createElement('div', {
      'data-deck-cua-first-use': pending.key,
      style: FIRST_USE_STYLE.root,
      onMouseMove: hold,
      onFocusCapture: hold,
      onKeyDownCapture: hold,
    },
      React.createElement('h3', { style: FIRST_USE_STYLE.title }, copy.title),
      React.createElement('p', { style: FIRST_USE_STYLE.body }, copy.lead),
      React.createElement('ul', { style: FIRST_USE_STYLE.list },
        copy.points.map(point => React.createElement('li', { key: point[0] },
          React.createElement('strong', null, point[0] + '：'),
          point[1]))),
      React.createElement('p', { style: FIRST_USE_STYLE.body }, copy.hint),
      React.createElement('div', { style: FIRST_USE_STYLE.actions },
        React.createElement(Button, {
          variant: 'primary', size: 'sm', disabled: answered || !canAnswer(), onClick: submit,
        }, buttonLabel)));
  }

  /** 通过公开的 conversation.composer 扩展呈现官方问答，不另建审批请求。 */
  function installAndroidConsentUi(ctx) {
    if (!ctx || typeof ctx.inject !== 'function') return;
    try {
      ctx.inject(['uiSession'], (scope) => {
        const slots = scope.slots || ctx.slots;
        if (!slots || typeof slots.inject !== 'function') return;
        const injectFace = sessionId => ({
          keyedHooks: {
            questionCard: key => {
              const pending = scope.uiSession?.pendingInteractions?.getSnapshot?.().get(sessionId);
              return pending && pending.kind === 'question' && pending.key === key ? pending : undefined;
            },
          },
          resolveText: value => resolveCuaDisplay(scope, value),
        });
        slots.inject('conversation.composer', () => slots.register({
          name: 'conversation.composer', priority: -1,
          select: ({ pendingInteraction }) => {
            const selected = selectCuaComposer(pendingInteraction);
            return selected && selected.kind === 'approval' ? selected : null;
          },
          inject: injectFace,
        }, AndroidApprovalComposer));
        slots.inject('conversation.composer', () => slots.register({
          name: 'conversation.composer', priority: -1,
          select: ({ pendingInteraction }) => {
            const selected = selectCuaComposer(pendingInteraction);
            return selected && selected.kind === 'first-use' ? selected : null;
          },
          inject: injectFace,
        }, AndroidFirstUseComposer));
      });
    } catch (error) {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[deck] CUA consent UI unavailable:', error);
      }
    }
  }

  /**
   * 把这个 DSH 会话列表里的运行状态报给原生 WebMessage `DeckPreviewSessions`。
   *
   * 虚拟屏在 DSH 一轮回答结束后可能还留着旧画面，原生不能只等 Android 任务结束；
   * 原生副屏预览按同一份 running 状态在开启「自动隐藏」时收起小窗。
   */
  function reportPreviewSessions(ctx) {
    try {
      const bridge = window.DeckPreviewSessions;
      const list = ctx && ctx.sessions && ctx.sessions.list;
      if (!bridge || typeof bridge.postMessage !== 'function'
        || !list || typeof list.getSnapshot !== 'function' || typeof list.subscribe !== 'function') return;
      let previous = '';
      const report = () => {
        let state;
        try { state = list.getSnapshot(); } catch (error) { return; }
        if (!state || state.phase !== 'ready') return;
        const ids = Array.isArray(state.ids) ? state.ids : [];
        const byId = state.byId && typeof state.byId === 'object' ? state.byId : {};
        const active = ids.filter(id => byId[id] && byId[id].running === true);
        const update = JSON.stringify({ active });
        if (previous === update) return;
        previous = update;
        try { bridge.postMessage(update); } catch (error) { /* 页面关闭时忽略 */ }
      };
      let stop = null;
      try { stop = list.subscribe(report); } catch (error) { stop = null; }
      report();
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          try { if (typeof stop === 'function') stop(); } catch (error) { /* 已卸载 */ }
        }, 'dsh-deck-bridge.preview-sessions');
      }
    } catch (error) {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[deck] preview sessions report failed:', error);
      }
    }
  }

  // Freeze the choices for this press. Only return display labels to the app.
  function reviewRoutes(ctx, anchor, capsule) {
    const list = ctx.sessions?.list?.getSnapshot()
    if (list?.phase !== 'ready') return []
    const workspace = ctx.workspaces?.list?.getSnapshot?.()
    const archived = new Set(workspace?.archivedSessionIds || [])
    const active = list.ids.filter(id => {
      const row = list.byId[id]
      return row?.running === true && row.origin !== 'subagent' && !archived.has(id)
    })
    if (!capsule && !active.includes(anchor)) return []
    if (!active.length) {
      const workspaceId = workspace?.items?.find(w => w.sessionIds?.includes(anchor))?.workspaceId
      return [{ label: null, workspaceId }]
    }
    const ids = active.includes(anchor) ? [anchor] : active
    return ids.map(id => {
      const row = list.byId[id]
      const label = (row.title || row.displayTitle || id).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
      return { id, label: (label || id).slice(0, 96) }
    })
  }

  async function submitVoice(ctx, run, target, owns) {
    const live = () => reviewRoutes(ctx, target.id, false).some(row => row.id === target.id)
    if (target.id) {
      if (!live()) return 'changed'
    } else {
      const routes = reviewRoutes(ctx, run.anchor, run.capsule)
      if (routes.length !== 1 || routes[0].id || routes[0].workspaceId !== target.workspaceId) return 'changed'
    }
    const id = target.id ?? await ctx.sessions.create(target.workspaceId ? { workspaceId: target.workspaceId } : {})
    if (!owns() || !id) return 'changed'
    const ref = ctx.sessions.retain(id, { source: 'controllerOperation', signal: run.abort.signal })
    try {
      const binding = await ref.ready
      if (!owns() || binding.sessionId !== id || (target.id && !live())) return 'changed'
      // The reviewed utterance is the entire payload. Never submit the editor draft.
      const reply = await binding.session.prompt([{ type: 'text', text: run.text }], 'queue', run.abort.signal)
      return reply.ok ? 'sent' : 'send-failed'
    } finally {
      ref.release()
    }
  }


  // Keep audio and the reviewed utterance out of the composer draft.
  function connectVoiceReview(ctx, speech) {
    const status = window.DeckPreviewVoiceStatus;
    let current;
    const notify = (id, result) => status.postMessage(JSON.stringify({ id, status: result }));
    const end = (run, result) => {
      if (current !== run) return;
      current = undefined;
      clearTimeout(run.timer);
      run.abort.abort();
      run.chunks.length = 0;
      if (result) notify(run.id, result);
    };
    async function begin(run) {
      let remote;
      try { remote = speech(); } catch (_) { /* optional plugin is absent */ }
      if (!remote || typeof remote.catalog !== 'function' || typeof remote.transcribe !== 'function') {
        end(run, 'disabled');
        return;
      }
      run.targets = reviewRoutes(ctx, run.anchor, run.capsule);
      if (!run.targets.length || run.targets.length > 64) { end(run, 'changed'); return; }
      const result = await remote.catalog();
      if (current !== run) return;
      if (speech() !== remote) { end(run, 'changed'); return; }
      if (!result.ok) { end(run, 'unavailable'); return; }
      const catalog = result.value;
      const { providerId, language } = catalog.selection;
      const provider = catalog.providers.find(p => p.id === providerId);
      if (!['ready', 'standby', 'waking'].includes(provider?.preparation?.phase)) {
        end(run, provider?.preparation?.phase === 'unavailable' ? 'signin' : 'unprepared');
        return;
      }
      run.remote = remote;
      run.selection = { providerId, language };
      run.maxBytes = Math.min(catalog.maxAudioBytes, 44 + 32000 * Math.min(60, catalog.maxDurationSeconds));
      if (!Number.isFinite(run.maxBytes) || run.maxBytes <= 44) { end(run, 'unavailable'); return; }
      run.phase = 'ready';
      notify(run.id, 'ready');
    }
    async function finish(run) {
      run.phase = 'transcribing';
      const audioBase64 = run.chunks.join('');
      run.chunks.length = 0;
      if (!audioBase64 || audioBase64.length % 4 !== 0 ||
          audioBase64.length / 4 * 3 - (audioBase64.match(/=*$/)[0].length) > run.maxBytes) {
        end(run, 'invalid');
        return;
      }
      // A provider change must never redirect an existing recording to another service.
      if (speech() !== run.remote) { end(run, 'changed'); return; }
      const result = await run.remote.catalog();
      if (current !== run) return;
      if (speech() !== run.remote || !result.ok || result.value.selection.providerId !== run.selection.providerId ||
          result.value.selection.language !== run.selection.language) {
        end(run, 'changed');
        return;
      }
      const answer = await run.remote.transcribe({ ...run.selection, audioBase64 }, run.abort.signal);
      if (current !== run) return;
      if (speech() !== run.remote) { end(run, 'changed'); return; }
      if (!answer.ok) {
        end(run, answer.error?.details?.code === 'sign-in-required' ? 'signin' : 'unavailable');
        return;
      }
      const text = answer.value.text;
      if (!text?.trim()) { end(run, 'empty'); return; }
      if (text.length > 8192) { end(run, 'invalid'); return; }
      run.text = text;
      run.phase = 'review';
      clearTimeout(run.timer);
      run.timer = setTimeout(() => end(run, 'timeout'), 90000);
      status.postMessage(JSON.stringify({
        id: run.id, status: 'review', text, targets: run.targets.map(row => row.label),
      }));
    }
    function message(event) {
      // Android WebView.postWebMessage has no Window source. Ignore messages
      // from tabs, frames, DOM events and every other session.
      if (!event.isTrusted || event.source != null || typeof event.data !== 'string' ||
          event.data.length > 65536) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch (_) { return; }
      if (msg?.type !== 'deck-voice-review') return;
      if (typeof msg.session !== 'string' || msg.session.length > 512 ||
          typeof msg.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(msg.id)) return;
      if (msg.action === 'begin') {
        if (current) { if (msg.id !== current.id) notify(msg.id, 'busy'); return; }
        const run = { id: msg.id, anchor: msg.session, capsule: msg.capsule === true, phase: 'starting', chunks: [], length: 0, abort: new AbortController() };
        current = run;
        run.timer = setTimeout(() => end(run, 'timeout'), 160000);
        begin(run).catch(() => end(run, 'unavailable'));
        return;
      }
      const run = current;
      if (!run || run.id !== msg.id || run.anchor !== msg.session) return;
      if (msg.action === 'cancel') { end(run); return; }
      if (msg.action === 'confirm' && run.phase === 'review') {
        const target = typeof msg.chunk === 'string' && /^(0|[1-9][0-9]?)$/.test(msg.chunk) && run.targets[Number(msg.chunk)];
        if (!target) { end(run, 'changed'); return; }
        run.phase = 'sending';
        clearTimeout(run.timer);
        run.timer = setTimeout(() => end(run, 'send-failed'), 30000);
        submitVoice(ctx, run, target, () => current === run)
          .then(result => end(run, result), () => end(run, 'send-failed'));
        return;
      }
      if (run.phase !== 'ready') return;
      if (msg.action === 'finish') {
        finish(run).catch(() => end(run, 'unavailable'));
      } else if (msg.action === 'audio') {
        const chunk = msg.chunk;
        if (typeof chunk !== 'string' || !chunk.length || chunk.length > 49152 ||
            run.chunks.length >= 64 || run.length + chunk.length > 4 * Math.ceil(run.maxBytes / 3) ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk) || run.padded) { end(run, 'invalid'); return; }
        run.chunks.push(chunk);
        run.length += chunk.length;
        run.padded = chunk.endsWith('=');
      }
    }
    window.addEventListener('message', message);
    return () => {
      window.removeEventListener('message', message);
      if (current) end(current, 'closed');
    };
  }

  function ActiveComposer({ sessionId }) {
    React.useEffect(() => {
      if (!sessionId) return;
      const bridge = window.DeckPreviewSessions;
      bridge.postMessage(JSON.stringify({ opened: sessionId }));
      return () => bridge.postMessage(JSON.stringify({ closed: sessionId }));
    }, [sessionId]);
    return null;
  }

  /** 把插件挂到 DSH 的原生插槽上：设置分区、配置文件动作、手机工具视图、授权 dock。 */
  function apply(ctx) {
    installCuaPreviewSync(ctx);
    installAndroidConsentUi(ctx);
    reportPreviewSessions(ctx);
    if (window.DeckPreviewSessions) {
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'deck-active-composer', order: 32,
        inject: sessionId => ({ sessionId }),
      }, ActiveComposer));
    }
    if (window.DeckPreviewVoiceStatus) {
      // Follow the official bundle's remote lifetime without making it mandatory.
      let speech;
      ctx.inject(['remote.speech'], scope => {
        const service = scope.remote.speech;
        speech = service;
        scope.effect(() => () => { if (speech === service) speech = undefined; });
      });
      if (ctx.sessions && typeof ctx.effect === 'function') {
        ctx.effect(() => connectVoiceReview(ctx, () => speech), 'dsh-deck-bridge.voice-review');
      }
    }
    let manager;
    if (typeof ctx.inject === 'function') ctx.inject(['remote.pluginManager'], scope => {
      const service = scope.remote?.pluginManager;
      if (!service) return;
      manager = service;
      scope.effect(() => () => { if (manager === service) manager = undefined; });
    });
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'app', order: -100, label: () => 'Deck 设置'
    }, () => AppSettingsSection(ctx, () => manager)));
    const documentBridge = window.DeckSettingsDocumentBridge;
    if (documentBridge && typeof documentBridge.postMessage === 'function') {
      ctx.slots.inject('settings.action', () => ctx.slots.register({
        name: 'settings.action', id: 'deck-settings-document',
      }, SettingsDocumentModal));
    }
    const handoffBridge = window.DeckPhoneHandoffBridge;
    if (handoffBridge && typeof handoffBridge.postMessage === 'function') {
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
        name: 'tool.call.toolview', key: 'mcp__deck_phone__hand_to_user',
        inject: sessionId => ({
          sessionId,
          openHandoff: callId => handoffBridge.postMessage(JSON.stringify({ sessionId, callId })),
        }),
      }, PhoneHandoffToolView));
    }
    // 副屏租约：手机被别的会话占着时，被挂起的那个会话自己出卡片（强行接管/继续等待）。
    if (hasBridge('getPhoneTakeover') && hasBridge('acceptPhoneTakeover')) {
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'deck-phone-lease', order: 31,
        inject: sessionId => ({ sessionId }),
      }, PhoneLeaseDock));
    }
    // 分享导入：原生桥只投递批次，界面是挂在会话 frame 里的原生 Modal 组件。
    if (shareBridge() !== null) {
      ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
        name: 'conversation.hero.frame', id: 'deck-share-intake', order: 100,
      }, function DeckShareLayer(props) {
        return React.createElement(React.Fragment, null, props.children,
          React.createElement(ShareIntakeModal, { ctx }));
      }));
    }
  }

  return { apply, inject };
}});
