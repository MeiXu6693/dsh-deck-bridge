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
  const inject = ['slots', 'remote', 'remote.session', 'fileUpload'];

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

  function AppSettingsSection() {
    const [settings, setSettings] = React.useState(readSettings);
    const [pendingChannel, setPendingChannel] = React.useState(null);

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
    const busy = update.phase === 'checking' || update.phase === 'downloading' || update.phase === 'installing';

    React.useEffect(() => {
      // 下载/替换期间每秒读一次进度；结束就停。
      if (!busy) return undefined;
      const timer = setInterval(refresh, 1000);
      return () => { clearInterval(timer); };
    }, [busy]);

    const act = (method, ...args) => {
      callBridge.apply(null, [method].concat(args));
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
    };

    const host = state.host || {};
    const archive = state.autoArchive || {};
    const phone = typeof state.phone === 'string' && state.phone ? state.phone : '不可用';
    const shizuku = typeof state.shizuku === 'string' && state.shizuku ? state.shizuku : '不可用';
    const previewAutoHide = state.previewAutoHide === true;
    const phoneTone = phone === '运行中' ? 'ok' : phone === '连接中' ? 'warn' : 'idle';
    const shizukuTone = shizuku === '已授权' ? 'ok' : shizuku === '不可用' ? 'idle' : 'warn';
    const shizukuAction = shizuku === '未安装' ? '安装'
      : shizuku === '未运行' ? '启动'
      : shizuku === '未授权' ? '授权'
      : null;
    const permissionGroups = Array.isArray(state.permissionGroups) ? state.permissionGroups : [];
    const channel = state.runtimeChannel || (state.runtimeVersion
      ? (/-alpha(?:[.-]|$)/i.test(state.runtimeVersion) ? 'alpha' : 'latest')
      : (state.updateChannel === 'alpha' ? 'alpha' : 'latest'));
    const note = updateNote(update);

    const toggleAutoHide = () => {
      const next = !previewAutoHide;
      // 先在本地生效再写原生，不整页刷新。
      setSettings(Object.assign({}, state, { previewAutoHide: next }));
      callBridge('setPreviewAutoHide', next);
    };
    const toggleVolumeKeyDarkScreen = () => {
      const next = !state.volumeKeyDarkScreen;
      if (callBridge('setVolumeKeyDarkScreen', next) === true) {
        setSettings(Object.assign({}, state, { volumeKeyDarkScreen: next }));
      }
    };
    const changeChannel = (next) => {
      if (!busy && next !== channel) setPendingChannel(next);
    };
    const closeChannelPrompt = () => { setPendingChannel(null); };
    const confirmChannel = () => {
      closeChannelPrompt();
      if (busy || !pendingChannel || pendingChannel === channel) return;
      callBridge('setUpdateChannel', pendingChannel);
      refresh();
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
          desc: '配置 Shizuku 或无线调试',
          value: phone,
          tone: phoneTone,
          onClick: () => { act('requestPermission', 'phoneHelper'); },
          last: false,
        }),
        Row({
          title: 'Shizuku',
          desc: '授权后可直接执行设备命令',
          value: shizuku,
          tone: shizukuTone,
          action: shizukuAction ? { label: shizukuAction, onClick: () => { act('grantShizuku'); } } : null,
          last: true,
        }),
      ]}),

      ...permissionGroups.map(group => Group({
        title: group.title,
        rows: group.rows.map((permission, index) => Row({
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
        SwitchRow({
          title: '小窗自动消失',
          desc: '任务结束后收起悬浮小窗',
          checked: previewAutoHide,
          onChange: toggleAutoHide,
          last: false,
        }),
        ...(typeof state.volumeKeyDarkScreen === 'boolean' ? [SwitchRow({
          title: '音量键熄屏',
          desc: '运行手机控制任务时，按音量键熄屏或亮屏。需开启 Deck 无障碍服务。',
          checked: state.volumeKeyDarkScreen,
          onChange: toggleVolumeKeyDarkScreen,
          last: false,
        })] : []),
        Row({
          title: '自动归档会话',
          desc: '最多 ' + (archive.maxSessions || 20) + ' 个 / ' + (archive.maxDays || 7) + ' 天',
          value: archive.enabled === false ? '已关闭' : '已开启',
          tone: archive.enabled === false ? 'idle' : 'ok',
          last: true,
        }),
      ]}),

      Group({ title: '诊断与关于', rows: [
        Row({ title: '版本', desc: 'Deck 应用版本', value: state.version || '未知', last: false }),
        Row({
          title: '系统设置',
          desc: '打开 Android 应用信息',
          value: '',
          action: { label: '打开', onClick: () => { act('openSystemSettings'); } },
          last: true,
        }),
      ]}),

      Group({
        title: '版本通道',
        rows: [
          Row({
            title: 'DSH 运行时',
            desc: '当前运行的 DSH 版本',
            value: state.runtimeVersion || '未知',
            last: false,
          }),
          Row({
            title: '运行时通道',
            desc: 'latest 稳定 / alpha 预览',
            control: React.createElement(SegmentedControl, {
              id: 'deck-runtime-channel',
              value: channel,
              options: [
                { value: 'latest', label: 'latest' },
                { value: 'alpha', label: 'alpha' },
              ],
              onChange: changeChannel,
              label: '运行时通道',
              disabled: busy,
            }),
            last: true,
          }),
        ],
        note: note,
        failed: update.phase === 'failed',
      }),
      pendingChannel && React.createElement(Modal, {
        open: true,
        onClose: closeChannelPrompt,
        closeLabel: '关闭',
        title: '切换到 ' + pendingChannel + '？',
        description: '需要下载并安装对应的 DSH 运行时。安装完成后将重新启动 DSH。',
        footer: React.createElement(React.Fragment, null,
          React.createElement(Button, { variant: 'outline', onClick: closeChannelPrompt }, '取消'),
          React.createElement(Button, { variant: 'primary', onClick: confirmChannel, disabled: busy }, '确认下载')),
      }));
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

  function readShareBlob(bridge, token, index, total) {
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
    return new Blob(parts);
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

  function requestId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (error) {
      // fall through
    }
    return 'share-' + Date.now() + '-' + Math.random().toString(16).slice(2);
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
    input: { width: '100%', boxSizing: 'border-box', minHeight: '68px', resize: 'vertical', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--dsw-alias-border-l2, #dddddd)', background: 'transparent', color: 'inherit', font: 'inherit', outline: 'none' },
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
      file.meta = meta;
    });
    failures.forEach((failure) => {
      const reason = failure.reason === 'too_large' ? '超过大小上限' : '读取失败';
      body.appendChild(node('div', SHARE_STYLE.meta, (failure.name || '文件') + ' 未收下：' + reason));
    });

    body.appendChild(node('div', SHARE_STYLE.label, '备注（可选）'));
    const note = node('textarea', SHARE_STYLE.input);
    note.value = typeof batch.text === 'string' ? batch.text : '';
    body.appendChild(note);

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
    addOption('new', '新建会话', '导入后直接开始');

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
        const upload = ctx.fileUpload;
        if (!remote || !remote.session || !upload) throw new Error('DSH 上传接口不可用');
        let sessionId = selected;
        if (selected === 'new') {
          if (!newSessionId) {
            const created = unwrap(await remote.session.create({}), '新建会话失败');
            newSessionId = created?.sessionId;
            if (!newSessionId) throw new Error('新建会话失败');
          }
          sessionId = newSessionId;
        }
        const content = [];
        const text = note.value.trim();
        if (text !== '') content.push({ type: 'text', text: text });
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          hint.textContent = '上传 ' + (index + 1) + '/' + files.length + '：' + (file.name || '文件');
          const blob = readShareBlob(bridge, token, index, Number(file.bytes) || 0);
          // Blob 走 DSH 的 HTTP 二进制接口，压缩包不会挤进受限的 Base64 RPC 帧。
          const value = unwrap(await upload.upload(sessionId, blob, file.name || ('file-' + (index + 1))), '上传失败');
          if (!value?.receiptId) throw new Error('上传失败');
          if (file.meta) file.meta.textContent = sizeText(file.bytes) + ' · 已上传';
          content.push({ type: 'file', receiptId: value.receiptId });
        }
        if (content.length === 0) throw new Error('没有可导入的内容');
        hint.textContent = '正在发送…';
        unwrap(await remote.session.prompt({ requestId: requestId(), sessionId: sessionId, mode: 'queue', content: content }), '发送失败');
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
        const visible = items.filter((item) => item && item.sessionId && item.origin !== 'subagent');
        const named = visible.filter((item) => item.blank !== true);
        const recent = (named.length > 0 ? named : visible)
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

  function apply(ctx) {
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'app', order: -100, label: () => 'Deck 设置'
    }, AppSettingsSection));
    const documentBridge = window.DeckSettingsDocumentBridge;
    if (documentBridge && typeof documentBridge.postMessage === 'function') {
      ctx.slots.inject('settings.action', () => ctx.slots.register({
        name: 'settings.action', id: 'deck-settings-document',
      }, SettingsDocumentModal));
    }
    installShare(ctx);
  }

  return { apply, inject };
}});
