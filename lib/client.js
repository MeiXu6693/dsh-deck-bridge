/**
 * dsh-deck-bridge — DSH Web「Deck 设置」分区。
 *
 * Deck 设置、配置文件编辑和分享导入。滑动/返回导航由 dsh-deck-touch
 * 独立负责，这里不再安装 window.DeckShellNav。
 *
 * 控件全部用 DSH 原生组件库 @deepseek-ai/dsh-client-ui-primitives（Button / Switch /
 * StateDot / SegmentedControl / 图标），与原生设置页在同一份实现上渲染；行容器沿用
 * 原生 settings column 的几何：16px 上下内边距 + 0.5px 分隔线（每组最后一行去掉）、
 * 标题 14/22、说明 12/18、组标题 14/22/500。颜色只用 --dsw-alias-* token。
 *
 * 权限清单和状态来自原生桥。点击权限项后由 Android 处理授权，
 * 通道切换调 setUpdateChannel(latest|alpha)，下载进度由 update.phase/received/total 轮询。
 */
window.__ModuleLoader__.load({id:`dsh-deck-bridge`,factory:require=>{
  const React = require('react');
  const {
    Button, IconChevronRightOutlineRegular, Modal, SegmentedControl, StateDot, Switch,
  } = require('@deepseek-ai/dsh-client-ui-primitives');
  const inject = ['slots', 'remote', 'remote.session', 'sessions', 'uiWorkspace', 'workspaces'];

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

  /** 状态点到原生 StateDot 语义的映射：ok=done / warn=warning / idle=idle。 */
  const DOT_STATE = { ok: 'done', warn: 'warning', idle: 'idle' };

  /** 只保留布局与排版：控件外观交给原生 primitives。 */
  const S = {
    root: {
      display: 'flex', flexDirection: 'column', gap: '24px',
      width: '100%', maxWidth: '720px', minWidth: '0', boxSizing: 'border-box',
      color: 'var(--dsw-alias-label-primary)',
    },
    group: { display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '0' },
    groupTitle: {
      margin: 0, fontSize: '14px', lineHeight: '22px', fontWeight: 500,
      color: 'var(--dsw-alias-label-primary)',
    },
    rows: { display: 'flex', flexDirection: 'column', minWidth: '0' },
    row: {
      display: 'flex', alignItems: 'center', gap: 'clamp(12px, 3vw, 24px)',
      minWidth: '0', padding: '16px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
    },
    rowText: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '4px' },
    rowTitle: {
      fontSize: '14px', lineHeight: '22px',
      color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere',
    },
    rowDesc: {
      fontSize: '12px', lineHeight: '18px',
      color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere',
    },
    value: {
      flex: 'none', display: 'inline-flex', alignItems: 'center', gap: '6px',
      fontSize: '14px', lineHeight: '22px', color: 'var(--dsw-alias-label-secondary)',
    },
    control: { flex: 'none', display: 'inline-flex', alignItems: 'center' },
    chevron: {
      flex: 'none', display: 'inline-flex', alignItems: 'center',
      color: 'var(--dsw-alias-label-tertiary)',
    },
    note: {
      margin: 0, fontSize: '12px', lineHeight: '18px',
      color: 'var(--dsw-alias-label-tertiary)',
    },
    noteError: {
      margin: 0, fontSize: '12px', lineHeight: '18px',
      color: 'var(--dsw-alias-state-error-primary)',
    },
  };
  S.rowLast = Object.assign({}, S.row, { borderBottom: 'none' });
  S.rowButton = Object.assign({}, S.row, {
    width: '100%', boxSizing: 'border-box', background: 'transparent',
    border: 'none', borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
    fontFamily: 'inherit', fontSize: 'inherit', textAlign: 'left',
    color: 'inherit', cursor: 'pointer',
  });
  S.rowButtonLast = Object.assign({}, S.row, {
    width: '100%', boxSizing: 'border-box', background: 'transparent',
    border: 'none', borderBottom: 'none', fontFamily: 'inherit', fontSize: 'inherit',
    textAlign: 'left', color: 'inherit', cursor: 'pointer',
  });

  /** 行右侧的状态文案；tone 为空时只显示文字。 */
  function valueNode(props) {
    return React.createElement('span', { style: S.value },
      props.tone ? React.createElement(StateDot, { state: DOT_STATE[props.tone] || 'idle' }) : null,
      React.createElement('span', null, props.value),
      props.chevron
        ? React.createElement('span', { style: S.chevron, 'aria-hidden': 'true' },
            React.createElement(IconChevronRightOutlineRegular, { size: 16 }))
        : null);
  }

  /**
   * 一条设置行：左标题/说明，右侧状态、原生按钮、自定义控件（通道切换）或箭头。
   * 带 onClick 的行整行就是按钮（权限行点击即去授权），last 决定去掉分隔线。
   */
  function Row(props) {
    const text = React.createElement('div', { style: S.rowText },
      React.createElement('div', { style: S.rowTitle }, props.title),
      props.desc ? React.createElement('div', { style: S.rowDesc }, props.desc) : null);
    const trailing = props.action
      ? React.createElement('span', { style: S.control },
          React.createElement(Button, {
            variant: 'outline',
            size: 'sm',
            onClick: props.action.onClick,
          }, props.action.label))
      : props.control
        ? React.createElement('span', { style: S.control }, props.control)
        : valueNode({ value: props.value, tone: props.tone, chevron: props.onClick != null });
    const base = {
      key: props.title,
      'data-deck-row': '',
      style: props.last
        ? (props.onClick ? S.rowButtonLast : S.rowLast)
        : (props.onClick ? S.rowButton : S.row),
    };
    if (props.onClick) {
      return React.createElement('button',
        Object.assign({ type: 'button', onClick: props.onClick }, base), text, trailing);
    }
    return React.createElement('div', base, text, trailing);
  }

  /** 开关行：原生 Switch（自带 role=switch / aria-checked / 焦点环）。 */
  function SwitchRow(props) {
    return React.createElement('div', {
      key: props.title,
      'data-deck-row': '',
      style: props.last ? S.rowLast : S.row,
    },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.rowTitle }, props.title),
        props.desc ? React.createElement('div', { style: S.rowDesc }, props.desc) : null),
      React.createElement('span', { style: S.control },
        React.createElement(Switch, {
          checked: props.checked,
          onChange: props.onChange,
          label: props.title,
        })));
  }

  /** 一组设置：14/22/500 组标题 + 行列表 + 可选脚注。 */
  function Group(props) {
    return React.createElement('div', { key: props.title, style: S.group },
      React.createElement('h3', { style: S.groupTitle }, props.title),
      React.createElement('div', { style: S.rows }, props.rows),
      props.note ? React.createElement('p', { style: props.failed ? S.noteError : S.note }, props.note) : null);
  }

  /** 下载进度的一句话状态，给通道组做脚注。 */
  function updateNote(update) {
    const phase = update.phase || 'idle';
    const total = Number(update.total) || 0;
    const received = Number(update.received) || 0;
    const percent = total > 0 ? Math.max(0, Math.min(100, Math.round(received * 100 / total))) : 0;
    const label = update.message || '';
    if (phase === 'checking') return label || '正在解析版本…';
    if (phase === 'downloading') return (label || '正在下载') + (percent > 0 ? ' · ' + percent + '%' : '');
    if (phase === 'installing') return (label || '正在安装运行时…') + (percent > 0 ? ' · ' + percent + '%' : '');
    if (phase === 'done') return update.message || '已完成';
    if (phase === 'failed') return '失败：' + (update.message || '未知错误');
    return '';
  }

  const updateItems = [
    ['runtime', 'DSH 运行时'],
    ['plugins', 'Deck 插件组合包'],
    ['apk', 'APP 版本'],
  ];
  const updateLabels = {
    idle: '尚未检查', checking: '检查中…', checkfailed: '检查失败', current: '已是最新',
    unavailable: '无可用安装包', available: '可更新', queued: '待下载',
    downloading: '下载中…', applying: '应用中…', done: '已更新', failed: '更新失败',
    waiting: '等待安装', permission: '已下载', opening: '打开安装器…', install: '等待确认',
  };
  const updateInProgress = new Set(['checking', 'queued', 'downloading', 'applying', 'waiting', 'permission', 'opening', 'install']);
  const canDownload = row => row.phase === 'available' || row.phase === 'failed';
  /** 真正会自己往前走的阶段；等待安装那几个不算。 */
  const livePhases = new Set(['checking', 'queued', 'downloading', 'applying']);
  /** 这一轮更新还在不在跑：弹窗关掉也要继续刷新、继续显示。 */
  function liveUpdate(updates) {
    return Boolean(updates && (updates.npmRunning ||
      Object.values(updates.rows || {}).some(row => livePhases.has(row.phase))));
  }
  /** 设置页脚注：更新在跑时显示正在处理哪一项，弹窗关着也看得到。 */
  function deckUpdateNote(updates) {
    const rows = updates?.rows || {};
    const names = { bridge: 'Deck 设置插件', touch: 'Deck 触控插件', runtime: 'DSH 运行时', apk: 'APP' };
    const running = Object.keys(names).filter(key => rows[key] && livePhases.has(rows[key].phase));
    if (!running.length) return '';
    const key = running.find(item => item === 'runtime') || running[0];
    const row = rows[key] || {};
    const percent = row.total > 0 ? Math.round(row.received * 100 / row.total) + '%' : '';
    const version = row.version ? (row.current ? row.current + ' → ' + row.version : row.version) : '';
    const detail = row.message || percent;
    return '更新中：' + [names[key], version, detail].filter(Boolean).join(' · ') +
      (running.length > 1 ? '（共 ' + running.length + ' 项）' : '');
  }

  function summarizePlugins(rows) {
    if (rows.plugins) return rows.plugins;
    const plugins = [rows.bridge || {}, rows.touch || {}];
    const priorities = ['applying', 'downloading', 'queued', 'checking', 'checkfailed', 'failed', 'available', 'idle', 'done', 'current'];
    const active = priorities.map(phase => plugins.find(row => (row.phase || 'idle') === phase)).find(Boolean) || {};
    const available = plugins.filter(canDownload).length;
    return {
      ...active,
      current: '',
      version: '',
      summary: active.phase === 'available' ? available + ' 项可更新' : '',
    };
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
   * 一行更新状态：第一行是相位/百分比/版本，第二行是原生给的细节计数。
   * 原生对 npm 阶段不报字节，只报「已下载 N 个归档、已解包 M 个包」；
   * 以前这些只塞进 title（悬停提示），手机上根本看不到。
   */
  function UpdateLine({ title, row, action }) {
    const phase = row.phase || 'idle';
    const progress = phase === 'downloading' || phase === 'applying';
    const percent = row.total > 0 ? Math.min(100, Math.round(row.received * 100 / row.total)) : null;
    const downloaded = progress && percent === null ? formatBytes(row.received) : '';
    const status = row.summary || (progress
      ? (percent !== null ? percent + '%' : downloaded ? '已下载 ' + downloaded : updateLabels[phase])
      : updateLabels[phase]);
    const version = row.current
      ? row.current + (row.version && row.version !== row.current ? ' → ' + row.version : '')
      : row.version || '';
    const detail = [status, version].filter(Boolean).join(' · ');
    const note = row.message && row.message !== detail ? row.message : '';
    return React.createElement('div', {
      key: title, 'data-deck-row': '',
      style: { ...S.row, padding: '8px 0', gap: '8px', minHeight: '34px' },
    },
      React.createElement('span', {
        style: { ...S.rowTitle, flex: 'none', whiteSpace: 'nowrap' },
      }, title),
      React.createElement('div', {
        title: note ? detail + ' · ' + note : detail,
        style: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1', minWidth: '0' },
      },
        React.createElement('div', {
          style: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: '0' },
        },
          React.createElement('span', {
            style: { ...S.rowDesc, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
            'aria-label': note ? detail + ' · ' + note : detail,
          }, detail),
          progress && React.createElement('progress', {
            'aria-label': title + ' 更新进度',
            style: { flex: 'none', inlineSize: '44px', blockSize: '5px' },
            ...(percent !== null ? { value: percent, max: 100 } : {}),
          })),
        note && React.createElement('span', {
          style: { ...S.rowDesc, fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' },
        }, note)),
      action && React.createElement(Button, { variant: 'outline', size: 'sm', onClick: action.run }, action.label));
  }

  function UpdateDialog({ selectedChannel, updates, supported, onClose, check, start, notice }) {
    const rows = updates?.rows || {};
    const targets = { runtime: rows.runtime || {}, plugins: summarizePlugins(rows), apk: rows.apk || {} };
    const busy = updates?.npmRunning || Object.values(rows).some(row =>
      ['checking', 'downloading', 'opening', 'install'].includes(row.phase));
    const running = updates?.npmRunning || Object.values(rows).some(row => updateInProgress.has(row.phase));
    const sameChannel = updates?.channel === selectedChannel;
    const updateKeys = rows.plugins ? ['plugins', 'runtime', 'apk'] : ['bridge', 'touch', 'runtime', 'apk'];
    const canUpdateAll = sameChannel && updateKeys.every(key =>
      rows[key] && !['idle', 'checking', 'checkfailed'].includes(rows[key].phase)) &&
      Object.values(rows).some(canDownload);
    return React.createElement(Modal, {
      open: true, title: '检查更新', closeLabel: '关闭', onClose,
      footer: supported && React.createElement(React.Fragment, null,
        React.createElement(Button, { variant: 'outline', onClick: check, disabled: busy || running }, '重新检查'),
        React.createElement(Button, {
          variant: 'primary', onClick: () => start('all'), disabled: !canUpdateAll || running,
        }, '一键更新')),
    }, !supported
      ? React.createElement('p', { style: S.note }, '当前 APK 缺少更新接口，需要 Deck 0.1.57 或以上。')
      : React.createElement(React.Fragment, null,
        notice && React.createElement('p', { style: { ...S.note, marginBottom: '4px' }, role: 'status' }, notice),
        running && React.createElement('p', { style: { ...S.note, marginBottom: '4px' } },
          '关掉这个弹窗不会中断更新，随时可以回来查看进度。'),
        ...updateItems.map(([key, title]) => {
          const row = targets[key];
          const canContinue = key === 'apk' && row.phase === 'permission';
          const action = sameChannel && (canDownload(row) || canContinue)
            ? { label: canContinue ? '继续安装' : row.phase === 'failed' ? '重试' : '更新', run: () => start(key) }
            : null;
          return UpdateLine({ title, row, action });
        })));
  }

  function AppSettingsSection() {
    const [settings, setSettings] = React.useState(readSettings);

    const [floatingOpen, setFloatingOpen] = React.useState(false);
    const [volumeKeyOpen, setVolumeKeyOpen] = React.useState(false);
    const [updateDialog, setUpdateDialog] = React.useState(null);
    const [updateNotice, setUpdateNotice] = React.useState('');
    const refresh = () => { setSettings(readSettings()); };

    React.useEffect(() => {
      // 打开设置页先重查手机/Shizuku 状态：原生是异步刷新的，稍后再读一次。
      callBridge('refreshPhoneStatus');
      const first = setTimeout(refresh, 900);
      const second = setTimeout(refresh, 2400);
      return () => { clearTimeout(first); clearTimeout(second); };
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
    const update = state.update || {};
    const deckUpdates = state.deckUpdates;
    const live = liveUpdate(deckUpdates);
    const updateSupported = typeof window.DeckShellBridge?.checkDeckUpdates === 'function' &&
      typeof window.DeckShellBridge?.downloadDeckUpdate === 'function';
    const npmBusy = deckUpdates?.npmRunning || Object.values(deckUpdates?.rows || {}).some(row => row.phase === 'checking');
    const busy = update.phase === 'checking' || update.phase === 'downloading' || update.phase === 'installing';

    React.useEffect(() => {
      // 下载/替换期间每秒读一次进度；npm 更新在跑时（弹窗关着）也继续刷新。
      if (!busy && !live && !updateDialog) return undefined;
      const timer = setInterval(refresh, 700);
      return () => { clearInterval(timer); };
    }, [busy, live, updateDialog]);

    const act = (method, ...args) => {
      callBridge.apply(null, [method].concat(args));
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
    };

    const host = state.host || {};
    const phone = typeof state.phone === 'string' && state.phone ? state.phone : '不可用';
    const phoneControl = state.phoneControl || {};
    const previewAutoHide = state.previewAutoHide === true;
    const phoneTone = phoneControl.enabled === false ? 'idle'
      : phoneControl.ready === true || phone === '运行中' ? 'ok' : phone === '连接中' ? 'warn' : 'idle';
    const permissionGroups = Array.isArray(state.permissionGroups) ? state.permissionGroups : [];
    const channel = state.runtimeChannel || (state.runtimeVersion
      ? (/-alpha(?:[.-]|$)/i.test(state.runtimeVersion) ? 'alpha' : 'latest')
      : (state.updateChannel === 'alpha' ? 'alpha' : 'latest'));
    const updateFailed = update.phase === 'failed' ||
      Object.values(deckUpdates?.rows || {}).some(row => row.phase === 'failed');
    const note = [updateNote(update), deckUpdateNote(deckUpdates)].filter(Boolean).join('；');

    const checkUpdates = (target) => {
      if (!updateSupported) return;
      const accepted = callBridge('checkDeckUpdates', target);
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
      const inProgress = liveUpdate(latest);
      const target = requestedChannel || (inProgress && latest.channel) || channel;
      setUpdateDialog(target);
      setUpdateNotice('');
      if (!inProgress || target !== latest.channel) checkUpdates(target);
    };
    const startDownload = (key) => {
      const accepted = callBridge('downloadDeckUpdate', key) === true;
      setUpdateNotice(accepted ? '' : '无法开始，更新状态可能已变化');
      refresh();
    };

    const toggleAutoHide = () => {
      const next = !previewAutoHide;
      // 先在本地生效再写原生，不整页刷新。
      setSettings(Object.assign({}, state, { previewAutoHide: next }));
      callBridge('setPreviewAutoHide', next);
    };
    const floatingRows = [
      ['悬浮窗是否显示', '任务悬浮胶囊', 'floatingVisible'],
      ['副屏是否显示', '任务画面的预览小窗', 'previewVisible'],
      ['APP外副屏是否显示', '离开 Deck 后也显示副屏预览', 'previewOutside'],
      ['副屏自动消失', '任务结束后收起预览小窗', 'previewAutoHide'],
    ];
    const floatingEntry = (last) => Row({
      title: '悬浮窗设置', desc: '管理悬浮窗和副屏预览', onClick: () => setFloatingOpen(true), last,
    });
    const toggleVolumeKeyDarkScreen = () => {
      const next = !state.volumeKeyDarkScreen;
      if (callBridge('setVolumeKeyDarkScreen', next) === true) {
        setSettings(Object.assign({}, state, { volumeKeyDarkScreen: next }));
      }
    };
    const changeChannel = (next) => {
      if (!busy && !npmBusy && next !== channel) openUpdates(next);
    };

    return React.createElement('section', {
      'aria-label': 'Deck 设置',
      'data-deck-settings': 'app',
      style: S.root,
    },
      Group({ title: '连接', rows: [
        Row({
          title: 'DSH 连接',
          desc: '本机 DSH 运行时',
          value: host.alive ? '运行中' : '未连接',
          tone: host.alive ? 'ok' : 'idle',
          last: false,
        }),
        Row({
          title: '手机连接',
          desc: '管理手机控制权限和连接详情',
          value: phone,
          tone: phoneTone,
          onClick: () => { act('requestPermission', 'phoneHelper'); },
          last: true,
        }),
      ]}),

      ...permissionGroups.map(group => Group({
        title: group.title,
        rows: group.rows.map((permission, index) => permission.key === 'overlay'
          ? floatingEntry(index === group.rows.length - 1) : Row({
          title: permission.title,
          desc: permission.detail,
          value: permission.status,
          tone: permission.enabled ? 'ok' : 'idle',
          onClick: () => { act('requestPermission', permission.key); },
          last: index === group.rows.length - 1,
        })),
      })),

      Group({ title: '能力', rows: [
        Row({ title: '画中画', desc: '离开 Deck 后继续查看任务', value: state.pip === false ? '已关闭' : '已开启', tone: state.pip === false ? 'idle' : 'ok', last: false }),
        Row({ title: 'Teach', desc: '演示一次即生成技能', value: state.teach === false ? '已关闭' : '已开启', tone: state.teach === false ? 'idle' : 'ok', last: false }),
        ...(!permissionGroups.some(group => group.rows.some(row => row.key === 'overlay')) ? [floatingEntry(false)] : []),
        ...(typeof state.volumeKeyDarkScreen === 'boolean' ? [Row({
          title: '音量键熄屏',
          value: state.volumeKeyDarkScreen ? '已开启' : '已关闭',
          tone: state.volumeKeyDarkScreen ? 'ok' : 'idle',
          onClick: () => setVolumeKeyOpen(true),
        })] : []),
        Row({
          title: '自动归档会话',
          desc: '已停用',
          value: '已关闭',
          tone: 'idle',
          last: true,
        }),
      ]}),

      Group({
        title: '诊断与关于',
        rows: [
          Row({ title: 'APP 版本', value: state.version || '未知' }),
          React.createElement('div', {
            key: 'runtime', 'data-deck-row': '',
            style: { ...S.row, display: 'block', padding: '12px 0' },
          },
            React.createElement('div', { style: S.rowTitle }, 'DSH 运行时'),
            React.createElement('div', {
              style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginTop: '4px' },
            },
              React.createElement('span', {
                style: { ...S.rowDesc, flex: '1', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
                title: state.runtimeVersion || '未知',
              }, state.runtimeVersion || '未知'),
              React.createElement(SegmentedControl, {
                id: 'deck-runtime-channel', value: updateDialog || channel, label: '运行时通道',
                options: [{ value: 'latest', label: 'latest' }, { value: 'alpha', label: 'alpha' }],
                onChange: changeChannel, disabled: busy || npmBusy,
              }),
              React.createElement(Button, {
                variant: 'outline', size: 'sm', onClick: () => openUpdates(),
              }, '检查更新'))),
          Row({
            title: '系统设置', desc: '打开 Android 应用信息', last: true,
            action: { label: '打开', onClick: () => act('openSystemSettings') },
          }),
        ],
        note, failed: updateFailed,
      }),
      updateDialog && UpdateDialog({
        selectedChannel: updateDialog, updates: deckUpdates, supported: updateSupported, notice: updateNotice,
        onClose: () => setUpdateDialog(null), check: () => checkUpdates(updateDialog), start: startDownload,
      }),
      volumeKeyOpen && React.createElement(Modal, {
        open: true, title: '音量键熄屏', closeLabel: '关闭', onClose: () => setVolumeKeyOpen(false),
        footer: React.createElement(Button, { onClick: () => setVolumeKeyOpen(false) }, '完成'),
      },
        SwitchRow({
          title: '音量键熄屏', desc: '在手机控制任务中使用。需要开启 Deck 无障碍服务。',
          checked: state.volumeKeyDarkScreen, onChange: toggleVolumeKeyDarkScreen,
          last: !['ScreenOff', 'Overlay'].includes(state.darkScreenMode),
        }),
        ['ScreenOff', 'Overlay'].includes(state.darkScreenMode) && Row({
          title: '音量键方案',
          desc: state.darkScreenMode === 'Overlay' ? '透明遮罩将亮度降至最低。' : '物理熄屏需要已连接且支持此功能的助手。',
          control: React.createElement(SegmentedControl, {
            id: 'deck-volume-key-mode', label: '音量键方案', value: state.darkScreenMode,
            options: [{ value: 'ScreenOff', label: '熄屏' }, { value: 'Overlay', label: '透明遮罩' }],
            onChange: (next) => {
              if (callBridge('setDarkScreenMode', next) === true) {
                setSettings(Object.assign({}, state, { darkScreenMode: next }));
              }
            },
          }),
          last: true,
        })),
      floatingOpen && React.createElement(Modal, {
        open: true, title: '悬浮窗设置', closeLabel: '关闭', onClose: () => setFloatingOpen(false),
        footer: React.createElement(React.Fragment, null,
          React.createElement(Button, { variant: 'outline', onClick: () => act('requestPermission', 'overlay') }, '系统悬浮窗权限'),
          React.createElement(Button, { onClick: () => setFloatingOpen(false) }, '完成')),
      }, ...floatingRows.map(([title, desc, key], index) => {
        const last = index === floatingRows.length - 1;
        if (typeof state[key] !== 'boolean') return Row({ title, desc: '请更新 Deck 客户端', last });
        return SwitchRow({
          title, desc, checked: state[key], last,
          onChange: () => {
            if (key === 'previewAutoHide') { toggleAutoHide(); return; }
            const next = !state[key];
            if (callBridge('setFloatingPreference', key, next) === true) {
              setSettings(Object.assign({}, state, { [key]: next }));
            }
          },
        });
      })));
  }

  let settingsRequestId = 0;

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
    }, panel.loading ? React.createElement('div', { role: 'status' }, copy.loading)
      : panel.failed ? React.createElement('div', { role: 'alert' }, copy.readError)
        : React.createElement(React.Fragment, null,
          React.createElement('textarea', {
            'aria-label': copy.title,
            spellCheck: false,
            autoCorrect: 'off',
            autoCapitalize: 'off',
            readOnly: busy || panel.saved,
            value: draft,
            onChange: event => setDraft(event.target.value),
            style: {
              boxSizing: 'border-box', width: '100%', height: 'min(44vh, 360px)', minHeight: '150px',
              resize: 'vertical', padding: '10px 12px', font: '12px/1.55 monospace',
              border: '1px solid var(--dsw-alias-border-divider)', borderRadius: 'var(--dsw-radius-md)',
              background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
            },
          }),
          notice && React.createElement('div', { role: notice.success ? 'status' : 'alert', style: { marginTop: '8px' } }, notice.text)));
  }

  // ---- 分享导入 ----
  // 原生 ShareIntake 把系统分享复制成一批文件；这里只用 DSH 自己的上传和
  // session API 送进会话，界面是 DSH 样式的覆盖层，不新增插件。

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
      return value && typeof value === 'object' ? value : null;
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
    const total = Number(file.bytes) || 0;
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

  /** typert remote 统一返回 { ok, value }；本地直调返回裸值。 */
  function unwrap(result, failureMessage) {
    if (result?.ok === false) throw new Error(result.error?.message || failureMessage);
    return result?.ok === true ? result.value : result;
  }

  function logShare(label, value) {
    try {
      if (!window.console || typeof window.console.log !== 'function') return;
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      window.console.log('[deck-share] ' + label + ' ' + String(text).slice(0, 500));
    } catch (error) {
      // ignore
    }
  }

  async function addToComposer(sessionId, files, text) {
    // Navigation opens and binds the session asynchronously. Only its mounted
    // main composer may acknowledge the transfer.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const detail = { sessionId, files, text, result: undefined };
      document.dispatchEvent(new CustomEvent('deck-composer-share', { detail }));
      if (detail.result === null) return;
      if (detail.result !== undefined) throw new Error(detail.result);
      await new Promise(resolve => window.setTimeout(resolve, 100));
    }
    throw new Error('目标会话暂时无法接收分享，请重试或选择其他会话');
  }

  function node(tag, style, text) {
    const element = document.createElement(tag);
    if (style) Object.assign(element.style, style);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  const SHARE_STYLE = {
    mask: { position: 'fixed', inset: '0', zIndex: '2147483000', background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
    card: { width: 'min(560px, 100%)', maxHeight: '80vh', display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-bg-l1, #ffffff)', color: 'var(--dsw-alias-label-primary, #111111)', borderRadius: '16px', boxShadow: '0 24px 64px rgba(0,0,0,0.28)', overflow: 'hidden' },
    head: { padding: '20px 20px 6px', fontSize: '17px', fontWeight: '600' },
    body: { padding: '6px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' },
    row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '6px 0' },
    name: { fontSize: '14px', lineHeight: '20px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    meta: { fontSize: '12px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary, #888888)' },
    label: { fontSize: '12px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary, #888888)', marginTop: '6px' },
    target: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', borderRadius: '10px', cursor: 'pointer', border: '1px solid transparent' },
    dot: { width: '14px', height: '14px', borderRadius: '50%', border: '1.5px solid var(--dsw-alias-label-tertiary, #888888)', flex: 'none', boxSizing: 'border-box' },
    foot: { display: 'flex', alignItems: 'center', gap: '8px', padding: '14px 20px', justifyContent: 'flex-end' },
    hint: { flex: '1', fontSize: '12px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary, #888888)', overflow: 'hidden', textOverflow: 'ellipsis' },
    ghost: { border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-primary, #111111)', font: 'inherit', padding: '8px 14px', borderRadius: '10px', cursor: 'pointer' },
    primary: { border: 'none', background: 'var(--dsw-alias-label-primary, #111111)', color: 'var(--dsw-alias-label-primary-inverted, #ffffff)', font: 'inherit', padding: '8px 16px', borderRadius: '10px', cursor: 'pointer' },
  };

  function showShare(ctx) {
    const bridge = shareBridge();
    const batch = readShare();
    if (bridge === null || batch === null) return;
    if (document.querySelector('[data-deck-share]') !== null) return;

    const files = Array.isArray(batch.files) ? batch.files : [];
    const failures = Array.isArray(batch.failures) ? batch.failures : [];
    const token = typeof batch.token === 'string' ? batch.token : '';
    const options = [];
    let selected = 'new';
    let newSessionId;
    let busy = false;

    const mask = node('div', SHARE_STYLE.mask);
    mask.setAttribute('data-deck-share', '1');
    const card = node('div', SHARE_STYLE.card);
    mask.appendChild(card);
    card.appendChild(node('div', SHARE_STYLE.head, '导入到 Deck'));
    const body = node('div', SHARE_STYLE.body);
    card.appendChild(body);

    files.forEach((file, index) => {
      const row = node('div', SHARE_STYLE.row);
      const text = node('div', { minWidth: '0' });
      text.appendChild(node('div', SHARE_STYLE.name, file.name || ('文件 ' + (index + 1))));
      const meta = node('div', SHARE_STYLE.meta, sizeText(file.bytes));
      text.appendChild(meta);
      row.appendChild(text);
      body.appendChild(row);
    });
    failures.forEach((failure) => {
      const reason = failure.reason === 'too_large' ? '超过大小上限' : '读取失败';
      body.appendChild(node('div', SHARE_STYLE.meta, (failure.name || '文件') + ' 未收下：' + reason));
    });

    body.appendChild(node('div', SHARE_STYLE.label, '导入到'));
    const targets = node('div', { display: 'flex', flexDirection: 'column', gap: '2px' });
    body.appendChild(targets);

    function addOption(id, title, detail) {
      const row = node('div', SHARE_STYLE.target);
      const dot = node('span', SHARE_STYLE.dot);
      const text = node('div', { minWidth: '0' });
      text.appendChild(node('div', SHARE_STYLE.name, title));
      if (detail) text.appendChild(node('div', SHARE_STYLE.meta, detail));
      row.appendChild(dot);
      row.appendChild(text);
      row.addEventListener('click', () => {
        if (busy) return;
        selected = id;
        options.forEach((option) => {
          const on = option.id === selected;
          option.row.style.borderColor = on ? 'var(--dsw-alias-brand-primary, #111111)' : 'transparent';
          option.dot.style.background = on ? 'var(--dsw-alias-brand-primary, #111111)' : 'transparent';
        });
      });
      options.push({ id: id, row: row, dot: dot });
      targets.appendChild(row);
      if (id === selected) {
        row.style.borderColor = 'var(--dsw-alias-brand-primary, #111111)';
        dot.style.background = 'var(--dsw-alias-brand-primary, #111111)';
      }
    }
    addOption('new', '新建会话');

    const foot = node('div', SHARE_STYLE.foot);
    const hint = node('div', SHARE_STYLE.hint, '');
    const cancel = node('button', SHARE_STYLE.ghost, '取消');
    const confirm = node('button', SHARE_STYLE.primary, '导入');
    foot.appendChild(hint);
    foot.appendChild(cancel);
    foot.appendChild(confirm);
    card.appendChild(foot);

    function close(discard) {
      mask.style.transition = 'opacity 120ms ease-out';
      mask.style.opacity = '0';
      window.setTimeout(() => {
        mask.remove();
        try {
          bridge.finishShare(token, discard === true);
        } catch (error) {
          // the page is going away anyway
        }
      }, 120);
    }

    function fail(message) {
      busy = false;
      hint.textContent = message;
      confirm.disabled = false;
      cancel.disabled = false;
      confirm.style.opacity = '1';
    }

    cancel.addEventListener('click', () => {
      if (!busy) close(true);
    });

    confirm.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      confirm.disabled = true;
      cancel.disabled = true;
      confirm.style.opacity = '0.6';
      hint.textContent = '正在准备…';
      try {
        const remote = ctx.remote;
        if (!remote?.session || !ctx.uiWorkspace) throw new Error('DSH 会话接口不可用');
        const text = files.length === 0 && typeof batch.text === 'string' ? batch.text.trim() : '';
        if (files.length === 0 && !text) throw new Error('没有可导入的内容');
        let sessionId = selected;
        if (selected === 'new') {
          if (!newSessionId) {
            const workspaces = ctx.workspaces.list.getSnapshot().items;
            const sessions = ctx.sessions.list.getSnapshot().byId;
            const workspace = workspaces.reduce((recent, item) => {
              const updatedAt = item.sessionIds.reduce(
                (latest, id) => Math.max(latest, sessions[id]?.updatedAt ?? 0),
                Date.parse(item.createdAt) || 0,
              );
              return recent === null || updatedAt > recent.updatedAt ? { item, updatedAt } : recent;
            }, null)?.item ?? await ctx.workspaces.initializeDefault();
            if (!workspace) throw new Error('没有可用的工作区');
            newSessionId = await ctx.sessions.create({ workspaceId: workspace.workspaceId });
          }
          sessionId = newSessionId;
        }
        const attachments = files.map((file, index) => readShareFile(bridge, token, index, file));
        ctx.uiWorkspace.openSession(sessionId);
        hint.textContent = '正在打开会话…';
        await addToComposer(sessionId, attachments, text);
        close(true);
      } catch (error) {
        logShare('import failed', error && error.message ? error.message : String(error));
        fail(error && error.message ? error.message : '导入失败');
      }
    });

    document.body.appendChild(mask);
    loadTargets();

    async function loadTargets() {
      try {
        if (!ctx.remote || !ctx.remote.session) {
          logShare('remote.session missing');
          hint.textContent = 'DSH 会话接口不可用，只能新建会话';
          return;
        }
        const value = unwrap(await ctx.remote.session.list({}), '读取会话列表失败');
        const items = Array.isArray(value)
          ? value
          : (value && (value.items || value.sessions || value.rows)) || [];
        logShare('session.list count', items.length);
        const grouped = new Set(ctx.workspaces.list.getSnapshot().items.flatMap(item => item.sessionIds));
        const visible = items.filter(item => item?.sessionId && item.origin !== 'subagent'
          && (item.blank !== true || grouped.has(item.sessionId)));
        const recent = visible
          .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
          .slice(0, 5);
        recent.forEach((item) => {
          const projected = item.projections && item.projections.values ? item.projections.values : null;
          const title = (projected && projected.title) || item.title ||
            ('会话 ' + String(item.sessionId).replace('session-', '').slice(0, 8));
          addOption(item.sessionId, title, item.running === true ? '运行中' : '');
        });
      } catch (error) {
        logShare('session.list failed', error && error.message ? error.message : String(error));
        hint.textContent = '读取会话列表失败，可直接新建会话';
      }
    }
  }

  function installShare(ctx) {
    if (typeof document === 'undefined') return;
    const open = () => { showShare(ctx); };
    window.addEventListener(SHARE_EVENT, open);
    setTimeout(open, 0);
  }

  function PhoneHandoffToolView({ phase, callId, block, openHandoff }) {
    const chinese = !(document.documentElement.lang || 'zh').toLowerCase().startsWith('en');
    const settled = phase === 'result';
    const failed = settled && block.isError;
    const title = settled
      ? (failed ? (chinese ? '接管未完成' : 'Handoff did not complete')
        : (chinese ? '已交还控制权' : 'Control returned'))
      : (chinese ? '点「我来操作」打开副屏' : 'Tap “Take control” to open the screen');
    let message;
    try {
      const args = JSON.parse(block.argsRaw || block.call?.argsRaw || '{}');
      if (typeof args.message === 'string') message = args.message;
    } catch (error) { /* Arguments may still be streaming. */ }
    const error = failed && block.content?.find(item => item.type === 'text')?.text;
    return React.createElement('div', { 'data-deck-phone-handoff': '', style: S.rowLast },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.rowTitle }, title),
        error || message ? React.createElement('div', { style: failed ? S.noteError : S.rowDesc }, error || message) : null),
      phase === 'start' && React.createElement(Button, {
        variant: 'primary', size: 'small', onClick: () => openHandoff(callId),
      }, chinese ? '我来操作' : 'Take control'));
  }

  // ---- 手机占用与授权卡片 ----
  // 手机工具被别的会话占着、或要用户授权时，结果是统一错误码 JSON：
  // {"ok":false,"error":"phone_in_use",...}。这里把它翻成会话里的卡片，
  // 按钮交给原生桥；旧版 APK 没有对应方法时只显示说明、不画按钮。

  /** 统一错误码到卡片的映射；不认识的码继续走手机的普通行。 */
  const PHONE_GATE = {
    phone_in_use: 'takeover',
    phone_in_use_by_other_session: 'takeover',
    phone_awaiting_takeover: 'takeover',
    phone_permission_required: 'permission',
  };

  /** 手机工具的 wire 名和行标题；占用/授权结果可能来自任意一个，都挂同一张视图。 */
  const PHONE_TOOLS = [
    ['phone_observe', '观察屏幕'], ['phone_screenshot', '截图'],
    ['phone_list_elements', '读取界面元素'], ['phone_list_apps', '列出应用'],
    ['phone_tap', '点击'], ['phone_type', '输入'], ['phone_type_text', '输入'], ['phone_clear', '清空输入'], ['phone_clear_text', '清空输入'],
    ['phone_scroll', '滚动'], ['phone_swipe', '滑动'], ['phone_back', '返回'],
    ['phone_launch_app', '打开应用'], ['phone_system_command', '系统命令'],
  ];
  const PHONE_LABEL = Object.fromEntries(PHONE_TOOLS);

  /** 原生桥方法在不在；旧版 App 隐藏按钮，而不是留一个点不动的控件。 */
  function hasBridge(method) {
    const bridge = window.DeckShellBridge;
    return Boolean(bridge) && typeof bridge[method] === 'function';
  }

  /** 手机工具结果里的一段 JSON；不是对象就返回 null。 */
  function phoneResultJson(text) {
    if (typeof text !== 'string') return null;
    // 工具失败时内容常带前缀（如「Error: {...}」），从第一个 { 开始尝试解析。
    const start = text.indexOf('{');
    if (start < 0) return null;
    try {
      const value = JSON.parse(text.slice(start));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch (error) {
      return null;
    }
  }

  /** 读结果里的错误码：先结构化内容，再文本里的 JSON，最后裸错误码。 */
  function phoneResultCode(block) {
    const content = block && Array.isArray(block.content) ? block.content : [];
    const candidates = [];
    if (block && block.structuredContent && typeof block.structuredContent === 'object') {
      candidates.push(block.structuredContent);
    }
    const texts = [];
    content.forEach((part) => {
      if (part && part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
    });
    texts.forEach((text) => {
      const value = phoneResultJson(text);
      if (value) candidates.push(value);
    });
    for (const value of candidates) {
      const raw = value.code ?? value.error ?? value.reason;
      const code = typeof raw === 'string' ? raw
        : raw && typeof raw.code === 'string' ? raw.code : '';
      if (PHONE_GATE[code]) return { kind: PHONE_GATE[code], value };
    }
    const bare = texts.map(text => text.trim())
      .find(text => PHONE_GATE[text] === 'takeover' || PHONE_GATE[text] === 'permission');
    return bare ? { kind: PHONE_GATE[bare], value: {} } : null;
  }

  /** 卡片字段：空串按没有处理，requestKey 只认有限数字。 */
  function phoneText(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : '';
  }

  function phoneKey(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  /** 卡片沿用行几何：左标题/说明，右操作；窄屏时操作换行。 */
  const PHONE_ROW = Object.assign({}, S.rowLast, { flexWrap: 'wrap', rowGap: '8px' });
  const PHONE_ACTIONS = { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' };

  function phoneCard(attribute, title, detail, actions) {
    return React.createElement('div', { [attribute]: '', style: PHONE_ROW },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.rowTitle }, title),
        detail ? React.createElement('div', { style: S.rowDesc }, detail) : null),
      React.createElement('div', { style: PHONE_ACTIONS }, actions));
  }

  /** 强占卡片：接管走原生桥，继续等待只关卡片（App 侧继续挂起）。 */
  function PhoneTakeoverCard(props) {
    const [state, setState] = React.useState({ pending: false, closed: false, problem: '' });
    if (state.closed) return null;
    const actions = [];
    if (hasBridge('requestPhoneTakeover')) {
      actions.push(React.createElement(Button, {
        key: 'takeover', variant: 'primary', size: 'sm', disabled: state.pending,
        onClick: () => {
          if (state.pending) return;
          setState({ pending: true, closed: false, problem: '' });
          // false = 这一路已经抢不到了（运行结束或别的会话先接管），别让按钮卡在「等待中…」。
          if (callBridge('requestPhoneTakeover', props.sessionId) !== true) {
            setState({ pending: false, closed: false, problem: '这次接管没有成功：运行可能已经结束，重新发一次请求即可。' });
          }
        },
      }, state.pending ? '等待中…' : '强行接管'));
    }
    actions.push(React.createElement(Button, {
      key: 'wait', variant: 'outline', size: 'sm', disabled: state.pending,
      onClick: () => {
        if (!state.pending) setState({ pending: false, closed: true });
      },
    }, '继续等待'));
    return phoneCard('data-deck-phone-takeover',
      '另一个会话正在使用手机',
      state.problem !== '' ? state.problem : '这个会话要操作手机，需要先取得控制权。', actions);
  }

  /** 授权卡片：标题/正文来自结果，按钮按 requestKey 和桥方法决定。 */
  function PhonePermissionCard(props) {
    const [pending, setPending] = React.useState('');
    const [problem, setProblem] = React.useState('');
    const requestKey = phoneKey(props.requestKey);
    const approve = requestKey !== null && hasBridge('approvePhoneRequest');
    const decline = requestKey !== null && hasBridge('declinePhoneRequest');
    // 参数必须一次性给全：原生 @JavascriptInterface 按「名字 + 参数个数」匹配，
    // 少传一个就整个调用失败（approvePhoneRequest 需要 requestKey 和 remember 两个）。
    const act = (label, method, args) => {
      if (pending !== '') return;
      setPending(label);
      setProblem('');
      // 原生返回 false = 这次申报已经失效（超时、换了一次申报、会话结束）。
      // 不能把按钮永远停在「等待中…」，要让用户知道重试这次调用即可。
      if (callBridge.apply(null, [method].concat(args)) !== true) {
        setPending('');
        setProblem('这次确认已经失效，重新让我执行一次即可。');
      }
    };
    const actions = [];
    if (approve) {
      actions.push(React.createElement(Button, {
        key: 'once', variant: 'primary', size: 'sm', disabled: pending !== '',
        onClick: () => act('once', 'approvePhoneRequest', [requestKey]),
      }, pending === 'once' ? '等待中…' : '允许一次'));
    }
    if (approve && props.rememberable === true) {
      actions.push(React.createElement(Button, {
        key: 'session', variant: 'outline', size: 'sm', disabled: pending !== '',
        onClick: () => act('session', 'approvePhoneRequest', [requestKey, true]),
      }, pending === 'session' ? '等待中…' : '本次会话都允许'));
    }
    if (decline) {
      actions.push(React.createElement(Button, {
        key: 'decline', variant: 'outline', size: 'sm', disabled: pending !== '',
        onClick: () => act('decline', 'declinePhoneRequest', [requestKey]),
      }, pending === 'decline' ? '等待中…' : '拒绝'));
    }
    return phoneCard('data-deck-phone-permission',
      phoneText(props.title) || '需要确认手机操作',
      problem !== '' ? problem : phoneText(props.detail), actions);
  }

  /** 没有卡片可讲时的手机工具行：标题 + 结果正文，截图按内联图片显示。 */
  function PhoneToolRow(props) {
    const block = props.block;
    const failed = Boolean(block) && block.isError === true;
    const content = block && Array.isArray(block.content) ? block.content : [];
    const body = content
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n')
      .trim();
    const images = content.filter(part => part && part.type === 'image' && typeof part.data === 'string');
    const name = String(props.toolName || '').replace('mcp__deck_phone__', '');
    // 手机工具的原始结果可能很长（列出应用/读取界面元素）：只显示前几行，别把会话刷满。
    const LIMIT = 160;
    const clipped = body.length > LIMIT ? body.slice(0, LIMIT).replace(/\s+$/, '') + ' …' : body;
    const detail = clipped || (images.length === 0 ? (props.phase === 'start' ? '正在执行…' : '已完成') : '');
    return React.createElement('div', {
      'data-deck-phone-tool': '', style: Object.assign({}, PHONE_ROW, { alignItems: 'flex-start' }),
    },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.rowTitle }, '手机 · ' + (PHONE_LABEL[name] || name || '工具')),
        detail ? React.createElement('div', {
          style: failed ? S.noteError : Object.assign({}, S.rowDesc, { whiteSpace: 'pre-wrap' }),
        }, detail) : null),
      images.map((part, index) => React.createElement('img', {
        key: 'image-' + index,
        alt: '手机截图',
        src: 'data:' + (typeof part.mimeType === 'string' ? part.mimeType : 'image/png') + ';base64,' + part.data,
        style: { display: 'block', maxWidth: '100%', marginTop: '8px', borderRadius: '8px' },
      })));
  }

  /** 手机工具的原子视图：占用/授权结果换成卡片，其余照旧显示一行。 */
  function PhoneToolView(props) {
    if (props.phase === 'preparing') return PhoneToolRow(props);
    const gate = phoneResultCode(props.block);
    if (gate === null) return PhoneToolRow(props);
    if (gate.kind === 'takeover') return PhoneTakeoverCard(props);
    return PhonePermissionCard({
      title: gate.value.title,
      detail: gate.value.detail,
      requestKey: gate.value.requestKey,
      rememberable: gate.value.rememberable === true,
    });
  }

  /**
   * 会话内授权卡片：授权请求由 MCP 在工具调用内发起并阻塞，
   * 这里只负责轮询「有没有待确认的操作」并把三个选择回填给原生。
   */
  function mountPhoneApprovalCard() {
    if (typeof document === 'undefined' || !document.body) return;
    const host = document.createElement('div');
    host.setAttribute('data-deck-phone-approval', '');
    host.style.cssText = 'position:fixed;left:12px;right:12px;bottom:96px;z-index:2147483000;display:none';
    document.body.appendChild(host);
    let current = '';
    const paint = () => {
      const raw = callBridge('getPhoneApproval');
      const text = typeof raw === 'string' ? raw : '';
      if (text === current) return;
      current = text;
      host.textContent = '';
      if (text === '') { host.style.display = 'none'; return; }
      let ask;
      try { ask = JSON.parse(text); } catch (error) { host.style.display = 'none'; return; }
      host.style.display = 'block';
      const card = document.createElement('div');
      card.style.cssText = 'background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-label-primary,#111);border-radius:16px;padding:16px;box-shadow:0 8px 28px rgba(0,0,0,.18)';
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:6px';
      title.textContent = ask.title || '允许手机控制？';
      const detail = document.createElement('div');
      detail.style.cssText = 'font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary,#666)';
      detail.textContent = ask.detail || '';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;margin-top:12px;flex-wrap:wrap';
      const button = (label, primary, action) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText = 'flex:1 1 30%;min-width:96px;padding:10px 12px;border-radius:10px;font-size:13px;border:1px solid ' +
          (primary ? 'transparent' : 'var(--dsw-alias-border-l2,#d0d0d0)') + ';background:' +
          (primary ? 'var(--dsw-alias-label-primary,#111)' : 'transparent') + ';color:' +
          (primary ? 'var(--dsw-alias-bg-elevated,#fff)' : 'var(--dsw-alias-label-primary,#111)') + ';cursor:pointer';
        b.onclick = () => { action(); current = '__pending__'; };
        return b;
      };
      row.appendChild(button('允许一次', true, () => callBridge('approvePhoneRequest', 0, false)));
      row.appendChild(button('本次会话都允许', false, () => callBridge('approvePhoneRequest', 0, true)));
      row.appendChild(button('拒绝', false, () => callBridge('declinePhoneRequest', 0)));
      card.appendChild(title);
      card.appendChild(detail);
      card.appendChild(row);
      host.appendChild(card);
    };
    setInterval(paint, 1200);
  }

  function apply(ctx) {
    mountPhoneApprovalCard()
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'app', order: -100, label: () => 'Deck 设置'
    }, AppSettingsSection));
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
          openHandoff: callId => handoffBridge.postMessage(JSON.stringify({ sessionId, callId })),
        }),
      }, PhoneHandoffToolView));
    }
    // 旧版 APK 没有接管/授权方法时按钮自动隐藏；完全没有原生桥就不接管手机工具行。
    if (window.DeckShellBridge) {
      PHONE_TOOLS.forEach(([name]) => {
        // 同一个视图挂到每个手机工具：占用/授权结果可以来自任意一次调用。
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview', key: 'mcp__deck_phone__' + name,
          inject: sessionId => ({ sessionId }),
        }, PhoneToolView));
      });
    }
    installShare(ctx);
  }

  return { apply, inject };
}});
