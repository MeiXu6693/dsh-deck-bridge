/**
 * dsh-deck-bridge — DSH Web「Deck 设置」分区。
 *
 * 设置页按连接、后台任务、预览、能力和更新分区。使用 DSH 主题变量和原生控件。
 * 连接通道与手机控制授权分开。支持旧桥、窄屏、深色模式和长版本号。
 *
 * 其余交互仍全部由 @deepseek-ai/dsh-client-ui-primitives 组合：Button、Switch、
 * SegmentedControl、StateDot、DisclosureRow（工具调用行）、ImageLightbox（截图）、Modal（弹窗）。
 * 不自建类名、不注入样式表；保留的只有 data-deck-* 数据属性（验收脚本和原生桥靠它们定位）。
 *
 * 权限行来自原生桥 phoneStatus()（扁平 key 列表），普通权限点击调 openPermissionTarget(kind)
 * （只跳系统页）；手机助手与连接方式直接在页面里调原生授权动作（connectPhone / grantShizuku /
 * connectWireless），不打开 App 内的设置页。旧版 APK 没有这些授权动作时保持只读，并退回设置
 * 快照里的 permissionGroups，提示这一项需要手动去系统设置开启。
 *
 * 「手机连接」行打开原生 Modal：总开关 setPhoneControlEnabled、四项能力 setPhoneGroupEnabled、
 * 权限状态沿用 phoneStatus() 的行、每个应用一块（setPhoneGrant / revokePhoneGrants），数据来自
 * phoneGrants()。写入失败就地提示，不弹 alert。
 *
 * 手机控制授权卡直接渲染 DSH 原生审批卡（conversation.approval.card 工厂 slot），
 * 挂在 composer 上方的 conversation.input.dock；手机占用/授权结果也复用同一个工厂，
 * 挂在 tool.call.toolview 上，不自绘 DOM。
 */
window.__ModuleLoader__.load({id:`dsh-deck-bridge`,factory:require=>{
  const React = require('react');
  const {
    Button, DisclosureRow, IconChevronRightOutlineRegular, ImageLightbox, Input, Menu, Modal,
    SegmentedControl, StateDot, Switch,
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

  /**
   * 原生桥的手机权限行：{ rows: [{ key, title, status, on }] }，key 固定为
   * notifications/battery/overlay/accessibility/phoneHelper/installedApps/
   * microphone/camera/notificationListener。旧版 APK 没有 phoneStatus() 时返回 null，
   * 设置页退回快照里的 permissionGroups。
   */
  function readPhoneStatus() {
    try {
      const bridge = window.DeckShellBridge;
      if (!bridge || typeof bridge.phoneStatus !== 'function') return null;
      const raw = bridge.phoneStatus();
      if (typeof raw !== 'string') return null;
      const parsed = JSON.parse(raw);
      return parsed && Array.isArray(parsed.rows) ? parsed.rows : null;
    } catch (error) {
      return null;
    }
  }

  /** phoneStatus() 的 key 到分组标题与说明的静态映射：只描述用途，不承载状态。 */
  const PHONE_DESC = {
    notifications: '接收任务结果和审批提醒',
    battery: '切换应用或锁屏后继续执行任务',
    overlay: '显示悬浮胶囊与副屏预览。',
    accessibility: '读取屏幕并操作应用',
    phoneHelper: '需开启无障碍或授权 Shizuku',
    installedApps: '读取已安装应用列表，用于按名字打开应用。',
    microphone: '语音输入与录音类任务。',
    camera: '拍照、扫码与画面类任务。',
    notificationListener: '读取通知内容，用于通知类任务。',
  };
  const PHONE_GROUP = {
    notifications: '通知与后台任务',
    battery: '通知与后台任务',
    overlay: '手机预览与操控',
    accessibility: '手机预览与操控',
    phoneHelper: '手机预览与操控',
    installedApps: '按需权限',
    microphone: '按需权限',
    camera: '按需权限',
    notificationListener: '按需权限',
  };

  /** 原生桥方法在不在；旧版 App 隐藏按钮，而不是留一个点不动的控件。 */
  function hasBridge(method) {
    const bridge = window.DeckShellBridge;
    return Boolean(bridge) && typeof bridge[method] === 'function';
  }

  /** 原生 primitives 的开关/按钮自己带语义；这里不再自建状态点或标签。 */
  const NOOP = () => {};

  // Keep DSH primitives for interaction. The layout also works in a narrow split pane.
  const ink = 'var(--dsw-alias-label-primary, currentColor)';
  const muted = 'var(--dsw-alias-label-secondary, currentColor)';
  const accent = 'color-mix(in srgb, #4278ff 63%, ' + ink + ')';
  const good = 'color-mix(in srgb, #00a57b 53%, ' + ink + ')';
  const tint = (color, strength) => 'color-mix(in srgb, ' + color + ' ' + strength + '%, transparent)';
  const glyphs = {
    terminal: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 9l3 3-3 3m6 0h5',
    phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 16h4',
    link: 'M10 13a4 4 0 0 0 6 0l4-4a4.2 4.2 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4.2 4.2 0 0 0 6 6l2-2',
    shield: 'M12 2 3.5 5v6c0 5 3.5 8.5 8.5 11 5-2.5 8.5-6 8.5-11V5L12 2Zm-4 9 3 3 5-5',
    wifi: 'M2 8a15 15 0 0 1 20 0M5 12a10.5 10.5 0 0 1 14 0m-11 4a6 6 0 0 1 8 0m-4 3.5v.1',
    bell: 'M5 10a7 7 0 1 1 14 0v3l2 4H3l2-4v-3Zm5 10a2.5 2.5 0 0 0 4 0',
    battery: 'M4 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm19 5v2M6 10v4m4-4v4m4-4v4',
    overlay: 'M4 4h16v16H4ZM10 10h10v10H10Z',
    screen: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 17h8M12 18v3M7 9h4v4H7Z',
    moon: 'M20.5 14A9 9 0 0 1 10 3.5a9 9 0 1 0 10.5 10.5Z',
    access: 'M14 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM3 8l9 1 9-1m-9 1v5m-5 7 5-7 5 7',
    bulb: 'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9H9Zm1 4h4',
    settings: 'M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm8 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z',
    box: 'M12 2 3 7v10l9 5 9-5V7Zm0 20V12l9-5M3 7l9 5m-4.5-7.5 9 5',
  };
  const rowIcons = {
    'DSH 连接': 'terminal', '手机连接': 'phone', '手机操作': 'link', Shizuku: 'shield',
    '无线调试': 'wifi', '通知': 'bell', '不限制电池用量': 'battery', '悬浮窗设置': 'overlay',
    '音量键熄屏': 'moon', '无障碍': 'access', '手机助手': 'link', '画中画': 'screen',
    Teach: 'bulb', '系统设置': 'settings', 'APP 版本': 'box', 'DSH 运行时': 'terminal',
    '手机控制': 'shield',
  };
  function glyph(name, featured) {
    const size = featured ? 36 : 22;
    return React.createElement('span', {
      'aria-hidden': 'true',
      style: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: size, height: size, flexShrink: 0, borderRadius: 11,
        color: featured ? accent : muted, background: featured ? tint(accent, 12) : 'transparent',
      },
    }, React.createElement('svg', {
      width: featured ? 21 : 18, height: featured ? 21 : 18, viewBox: '0 0 24 24',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
      focusable: false,
    }, React.createElement('path', { d: glyphs[name] })));
  }

  const S = {
    section: {
      display: 'flex', flexDirection: 'column', gap: '28px', padding: '8px 0',
      width: '100%', minWidth: '0', boxSizing: 'border-box', color: ink, overflowWrap: 'anywhere',
    },
    group: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: '0' },
    groupTitle: {
      margin: '0', fontSize: '13px', lineHeight: '22px', fontWeight: 600, letterSpacing: '0.02em',
      color: muted,
    },
    card: {
      border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2))',
      borderRadius: 'var(--dsw-radius-xl)',
      background: 'var(--dsw-alias-settings-card-fill, transparent)',
      minWidth: '0', padding: '0 16px', boxSizing: 'border-box',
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
      display: 'flex', alignItems: 'center', flex: '1 1 0%', gap: '10px',
      minWidth: '0', textAlign: 'left', overflowWrap: 'anywhere',
    },
    title: { fontSize: '14px', lineHeight: '22px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)' },
    desc: { fontSize: '12px', lineHeight: '18px', color: muted, marginTop: 2, overflowWrap: 'anywhere' },
    control: { display: 'inline-flex', alignItems: 'center', gap: '8px', flex: '0 0 auto' },
    // 值列：长文本（版本区间等）在右侧换行，不再把标题列挤成竖排。
    value: {
      fontSize: '13px', lineHeight: '20px', color: muted,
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
      display: 'flex', flexDirection: 'column', gap: '18px',
      maxHeight: '62dvh', overflowY: 'auto', paddingRight: '2px', overflowWrap: 'anywhere',
    },
    // 应用授权工具行：零样式搜索框 + 原生按钮，行内只有布局。
    toolbar: {
      display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', padding: '12px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
    },
    toolbarSearch: { display: 'block', width: '100%' },
    toolbarActions: { display: 'flex', justifyContent: 'flex-end' },
  };

  /** 一张卡片里最后一行不画分隔线（原生设置页同样只在行间画）。 */
  function lastRow(element) {
    if (element === null || typeof element !== 'object' || !element.props) return element;
    return { ...element, props: { ...element.props, style: { ...element.props.style, borderBottom: 'none' } } };
  }

  /**
   * 一行设置：左侧标题/说明，右侧值文案 + 原生控件 + 可选原生按钮或右箭头。
   * 纯函数（不调用 hook），设置页里可以直接按数组展开。
   */
  function row(props) {
    const value = props.value === undefined || props.value === null ? '' : String(props.value);
    const stacked = Boolean(props.action && props.control);
    const icon = Object.prototype.hasOwnProperty.call(rowIcons, props.title) ? rowIcons[props.title] : null;
    const tone = props.tone === 'good' ? good : props.tone === 'action' ? accent : null;
    const trailing = [];
    if (value !== '') trailing.push(React.createElement('span', { key: 'value',
      style: tone ? { ...S.value, color: tone, background: tint(tone, 10), borderRadius: 8,
        padding: '2px 8px', fontWeight: 550, fontSize: 12 } : S.value }, value));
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
        ...S.trailing, flexWrap: 'wrap', justifyContent: 'space-between', width: '100%', rowGap: 10,
      } : valueOnly ? S.trailingValue : S.trailing }, trailing)
      : null;
    const text = React.createElement('div', { style: S.rowText },
      icon ? glyph(icon, props.featured) : null,
      React.createElement('div', { style: { minWidth: 0 } },
        React.createElement('div', { style: props.featured ? { ...S.title, fontSize: 15, fontWeight: 600 } : S.title }, props.title),
        props.desc ? React.createElement('div', { style: S.desc }, props.desc) : null));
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
        ...(stacked ? { flexDirection: 'column', alignItems: 'stretch', gap: 14 } : {}),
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
      React.createElement('div', { style: props.overview ? {
        ...S.card, backgroundImage: 'linear-gradient(115deg, ' + tint(accent, 9) + ', transparent 68%)',
        borderColor: tint(accent, 25),
      } : S.card },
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

  /** phoneGrants() 的决策文案：原生 SegmentedControl 的三个选项。 */
  const APP_GRANT_OPTIONS = [
    { value: 'default', label: '默认（跟随能力开关）' },
    { value: 'allow', label: '允许' },
    { value: 'ask', label: '每次询问' },
    { value: 'deny', label: '拒绝' },
  ];
  const GRANT_OPTIONS = [
    { value: 'allow', label: '允许' },
    { value: 'ask', label: '每次询问' },
    { value: 'deny', label: '拒绝' },
  ];
  /** 四项能力的固定顺序与兜底标题（桥返回 title 时优先用桥的）。 */
  const GRANT_KEYS = ['OBSERVE', 'INPUT', 'LAUNCH_APP', 'SYSTEM_COMMAND'];
  const GRANT_TITLE = {
    OBSERVE: '观察屏幕',
    INPUT: '点击与输入',
    LAUNCH_APP: '启动应用',
    SYSTEM_COMMAND: '系统操作',
  };

  /** 能力组 key 到说明的静态映射：标题用原生返回的 title，这里只补一句用途。 */
  const GRANT_DESC = {
    OBSERVE: '读取屏幕内容，用于判断界面和任务进度。',
    INPUT: '在任务里点击、滑动和输入文字。',
    LAUNCH_APP: '按应用名打开手机上的应用。',
    SYSTEM_COMMAND: '执行返回、通知栏等系统级操作。',
  };
  /**
   * 原生桥的授权矩阵：{ enabled, groups:[{key,title,on}], apps:[{package,user,label,grants:[{key,decision}]}] }。
   * 旧版 APK 没有 phoneGrants() 时返回 null，面板按「不支持」渲染，而不是画一个点不动的界面。
   */
  function readPhoneGrants() {
    try {
      const bridge = window.DeckShellBridge;
      if (!bridge || typeof bridge.phoneGrants !== 'function') return null;
      const raw = bridge.phoneGrants();
      if (typeof raw !== 'string') return null;
      const parsed = JSON.parse(raw);
      return parsed && Array.isArray(parsed.groups) ? parsed : null;
    } catch (error) {
      return null;
    }
  }

  /** phoneApps() 的一页：{needsPermission,total,apps:[{package,label,allowed,denied,changed,changedAt}]}。 */
  function readPhoneApps(query, offset, limit) {
    try {
      const bridge = window.DeckShellBridge;
      if (!bridge || typeof bridge.phoneApps !== 'function') return null;
      const raw = bridge.phoneApps(query || '', offset || 0, limit || APPS_PAGE_SIZE);
      if (typeof raw !== 'string') return null;
      const parsed = JSON.parse(raw);
      return parsed && Array.isArray(parsed.apps) ? parsed : null;
    } catch (error) {
      return null;
    }
  }

  /** 一个应用改过几项授权：非默认（允许/每次询问/拒绝）的数量。 */
  function appModified(app) {
    const changed = Number(app.changed);
    if (Number.isFinite(changed)) return Math.max(0, changed);
    // 旧 APK 没有 changed 字段：只能按允许/拒绝数兜底。
    return (Number(app.allowed) || 0) + (Number(app.denied) || 0);
  }

  /** 列表右侧的汇总：已修改 N 项（允许、每次询问、拒绝都算修改）；没有改过显示未修改。 */
  function appSummary(app) {
    const changed = appModified(app);
    return changed > 0 ? '已修改 ' + changed + ' 项' : '未修改';
  }

  /** 应用授权区的工具行：原生 Input 搜索框 + 原生「全部撤销」。 */
  function appsToolbar(props) {
    return React.createElement('div', { 'data-deck-apps-toolbar': '', style: S.toolbar },
      React.createElement('span', { key: 'search', style: S.toolbarSearch }, React.createElement(Input, {
        type: 'search',
        value: props.query,
        placeholder: '搜索应用',
        'aria-label': '搜索应用',
        onChange: props.onQuery,
      })),
      React.createElement('div', { key: 'actions', style: S.toolbarActions },
        React.createElement(Button, {
          variant: 'outline', size: 'sm', disabled: !props.canRevoke, onClick: props.onRevokeAll,
        }, '全部撤销')));
  }

  /** 应用列表一行：应用名 + 包名 + 汇总状态 + 右箭头（不出现用户号）。 */
  function appRow(app, onOpen) {
    return row({
      id: 'app-' + app.package,
      title: app.label || app.package,
      desc: app.package,
      value: appSummary(app),
      onClick: () => onOpen(app),
    });
  }

  /** 三态下拉：原生 Button 当触发器 + 原生 Menu，窄屏不占宽度。 */
  function grantMenu(props) {
    const open = props.open === true;
    const options = Array.isArray(props.options) ? props.options : GRANT_OPTIONS;
    const current = options.find(option => option.value === props.value) || options[options.length > 2 ? 1 : 0];
    return React.createElement(Menu, {
      open,
      align: 'end',
      // 靠近弹窗底部的行让菜单向上展开，避免菜单被屏幕/弹窗裁掉。
      side: props.side || 'bottom',
      'data-ui': 'grant-menu',
      'data-value': props.value,
      anchor: React.createElement(Button, {
        'data-ui': 'grant-menu',
        'data-value': props.value,
        variant: 'outline',
        size: 'sm',
        'aria-haspopup': 'menu',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': props.label,
        onClick: () => props.onToggle(props.menuKey),
      }, current.label),
      items: options.map(option => ({ id: option.value, label: option.label })),
      // 原生 Menu 的 onSelect 只回传选中行的 id 字符串。
      onSelect: (selected) => {
        props.onToggle('');
        const id = typeof selected === 'string' ? selected : (selected && (selected.id || selected.value)) || '';
        props.onChange(id || 'ask');
      },
      onClose: () => props.onToggle(''),
    });
  }

  /** 详情弹窗里的四行三态控件；没申请过的应用按「每次询问」显示，写一次就落盘。 */
  function appGrantRows(app, grants, onGrant, openKey, onToggleMenu) {
    const found = grants && Array.isArray(grants.apps)
      ? grants.apps.find(item => item.package === app.package)
      : null;
    const byKey = {};
    ((found && found.grants) || []).forEach((grant) => { byKey[grant.key] = grant; });
    return GRANT_KEYS.map((key, index) => {
      const grant = byKey[key] || {};
      const title = grant.title || GRANT_TITLE[key] || key;
      return row({
        id: app.package + ':' + key,
        title,
        desc: GRANT_DESC[key] || '',
        control: grantMenu({
          key: 'grant-' + app.package + '-' + key,
          menuKey: app.package + ':' + key,
          open: openKey === app.package + ':' + key,
          label: (app.label || app.package) + ' ' + title,
          value: grant.decision || 'default',
          options: APP_GRANT_OPTIONS,
          // 最后两行贴着弹窗底部：菜单向上展开，拒绝项才点得到。
          side: index >= GRANT_KEYS.length - 2 ? 'top' : 'bottom',
          onToggle: onToggleMenu,
          onChange: (next) => onGrant(app, key, next),
        }),
      });
    });
  }

  /** 应用详情弹窗：标题=应用名、副标题=包名，四个三态控件，底部撤销。 */
  function AppDetailPanel(props) {
    const app = props.app;
    return React.createElement(Modal, {
      open: true,
      title: app.label || app.package,
      description: app.package,
      closeLabel: '关闭',
      onClose: props.onClose,
      footer: React.createElement(React.Fragment, null,
        React.createElement(Button, { variant: 'outline', onClick: () => props.onRevoke(app) }, '撤销'),
        React.createElement(Button, { onClick: props.onClose }, '关闭')),
    },
      card(appGrantRows(app, props.grants, props.onGrant, props.openKey, props.onToggleMenu)),
      props.notice
        ? React.createElement('p', { role: 'status', style: S.noteError }, props.notice)
        : null);
  }

  /** 面板 A 顶部的只读摘要：无障碍已开启 · 手机助手已连接。 */
  function phoneSummaryText(phoneRows) {
    const entries = phoneRows || [];
    const find = key => entries.find(entry => entry.key === key);
    const parts = [];
    const accessibility = find('accessibility');
    const helper = find('phoneHelper');
    if (accessibility) {
      parts.push('无障碍' + (accessibility.status || (accessibility.on === true ? '已开启' : '未开启')));
    }
    if (helper) {
      parts.push('手机助手' + (helper.status || (helper.on === true ? '已连接' : '未连接')));
    }
    return parts.length ? parts.join(' · ') : '手机控制状态未知';
  }

  /**
   * 手机连接面板（A）：只读摘要 + 连接方式（授权/连接动作）+ 手机控制总开关 + 能力组 + 应用授权列表。
   * 通知/电池/无障碍/手机助手/悬浮窗这些行留在主页面；连接方式在面板里也直接触发原生授权动作。
   * 全部原生组件（Modal/Switch/SegmentedControl/Button）+ 原生设置页的分区与行结构。
   */
  function PhonePanel(props) {
    const grants = props.grants;
    const groups = grants && Array.isArray(grants.groups) ? grants.groups : [];
    const editable = grants !== null;
    const list = props.appList || {};
    const apps = Array.isArray(list.apps) ? list.apps : [];
    const consenting = apps.filter(app => appModified(app) > 0);
    const appRows = [];
    if (list.needsPermission === true) {
      appRows.push(row({
        id: 'apps-permission',
        title: '需要「已安装应用信息」权限才能列出应用',
        desc: '开启后这里会列出手机上的全部应用。',
        action: { label: '去开启', onClick: () => props.openPermission('installedApps') },
      }));
    } else if (apps.length > 0) {
      apps.forEach(app => appRows.push(appRow(app, props.onOpenApp)));
      if (list.done !== true) {
        appRows.push(row({
          id: 'apps-more',
          title: list.loading === true ? '正在加载…' : '加载更多',
          value: apps.length + '/' + (Number(list.total) || apps.length),
          onClick: props.onLoadMore,
        }));
      }
    } else {
      appRows.push(row({
        id: 'apps-empty',
        title: list.loading === true ? '正在读取应用列表…' : '还没有应用申请过手机控制授权',
        desc: list.loading === true ? '' : '任务里第一次操控某个应用后，这里会出现它的授权。',
      }));
    }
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
        onScroll: props.onScroll,
      },
        React.createElement('p', { 'data-deck-phone-summary': '', style: S.summary }, phoneSummaryText(props.phoneRows)),
        group({
          title: '手机控制',
          rows: [switchRow({
            title: '手机控制',
            desc: editable ? '允许任务操作手机，可随时关闭。' : '当前 Deck 客户端不支持这项设置。',
            checked: editable && grants.enabled === true,
            disabled: !editable,
            onChange: props.onToggleControl,
          })],
          note: props.controlError || (grants?.enabled === false ? '如需连接，请先打开手机控制。' : ''),
          role: 'status', failed: Boolean(props.controlError),
        }),
        props.phoneAuth ? group({
          title: '连接方式',
          rows: [
            row({
              id: 'phone-panel-connect',
              title: '手机助手',
              desc: '自动选择 Shizuku 或已配对的无线调试连接。',
              value: props.helperStatus,
              onClick: props.onConnectPhone,
            }),
            ...(props.shizuku ? [row({
              id: 'phone-panel-shizuku',
              title: 'Shizuku',
              desc: '启动 Shizuku 并授权 Deck 使用。',
              value: props.shizuku,
              onClick: props.onGrantShizuku,
            })] : []),
            ...(props.wireless ? [row({
              id: 'phone-panel-wireless',
              title: '无线调试',
              desc: '开始无线配对；已配对时直接重连。',
              value: props.wireless,
              onClick: props.onConnectWireless,
            })] : []),
          ],
          note: props.phoneActionNote,
        }) : null,
        group({
          title: '能力',
          rows: groups.length === 0
            ? [row({
              title: editable ? '还没有可配置的能力组' : '当前 Deck 客户端不支持能力授权',
              desc: editable ? '连接手机后，这里会出现四项能力开关。' : '升级 Deck 后可以在这里逐项开关。',
            })]
            : groups.map((item, index) => row({
              id: 'group-' + item.key,
              title: item.title || item.key,
              desc: GRANT_DESC[item.key] || '',
              control: grantMenu({
                menuKey: 'group:' + item.key,
                open: props.openGrantMenu === 'group:' + item.key,
                label: (item.title || item.key) + ' 授权方式',
                value: item.mode || (item.on === false ? 'deny' : 'ask'),
                options: GRANT_OPTIONS,
                // 能力组最后一行在面板底部，菜单向上展开。
                side: index === groups.length - 1 ? 'top' : 'bottom',
                onToggle: props.onToggleGrantMenu,
                onChange: (mode) => props.onToggleGroupMode(item.key, mode),
              }),
            })),
          note: groups.length ? '能力组关闭后，即使应用被允许也不可用。' : '',
        }),
        group({
          title: '应用授权',
          rows: [appsToolbar({
            query: list.query || '',
            canRevoke: consenting.length > 0 && list.supported !== false,
            onQuery: props.onSearch,
            onRevokeAll: props.onRevokeAll,
          })].concat(appRows),
          note: props.notice || (list.supported === false
            ? '当前 Deck 客户端没有应用列表接口，这里只列出已经申请过授权的应用。'
            : (list.loading === true || apps.length === 0 ? ''
              : '已显示 ' + apps.length + ' / ' + list.total + ' 个应用，继续下滑加载更多。')),
          failed: Boolean(props.notice),
          role: 'status',
        })));
  }
  /** 没有原生组件可放按钮时的说明行：同一套行几何，只显示文字。 */
  function noticeRow(props) {
    return React.createElement('div', { 'data-deck-row': '', style: S.row },
      React.createElement('div', { style: S.rowText },
        React.createElement('div', { style: S.title }, props.title),
        props.detail ? React.createElement('div', { style: S.desc }, props.detail) : null));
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

  const updateTitles = { runtime: 'DSH 运行时', plugins: 'Deck 插件', apk: 'APP 版本' };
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
    const names = { plugins: 'Deck 插件', bridge: 'Deck 设置插件', touch: 'Deck 触控插件', phone: 'Deck 手机控制插件', runtime: 'DSH 运行时', apk: 'APP' };
    const running = Object.keys(names).filter(key => rows[key] && livePhases.has(rows[key].phase));
    if (!running.length) return '';
    const key = running.find(item => item === 'runtime') || running[0];
    const ro = rows[key] || {};
    const percent = ro.total > 0 ? Math.round(ro.received * 100 / ro.total) + '%' : '';
    const version = ro.version ? (ro.current ? ro.current + ' → ' + ro.version : ro.version) : '';
    const detail = ro.message || percent;
    return '更新中：' + [names[key], version, detail].filter(Boolean).join(' · ') +
      (running.length > 1 ? '（共 ' + running.length + ' 项）' : '');
  }

  function summarizePlugins(rows) {
    if (rows.plugins) return rows.plugins;
    // 新宿主把三个独立插件汇成一条 plugins 行；旧宿主分别上报 bridge/touch/phone。
    // 缺某一行时不能拿空行去压真实相位，否则「已是最新」会被空行的 idle 顶成「尚未检查」。
    const plugins = [rows.bridge, rows.touch, rows.phone].filter(Boolean);
    if (!plugins.length) return { phase: 'idle' };
    const priorities = ['applying', 'downloading', 'queued', 'checking', 'checkfailed', 'failed', 'available', 'idle', 'done', 'current'];
    const active = priorities.map(phase => plugins.find(row => (row.phase || 'idle') === phase)).find(Boolean) || plugins[0];
    const available = plugins.filter(canDownload).length;
    return {
      ...active,
      // 汇总行沿用最需要处理的那一行的版本；三行全是最新时由 active 自己显示当前版本。
      current: active.current || '',
      version: active.version || '',
      summary: available > 1 ? available + ' 项可更新' : '',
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
    const status = target.summary || (progress
      ? (percent !== null ? percent + '%' : downloaded ? '已下载 ' + downloaded : updateLabels[phase])
      : updateLabels[phase]);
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
    const targets = { runtime: rows.runtime || {}, plugins: summarizePlugins(rows), apk: rows.apk || {} };
    const busy = props.updates?.npmRunning || Object.values(rows).some(row =>
      ['checking', 'downloading', 'opening', 'install'].includes(row.phase));
    const running = props.updates?.npmRunning || Object.values(rows).some(row => updateInProgress.has(row.phase));
    const sameChannel = props.updates?.channel === props.selectedChannel;
    // 插件由 DSH 插件页管理：宿主不上报插件行时就不显示这一项，也不能拿它压「一键更新」。
    const pluginKeys = rows.plugins ? ['plugins'] : ['bridge', 'touch', 'phone'].filter(key => rows[key]);
    const updateKeys = pluginKeys.concat(['runtime', 'apk']).filter(key => rows[key]);
    const items = ['runtime', ...pluginKeys.length > 0 ? ['plugins'] : [], 'apk'];
    const canUpdateAll = sameChannel && updateKeys.length > 0 && updateKeys.every(key =>
      !['idle', 'checking', 'checkfailed'].includes(rows[key].phase)) &&
      Object.values(rows).some(canDownload);
    return React.createElement(Modal, {
      open: true, title: '检查更新', closeLabel: '关闭', onClose: props.onClose,
      footer: props.supported && React.createElement(React.Fragment, null,
        React.createElement(Button, { variant: 'outline', onClick: props.check, disabled: busy || running }, '重新检查'),
        React.createElement(Button, {
          variant: 'primary', onClick: () => props.start('all'), disabled: !canUpdateAll || running,
        }, '一键更新')),
    }, !props.supported
      ? React.createElement('p', { role: 'status' }, '当前 APK 缺少更新接口，需要 Deck 0.1.57 或以上。')
      : React.createElement(React.Fragment, null,
        props.notice && React.createElement('p', { role: 'status' }, props.notice),
        running && React.createElement('p', null, '关掉这个弹窗不会中断更新，随时可以回来查看进度。'),
        ...items.map(key => {
          const title = updateTitles[key];
          const target = targets[key];
          const canContinue = key === 'apk' && target.phase === 'permission';
          const action = sameChannel && (canDownload(target) || canContinue)
            ? { label: canContinue ? '继续安装' : target.phase === 'failed' ? '重试' : '更新', run: () => props.start(key) }
            : null;
          return updateLine({ title, row: target, action });
        })));
  }

  // 应用列表搜索的防抖定时器（200ms）；面板关掉时清掉，避免关窗后还在查。
  let appsSearchTimer = 0;
  const APPS_PAGE_SIZE = 50;

  /** Deck 设置页：原生行 + 原生弹窗，全部状态来自原生桥的设置快照。 */
  function AppSettingsSection() {
    const [settings, setSettings] = React.useState(readSettings);
    // 手机权限行单独存：原生 phoneStatus() 与设置快照是两条来源，前台切换时一起刷新。
    const [phoneStatus, setPhoneStatus] = React.useState(readPhoneStatus);
    const [phoneGrants, setPhoneGrants] = React.useState(readPhoneGrants);
    const [permissionHint, setPermissionHint] = React.useState('');
    const [phoneActionNote, setPhoneActionNote] = React.useState({ text: '', where: '' });
    const [controlError, setControlError] = React.useState('');
    const [grantNotice, setGrantNotice] = React.useState('');
    const [phonePanelOpen, setPhonePanelOpen] = React.useState(false);
    // 应用授权列表：phoneApps 分页（默认 50）；needsPermission 时只显示一行权限提示。
    const [appList, setAppList] = React.useState({
      apps: [], total: 0, needsPermission: false, supported: true, loading: false, done: false, query: '', notice: '',
    });
    const appsLoadingRef = React.useRef(false);
    const [appDetail, setAppDetail] = React.useState(null);
    const [grantMenuOpen, setGrantMenuOpen] = React.useState('');

    const [floatingOpen, setFloatingOpen] = React.useState(false);
    const [volumeKeyOpen, setVolumeKeyOpen] = React.useState(false);
    const [updateDialog, setUpdateDialog] = React.useState(null);
    const [updateNotice, setUpdateNotice] = React.useState('');
    const refresh = () => {
      setSettings(readSettings());
      setPhoneStatus(readPhoneStatus());
      setPhoneGrants(readPhoneGrants());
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
    const update = state.update || {};
    const deckUpdates = state.deckUpdates;
    const live = liveUpdate(deckUpdates);
    const updateSupported = typeof window.DeckShellBridge?.checkDeckUpdates === 'function' &&
      typeof window.DeckShellBridge?.downloadDeckUpdate === 'function';
    const npmBusy = deckUpdates?.npmRunning || Object.values(deckUpdates?.rows || {}).some(item => item.phase === 'checking');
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
    // 原生说明：权限跳转只开系统页（运行时权限走系统弹窗）；返回 false 表示这一项
    // 没有可跳的页面 —— 就地提示，别留一个点了没反应的入口。
    const openPermission = (key) => {
      // 旧版 APK 没有 openPermissionTarget：不给假入口，就地提示。
      if (!hasBridge('openPermissionTarget')) {
        setPermissionHint(PHONE_GROUP[key] || '手机权限');
        return;
      }
      const opened = callBridge('openPermissionTarget', key);
      if (opened === false) {
        setPermissionHint(PHONE_GROUP[key] || '手机权限');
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
      pairing: '已打开无线调试设置：打开无线调试并点「使用配对码配对设备」，配对码填在 Deck 通知里（需允许通知）。',
      shizuku_permission: '请在 Shizuku 的授权弹框里允许 Deck。',
      shizuku_open: '请打开 Shizuku 并启动服务，回来后再点一次。',
      shizuku_ready: 'Shizuku 已授权。',
      not_installed: '未安装 Shizuku，先安装后再授权。',
    };
    const runPhoneAction = (method, where) => {
      if (!phoneAuth || !hasBridge(method)) return;
      // Some older native bridges enabled control as a side effect of connecting.
      // Require a separate switch action before invoking any connection method.
      const current = readPhoneGrants() ?? readSettings()?.phoneControl;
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

    // 授权面板：写原生 → 用返回值判断成败 → 重新读 phoneGrants()，失败就地提示。
    const writeGrant = (done) => {
      if (done === true) {
        setGrantNotice('');
        setPhoneGrants(readPhoneGrants());
        return;
      }
      setGrantNotice('没有写入成功，稍后再试；手机没连接时也会这样。');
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
    const togglePhoneGroup = (group, on) => writeGrant(callBridge('setPhoneGroupEnabled', group, on));
    const togglePhoneGroupMode = (group, mode) => writeGrant(hasBridge('setPhoneGroupMode')
      ? callBridge('setPhoneGroupMode', group, mode)
      : callBridge('setPhoneGroupEnabled', group, mode !== 'deny'));
    // 面板里的权限行同样只跳系统页；没有可跳页面时就地提示。
    const openPanelPermission = (key) => {
      if (!hasBridge('openPermissionTarget')) {
        setGrantNotice('当前 Deck 客户端没有可跳转的系统页，请在系统设置里手动开启。');
        return;
      }
      const opened = callBridge('openPermissionTarget', key);
      if (opened === false) {
        setGrantNotice('这一项没有可直接跳转的系统页，请在系统设置里手动开启。');
        return;
      }
      setGrantNotice('');
      setTimeout(refresh, 900);
      setTimeout(refresh, 2600);
    };
    React.useEffect(() => {
      // 面板开着时盯权限变化：刚授予「已安装应用信息」后直接从第一页重来。
      if (!phonePanelOpen) return undefined;
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
      const reload = () => {
        if (!hasBridge('phoneApps')) { loadApps('', false); return; }
        const parsed = readPhoneApps('', 0, APPS_PAGE_SIZE);
        if (!parsed) { loadApps('', false); return; }
        setAppList({
          apps: parsed.apps,
          total: Number(parsed.total) || parsed.apps.length,
          needsPermission: parsed.needsPermission === true,
          supported: true,
          loading: false,
          query: '',
          notice: '',
        });
      };
      window.addEventListener('deck-permissions-changed', reload);
      return () => { window.removeEventListener('deck-permissions-changed', reload); };
    }, [phonePanelOpen]);
    // 应用授权列表：phoneApps 分页（默认 50）；没有这个桥的旧 APK 退化成 phoneGrants 列表。
    const loadApps = (query, append) => {
      const nextQuery = query === undefined ? appList.query : query;
      if (!hasBridge('phoneApps')) {
        const grants = readPhoneGrants() || phoneGrants;
        const apps = (grants && Array.isArray(grants.apps) ? grants.apps : []).map(app => {
          const decisions = (app.grants || []).filter(grant => grant.decision && grant.decision !== 'default');
          return {
            package: app.package,
            label: app.label,
            allowed: decisions.filter(grant => grant.decision === 'allow').length,
            denied: decisions.filter(grant => grant.decision === 'deny').length,
            changed: decisions.length,
          };
        });
        setAppList({
          apps, total: apps.length, needsPermission: false, supported: false,
          loading: false, query: nextQuery, notice: '',
        });
        return;
      }
      const parsed = readPhoneApps(nextQuery, append ? appList.apps.length : 0, APPS_PAGE_SIZE);
      if (!parsed) {
        setAppList(Object.assign({}, appList, {
          query: nextQuery, loading: false, notice: '读取应用列表失败，稍后再试。',
        }));
        return;
      }
      const incoming = Array.isArray(parsed.apps) ? parsed.apps : [];
      const seen = new Set(append ? appList.apps.map(app => app.package) : []);
      const merged = append ? appList.apps.concat(incoming.filter(app => !seen.has(app.package))) : incoming;
      const total = Number(parsed.total) || merged.length;
      setAppList({
        apps: merged,
        total,
        needsPermission: parsed.needsPermission === true,
        supported: true,
        loading: false,
        // 到底了就停：已经覆盖 total，或这一页没数据。
        done: incoming.length === 0 || merged.length >= total,
        query: nextQuery,
        notice: '',
      });
    };
    const searchApps = (event) => {
      const value = event && event.target ? event.target.value : '';
      setAppList(Object.assign({}, appList, { query: value }));
      if (appsSearchTimer) clearTimeout(appsSearchTimer);
      appsSearchTimer = setTimeout(() => { appsSearchTimer = 0; loadApps(value, false); }, 200);
    };
    const openPhonePanel = () => {
      setPhoneActionNote({ text: '', where: '' });
      setControlError('');
      setPhonePanelOpen(true);
      setGrantNotice('');
      loadApps('', false);
    };
    const closePhonePanel = () => {
      if (appsSearchTimer) { clearTimeout(appsSearchTimer); appsSearchTimer = 0; }
      setPhoneActionNote({ text: '', where: '' });
      setPhonePanelOpen(false);
      setAppDetail(null);
    };
    const loadMoreApps = () => {
      if (appsLoadingRef.current) return;
      if (!appList.supported || appList.needsPermission || appList.loading || appList.done) return;
      if (appList.apps.length >= appList.total) return;
      appsLoadingRef.current = true;
      setAppList(Object.assign({}, appList, { loading: true }));
      try {
        loadApps(appList.query, true);
      } finally {
        appsLoadingRef.current = false;
      }
    };
    const onAppsScroll = (event) => {
      const el = event && event.currentTarget;
      if (!el) return;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadMoreApps();
    };
    const openAppDetail = (app) => setAppDetail(app);
    const revokeAllApps = () => {
      const targets = appList.apps.filter(app => appModified(app) > 0);
      if (!targets.length) return;
      if (hasBridge('revokeAllPhoneGrants')) {
        writeGrant(callBridge('revokeAllPhoneGrants'));
      } else {
        const failed = targets.filter(app => callBridge('revokePhoneGrants', app.package, 0) !== true);
        setGrantNotice(failed.length ? failed.length + ' 个应用没有撤销成功，稍后再试。' : '');
        setPhoneGrants(readPhoneGrants());
      }
      loadApps(appList.query, false);
    };
    const grantApp = (app, group, decision) => {
      const done = callBridge('setPhoneGrant', app.package, 0, group, decision) === true;
      if (!done) { setGrantNotice('没有写入成功，稍后再试；手机没连接时也会这样。'); return; }
      setGrantNotice('');
      setPhoneGrants(readPhoneGrants());
      // 改完重新拉列表：桥按 changedAt 排序，改过的应用会浮到前面。
      loadApps(appList.query, false);
    };
    const revokeOneApp = (app) => {
      const done = callBridge('revokePhoneGrants', app.package, 0) === true;
      if (!done) { setGrantNotice('撤销没有成功，稍后再试。'); return; }
      setGrantNotice('');
      setPhoneGrants(readPhoneGrants());
      setAppDetail(null);
      loadApps(appList.query, false);
    };
    const host = state.host || {};
    const phone = typeof state.phone === 'string' && state.phone ? state.phone : '不可用';
    const phoneControl = state.phoneControl || {};
    const controlEnabled = phoneGrants?.enabled ?? phoneControl.enabled;
    const phoneSetupValue = controlEnabled === false ? '去设置'
      : phoneControl.ready === true ? '已连接'
      : controlEnabled === true ? '去连接' : '';
    const shizuku = typeof state.shizuku === 'string' ? state.shizuku : '';
    const wireless = typeof state.wireless === 'string' ? state.wireless : '';
    const previewAutoHide = state.previewAutoHide === true;
    const channel = state.runtimeChannel || (state.runtimeVersion
      ? (/-alpha(?:[.-]|$)/i.test(state.runtimeVersion) ? 'alpha' : 'latest')
      : (state.updateChannel === 'alpha' ? 'alpha' : 'latest'));
    const updateFailed = update.phase === 'failed' ||
      Object.values(deckUpdates?.rows || {}).some(item => item.phase === 'failed');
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
    // 面板 B 的三个开关都写原生 setFloatingPreference，写成功才改本地快照。
    const setFloatingPref = (key) => {
      const next = !state[key];
      if (callBridge('setFloatingPreference', key, next) === true) {
        setSettings(Object.assign({}, state, { [key]: next }));
      }
    };

    // 权限行来自原生 phoneStatus()（扁平 key 列表）；没有这个桥的旧 APK 退回设置快照。
    // 布局照原生设置页：分组标题 + 卡片，行里只有标题/说明/状态，不再每行挂按钮。
    const phoneState = Array.isArray(phoneStatus) && phoneStatus.length > 0 ? phoneStatus
      : (Array.isArray(state.permissionGroups)
        ? state.permissionGroups.flatMap(item => (item.rows || []).map(entry => ({
          key: entry.key, title: entry.title, status: entry.status, on: entry.enabled === true,
        })))
        : []);
    // 主页面按 key 取状态；面板 A 只显示摘要，不再重复这些行。
    const statusOf = (key) => {
      const entry = phoneState.find(item => item.key === key);
      return entry && entry.status ? entry.status : '';
    };
    const toggleVolumeKeyDarkScreen = () => {
      const next = !state.volumeKeyDarkScreen;
      if (callBridge('setVolumeKeyDarkScreen', next) === true) {
        setSettings(Object.assign({}, state, { volumeKeyDarkScreen: next }));
      }
    };
    const changeChannel = (next) => {
      if (!busy && !npmBusy && next !== channel) openUpdates(next);
    };
    const darkScreenMode = ['ScreenOff', 'Overlay'].includes(state.darkScreenMode);

    return React.createElement('div', {
      'aria-label': 'Deck 设置',
      'data-deck-settings': 'app',
      style: S.section,
    },
      group({ title: '连接', overview: true, rows: [
        row({
          title: 'DSH 连接',
          featured: true, tone: host.alive ? 'good' : null,
          desc: state.runtimeVersion ? '本机 · ' + state.runtimeVersion : '本机运行环境',
          value: host.alive ? '运行中' : '未连接',
        }),
        row({
          title: '手机连接',
          featured: true, tone: phoneControl.ready && controlEnabled ? 'good' : null,
          desc: '管理控制权限与应用授权',
          value: phone,
          onClick: openPhonePanel,
        }),
        ...(phoneAuth && hasBridge('connectPhone') ? [row({
          id: 'phone-setup', title: '手机操作',
          desc: controlEnabled === false ? '打开手机控制后可连接' : '自动选择可用的手机助手',
          value: phoneSetupValue,
          tone: phoneControl.ready && controlEnabled ? 'good' : 'action',
          onClick: () => runPhoneAction('connectPhone', '连接'),
        })] : []),
        phoneAuth ? React.createElement('details', {
          key: 'methods', 'data-deck-methods': '', style: { minWidth: 0 },
        },
          React.createElement('summary', {
            style: { cursor: 'pointer', color: muted, fontSize: 13, padding: '14px 0', lineHeight: '20px' },
          }, '连接方式'),
          row({ id: 'helper', title: '手机助手', value: statusOf('phoneHelper'),
            desc: '自动连接', onClick: hasBridge('connectPhone') ? () => runPhoneAction('connectPhone', '连接') : undefined }),
          shizuku && row({ id: 'shizuku', title: 'Shizuku', value: shizuku,
            desc: '使用已安装的 Shizuku 服务',
            onClick: hasBridge('grantShizuku') ? () => runPhoneAction('grantShizuku', '连接') : undefined }),
          wireless && row({ id: 'wireless', title: '无线调试', value: wireless, last: true,
            desc: '配对或重新连接', onClick: hasBridge('connectWireless') ? () => runPhoneAction('connectWireless', '连接') : undefined }),
        ) : shizuku ? row({ id: 'shizuku', title: 'Shizuku', value: shizuku }) : null,
      ],
        note: phoneActionNote.where === '连接' ? phoneActionNote.text : '' }),

      group({ title: '通知与后台任务', rows: [
        row({
          title: '通知',
          desc: PHONE_DESC.notifications,
          value: statusOf('notifications'), tone: phoneState.find(item => item.key === 'notifications')?.on ? 'good' : null,
          onClick: () => openPermission('notifications'),
        }),
        row({
          title: '不限制电池用量',
          desc: PHONE_DESC.battery,
          value: statusOf('battery'), tone: phoneState.find(item => item.key === 'battery')?.on ? 'good' : null,
          onClick: () => openPermission('battery'),
        }),
      ],
        note: permissionHint === '通知与后台任务'
          ? '这一项没有可直接跳转的系统页，按上面的说明在系统设置里手动开启。'
          : '' }),

      group({ title: '手机预览与操控', rows: [
        row({
          title: '悬浮窗设置',
          desc: '悬浮胶囊与副屏预览',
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
        row({
          title: '无障碍',
          desc: PHONE_DESC.accessibility,
          value: statusOf('accessibility'), tone: phoneState.find(item => item.key === 'accessibility')?.on ? 'good' : null,
          onClick: () => openPermission('accessibility'),
        }),
        !phoneAuth && row({
          title: '手机助手', desc: PHONE_DESC.phoneHelper, value: statusOf('phoneHelper'),
        }),
      ],
        note: (phoneActionNote.where === '手机预览与操控' ? phoneActionNote.text : '') || (permissionHint === '手机预览与操控'
          ? '这一项没有可直接跳转的系统页，按上面的说明在系统设置里手动开启。'
          : '') }),

      group({ title: '能力', rows: [
        row({ title: '画中画', desc: '离开 Deck 后继续查看任务', value: state.pip === false ? '已关闭' : '已开启' }),
        row({ title: 'Teach', desc: '演示一次即生成技能', value: state.teach === false ? '已关闭' : '已开启' }),
      ]}),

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
              onChange: changeChannel, disabled: busy || npmBusy,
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
        grants: phoneGrants,
        phoneRows: phoneState,
        notice: grantNotice,
        openPermission: openPanelPermission,
        appList,
        onSearch: searchApps,
        onLoadMore: loadMoreApps,
        onScroll: onAppsScroll,
        onRevokeAll: revokeAllApps,
        onOpenApp: openAppDetail,
        onClose: closePhonePanel,
        controlError,
        onToggleControl: togglePhoneControl,
        onToggleGroup: togglePhoneGroup,
        onToggleGroupMode: togglePhoneGroupMode,
        phoneAuth,
        phoneActionNote: phoneActionNote.where === 'panel' ? phoneActionNote.text : '',
        helperStatus: statusOf('phoneHelper'),
        shizuku,
        wireless,
        onConnectPhone: hasBridge('connectPhone') ? () => runPhoneAction('connectPhone', 'panel') : undefined,
        onGrantShizuku: hasBridge('grantShizuku') ? () => runPhoneAction('grantShizuku', 'panel') : undefined,
        onConnectWireless: hasBridge('connectWireless') ? () => runPhoneAction('connectWireless', 'panel') : undefined,
        openGrantMenu: grantMenuOpen,
        onToggleGrantMenu: setGrantMenuOpen,
      }),
      appDetail && AppDetailPanel({
        app: appDetail,
        grants: phoneGrants,
        notice: grantNotice,
        openKey: grantMenuOpen,
        onToggleMenu: setGrantMenuOpen,
        onGrant: grantApp,
        onRevoke: revokeOneApp,
        onClose: () => setAppDetail(null),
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
          desc: typeof state.volumeKeyDarkScreen === 'boolean' ? '在手机控制任务中使用。需要开启 Deck 无障碍服务。' : '请更新 Deck 客户端后使用。',
          checked: state.volumeKeyDarkScreen === true, onChange: toggleVolumeKeyDarkScreen,
          disabled: typeof state.volumeKeyDarkScreen !== 'boolean',
        }),
        darkScreenMode && row({
          title: '熄屏方案',
          desc: state.darkScreenMode === 'Overlay' ? '透明遮罩把亮度降到最低，屏幕其实还亮着。' : '物理熄屏需要已连接且支持此功能的手机助手。',
          control: React.createElement(SegmentedControl, {
            id: 'deck-volume-key-mode', label: '熄屏方案', value: state.darkScreenMode,
            options: [{ value: 'ScreenOff', label: '物理熄屏' }, { value: 'Overlay', label: '透明遮罩' }],
            onChange: (next) => {
              if (callBridge('setDarkScreenMode', next) === true) {
                setSettings(Object.assign({}, state, { darkScreenMode: next }));
              }
            },
          }),
        }),
      ]),
        React.createElement('p', { style: S.note }, '音量键熄屏只在手机控制任务里生效；物理熄屏要求手机助手已连接，否则只能把亮度降到最低。')),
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
            title: '副屏预览', desc: '任务画面的预览小窗。',
            checked: state.previewVisible === true, onChange: () => setFloatingPref('previewVisible'),
          }),
          switchRow({
            title: '自动隐藏', desc: '任务结束后自动收起预览小窗。',
            checked: previewAutoHide, onChange: toggleAutoHide,
          }),
        ]),
        card([
          row({
            title: '悬浮窗权限',
            desc: '需要在系统里允许 Deck 显示在其他应用上层。',
            value: statusOf('overlay'),
            onClick: () => openPanelPermission('overlay'),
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

  /** 分享导入弹窗：原生 Modal 列出文件与目标会话，导入走 composer 事件。 */
  function ShareIntakeModal(props) {
    const api = props.ctx;
    // 首帧就直接读原生桥：分享进来时页面可能已经带着待处理批次，省掉一次空渲染。
    const [pending, setPending] = React.useState(readShare);
    const [targets, setTargets] = React.useState([]);
    const [selected, setSelected] = React.useState('new');
    const [hint, setHint] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const created = React.useRef(null);

    React.useEffect(() => {
      let last = null;
      const check = () => {
        const batch = readShare();
        const signature = batch === null ? '' : JSON.stringify(batch);
        if (signature === last) return;
        last = signature;
        created.current = null;
        setBusy(false);
        setHint('');
        setSelected('new');
        setTargets([]);
        setPending(batch);
      };
      // 首帧的值已经由 useState(readShare) 取到；这里只负责之后到达的新批次。
      window.addEventListener(SHARE_EVENT, check);
      const timer = setInterval(check, 1200);
      return () => { window.removeEventListener(SHARE_EVENT, check); clearInterval(timer); };
    }, []);

    React.useEffect(() => {
      if (pending === null) return undefined;
      let active = true;
      (async () => {
        try {
          if (!api.remote || !api.remote.session) {
            logShare('remote.session missing');
            if (active) setHint('DSH 会话接口不可用，只能新建会话');
            return;
          }
          const value = unwrap(await api.remote.session.list({}), '读取会话列表失败');
          const items = Array.isArray(value)
            ? value
            : (value && (value.items || value.sessions || value.rows)) || [];
          logShare('session.list count', items.length);
          const grouped = new Set(api.workspaces.list.getSnapshot().items.flatMap(item => item.sessionIds));
          const visible = items.filter(item => item?.sessionId && item.origin !== 'subagent'
            && (item.blank !== true || grouped.has(item.sessionId)));
          const recent = visible
            .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
            .slice(0, 5);
          if (!active) return;
          setTargets(recent.map((item) => {
            const projected = item.projections && item.projections.values ? item.projections.values : null;
            const title = (projected && projected.title) || item.title
              || ('会话 ' + String(item.sessionId).replace('session-', '').slice(0, 8));
            return { id: item.sessionId, label: item.running === true ? title + ' · 运行中' : title };
          }));
        } catch (error) {
          logShare('session.list failed', error && error.message ? error.message : String(error));
          if (active) setHint('读取会话列表失败，可直接新建会话');
        }
      })();
      return () => { active = false; };
    }, [pending]);

    const finish = (discard) => {
      const bridge = shareBridge();
      const token = typeof pending?.token === 'string' ? pending.token : '';
      setPending(null);
      setTargets([]);
      setBusy(false);
      setHint('');
      try { if (bridge !== null) bridge.finishShare(token, discard === true); } catch (error) { /* 页面可能正在关闭 */ }
    };

    const confirm = async () => {
      if (busy || pending === null) return;
      setBusy(true);
      setHint('正在准备…');
      try {
        const files = Array.isArray(pending.files) ? pending.files : [];
        const text = files.length === 0 && typeof pending.text === 'string' ? pending.text.trim() : '';
        if (files.length === 0 && !text) throw new Error('没有可导入的内容');
        let sessionId = selected;
        if (selected === 'new') {
          if (!created.current) {
            const workspaces = api.workspaces.list.getSnapshot().items;
            const sessions = api.sessions.list.getSnapshot().byId;
            const workspace = workspaces.reduce((recent, item) => {
              const updatedAt = item.sessionIds.reduce(
                (latest, id) => Math.max(latest, sessions[id]?.updatedAt ?? 0),
                Date.parse(item.createdAt) || 0,
              );
              return recent === null || updatedAt > recent.updatedAt ? { item, updatedAt } : recent;
            }, null)?.item ?? await api.workspaces.initializeDefault();
            if (!workspace) throw new Error('没有可用的工作区');
            created.current = await api.sessions.create({ workspaceId: workspace.workspaceId });
          }
          sessionId = created.current;
        }
        const bridge = shareBridge();
        const attachments = files.map((file, index) => readShareFile(bridge, pending.token, index, file));
        api.uiWorkspace.openSession(sessionId);
        setHint('正在打开会话…');
        await addToComposer(sessionId, attachments, text);
        finish(true);
      } catch (error) {
        logShare('import failed', error && error.message ? error.message : String(error));
        setBusy(false);
        setHint(error && error.message ? error.message : '导入失败');
      }
    };

    if (pending === null) return null;
    const files = Array.isArray(pending.files) ? pending.files : [];
    const failures = Array.isArray(pending.failures) ? pending.failures : [];
    const options = [{ id: 'new', label: '新建会话' }, ...targets];
    return React.createElement('div', { 'data-deck-share': '' },
      React.createElement(Modal, {
        open: true,
        title: '导入到 Deck',
        description: files.length > 0 ? files.length + ' 个文件' : '分享内容',
        closeLabel: '关闭',
        onClose: () => { if (!busy) finish(true); },
        footer: React.createElement(React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: () => finish(true) }, '取消'),
          React.createElement(Button, { variant: 'primary', disabled: busy, onClick: confirm }, busy ? '正在导入…' : '导入')),
      },
        card(files.map((file, index) => row({
          id: 'file-' + index,
          title: file.name || ('文件 ' + (index + 1)),
          value: sizeText(file.bytes),
        }))),
        failures.map((failure, index) => React.createElement('p', { key: 'failure-' + index, role: 'alert' },
          (failure.name || '文件') + ' 未收下：' + (failure.reason === 'too_large' ? '超过大小上限' : '读取失败'))),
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

  // ---- 手机占用与授权卡片 ----
  // 手机工具被别的会话占着、或要用户授权时，结果是统一错误码 JSON：
  // {"ok":false,"error":"phone_in_use",...}。这里把它交给 DSH 原生审批卡工厂
  // conversation.approval.card，按钮仍然只调原生桥。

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

  /** 渲染 DSH 原生审批卡；没有工厂（旧版 DSH）时返回 null，调用方降级成说明行。 */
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

  /** 强占卡片：接管走原生桥；拒绝就是继续等待（App 侧继续挂起）。 */
  function PhoneTakeoverCard(props) {
    const [problem, setProblem] = React.useState('');
    const [closed, setClosed] = React.useState(false);
    if (closed) return null;
    if (!hasBridge('requestPhoneTakeover')) {
      return React.createElement('div', { 'data-deck-phone-takeover': '' },
        noticeRow({
          title: '另一个会话正在使用手机',
          detail: '这个会话要操作手机，需要先取得控制权。请更新 Deck 客户端后再试。',
        }));
    }
    const card = approvalCard(props, {
      requestKey: 'deck-phone-takeover:' + String(props.callId || props.sessionId || ''),
      title: '另一个会话正在使用手机',
      description: problem !== '' ? problem : '这个会话要操作手机，需要先取得控制权。',
      allowLabel: '强行接管',
      canAnswer: () => hasBridge('requestPhoneTakeover') && !closed,
      onAllow: async () => {
        // false = 这一路已经抢不到了（运行结束或别的会话先接管），别让按钮卡在「等待中…」。
        if (callBridge('requestPhoneTakeover', props.sessionId) !== true) {
          setProblem('这次接管没有成功：运行可能已经结束，重新发一次请求即可。');
          throw new Error('takeover rejected');
        }
        setClosed(true);
      },
      onReject: async () => { setClosed(true); },
    });
    return React.createElement('div', { 'data-deck-phone-takeover': '' },
      card || noticeRow({
        title: '另一个会话正在使用手机',
        detail: problem !== '' ? problem : '这个会话要操作手机，需要先取得控制权。',
      }));
  }

  /**
   * 副屏等待卡片：别的会话占着手机时，本会话的手机调用被无限期挂起（原生 MCP 不返回）。
   * 这里轮询原生桥 getPhoneLease()，只在本会话出现在 waiting 里时渲染原生审批卡：
   * 「强行接管」换手，「继续等待」收起卡片等对方结束（对方一结束，挂起的调用自己就会返回）。
   * 与授权卡同一条路：不自绘 DOM/内联样式。
   */
  function PhoneLeaseDock(props) {
    const [raw, setRaw] = React.useState('');
    React.useEffect(() => {
      if (!hasBridge('getPhoneLease')) return undefined;
      let active = true;
      const read = () => {
        const value = callBridge('getPhoneLease');
        if (!active) return;
        setRaw(typeof value === 'string' ? value : '');
      };
      read();
      const timer = setInterval(read, 1500);
      return () => { active = false; clearInterval(timer); };
    }, []);
    let lease = null;
    if (raw !== '') {
      try { lease = JSON.parse(raw); } catch (error) { lease = null; }
      if (lease === null || typeof lease !== 'object' || Array.isArray(lease)) lease = null;
    }
    const self = typeof props.sessionId === 'string' ? props.sessionId : '';
    const waiting = lease && Array.isArray(lease.waiting) ? lease.waiting : [];
    const mine = self !== '' && waiting.some(item =>
      item && typeof item.session === 'string' && (item.session === self || item.session.endsWith(self)));
    const renderFactorySlot = props.renderFactorySlot;
    if (!mine || typeof renderFactorySlot !== 'function') {
      return React.createElement('div', { 'data-deck-phone-lease': '' });
    }
    const owner = lease && typeof lease.owner === 'string' ? lease.owner : '';
    return React.createElement('div', { 'data-deck-phone-lease': '' },
      renderFactorySlot('conversation.approval.card', {
        requestKey: raw,
        title: '另一个会话正在使用手机',
        description: owner !== ''
          ? '会话 ' + owner + ' 正在用副屏。可以继续等待（它结束后自动交给你），也可以强行接管。'
          : '手机正被另一个会话使用。可以继续等待，也可以强行接管。',
        allowLabel: '强行接管',
        canAnswer: () => hasBridge('requestPhoneTakeover'),
        onAllow: async () => {
          if (callBridge('requestPhoneTakeover', self) !== true) throw new Error('takeover rejected');
          setRaw('');
        },
        onReject: async () => { setRaw(''); },
      }));
  }

  /** 授权卡片：标题/正文来自结果，允许/拒绝按 requestKey 交给原生桥。 */
  function PhonePermissionCard(props) {
    const [problem, setProblem] = React.useState('');
    const requestKey = phoneKey(props.requestKey);
    const detail = phoneText(props.detail);
    const title = phoneText(props.title) || '需要确认手机操作';
    // 参数必须一次性给全：原生 @JavascriptInterface 按「名字 + 参数个数」匹配，
    // 少传一个就整个调用失败（approvePhoneRequest 需要 requestKey 和 remember 两个）。
    const answer = (method, args) => async () => {
      // 原生返回 false = 这次申报已经失效（超时、换了一次申报、会话结束）；
      // 抛出后原生审批卡会复位，用户可以重试这次调用。
      if (callBridge.apply(null, [method].concat(args)) !== true) {
        setProblem('这次确认已经失效，重新让我执行一次即可。');
        throw new Error('phone answer rejected');
      }
      setProblem('');
    };
    // 没有确认编号、或旧版 App 没有答复方法时只显示说明：不放一个点不动的按钮。
    if (requestKey === null) {
      return React.createElement('div', { 'data-deck-phone-permission': '' },
        noticeRow({ title, detail: detail || '这次请求没有带确认编号，重新让我执行一次即可。' }));
    }
    if (!hasBridge('approvePhoneRequest') && !hasBridge('declinePhoneRequest')) {
      return React.createElement('div', { 'data-deck-phone-permission': '' },
        noticeRow({ title, detail: detail || '请更新 Deck 客户端后再确认这次手机操作。' }));
    }
    const card = approvalCard(props, {
      requestKey: 'deck-phone-permission:' + String(requestKey),
      title,
      ...(problem !== '' ? { description: problem } : detail !== '' ? { description: detail } : {}),
      allowLabel: '允许一次',
      canAnswer: () => hasBridge('approvePhoneRequest'),
      onAllow: answer('approvePhoneRequest', [requestKey]),
      onAlways: props.rememberable === true && hasBridge('approvePhoneRequest')
        ? answer('approvePhoneRequest', [requestKey, true])
        : undefined,
      onReject: answer('declinePhoneRequest', [requestKey]),
    });
    return React.createElement('div', { 'data-deck-phone-permission': '' },
      card || noticeRow({ title, detail: problem !== '' ? problem : detail }));
  }

  /** 没有卡片可讲时的手机工具行：原生行 + 原生灯箱看截图。 */
  function PhoneToolRow(props) {
    const [shot, setShot] = React.useState(null);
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
    const shotSrc = part => 'data:' + (typeof part.mimeType === 'string' ? part.mimeType : 'image/png') + ';base64,' + part.data;
    const screenshot = images.length > 0
      ? React.createElement(React.Fragment, null, images.map((part, index) => React.createElement(Button, {
        key: 'shot-' + index,
        variant: 'outline',
        size: 'sm',
        onClick: () => setShot(shotSrc(part)),
      }, images.length > 1 ? '截图 ' + (index + 1) : '查看截图')))
      : null;
    return React.createElement('div', { 'data-deck-phone-tool': '' },
      React.createElement(DisclosureRow, {
        icon: React.createElement(StateDot, {
          state: failed ? 'error' : props.phase === 'start' ? 'ongoing' : 'done',
        }),
        title: '手机 · ' + (PHONE_LABEL[name] || name || '工具'),
        running: props.phase === 'start',
        open: false,
        expandable: false,
        onToggle: NOOP,
        headerAccessory: screenshot,
      }),
      detail ? React.createElement('div', { role: 'status' }, detail) : null,
      shot !== null && React.createElement(ImageLightbox, {
        src: shot,
        alt: '手机截图',
        labels: { dialog: '手机截图', close: '关闭' },
        onClose: () => setShot(null),
      }));
  }

  /** 手机工具的原子视图：占用/授权结果换成原生审批卡，其余照旧显示一行。 */
  function PhoneToolView(props) {
    if (props.phase === 'preparing') return React.createElement(PhoneToolRow, props);
    const gate = phoneResultCode(props.block);
    if (gate === null) return React.createElement(PhoneToolRow, props);
    if (gate.kind === 'takeover') return React.createElement(PhoneTakeoverCard, props);
    return React.createElement(PhonePermissionCard, {
      ...props,
      title: gate.value.title,
      detail: gate.value.detail,
      requestKey: gate.value.requestKey,
      rememberable: gate.value.rememberable === true,
    });
  }

  /**
   * 手机控制授权卡片：直接渲染 DSH 原生审批卡（conversation.approval.card 工厂 slot），
   * 挂在 composer 上方的 conversation.input.dock；不自绘 DOM/内联样式。
   * 请求仍来自原生桥 getPhoneApproval() 轮询，三个选择回填给原生。
   */
  function PhoneApprovalDock(props) {
    const [raw, setRaw] = React.useState('');
    React.useEffect(() => {
      if (!hasBridge('getPhoneApproval')) return undefined;
      let active = true;
      const read = () => {
        const value = callBridge('getPhoneApproval');
        if (!active) return;
        setRaw(typeof value === 'string' ? value : '');
      };
      read();
      const timer = setInterval(read, 1500);
      return () => { active = false; clearInterval(timer); };
    }, []);
    let ask = null;
    if (raw !== '') {
      try { ask = JSON.parse(raw); } catch (error) { ask = null; }
      if (ask === null || typeof ask !== 'object' || Array.isArray(ask)) ask = null;
    }
    const renderFactorySlot = props.renderFactorySlot;
    // 只在自己会话里显示：原生带回来的 session 是「主机前缀.会话 id」，
    // slot 是 session 作用域注入，props.sessionId 就是当前会话。
    const owner = ask === null ? '' : (typeof ask.session === 'string' ? ask.session : '');
    const mine = owner === '' || !props.sessionId || owner === props.sessionId || owner.endsWith(props.sessionId);
    if (ask === null || !mine || typeof renderFactorySlot !== 'function') {
      return React.createElement('div', { 'data-deck-phone-approval': '' });
    }
    const answer = (method, args) => async () => {
      if (callBridge.apply(null, [method].concat(args)) !== true) throw new Error('phone approval rejected');
      setRaw('');
    };
    return React.createElement('div', { 'data-deck-phone-approval': '' },
      renderFactorySlot('conversation.approval.card', {
        requestKey: raw,
        title: typeof ask.title === 'string' && ask.title ? ask.title : '允许手机控制？',
        ...(typeof ask.detail === 'string' && ask.detail ? { description: ask.detail } : {}),
        allowLabel: '允许一次',
        canAnswer: () => hasBridge('getPhoneApproval'),
        onAllow: answer('approvePhoneRequest', [0, false]),
        onReject: answer('declinePhoneRequest', [0]),
        // 原生说这次不可记住时不给「始终允许」:点了也不会生效,别让按钮骗人。
        ...(ask.rememberable === true ? { onAlways: answer('approvePhoneRequest', [0, true]) } : {}),
      }));
  }

  /** 把插件挂到 DSH 的原生插槽上：设置分区、配置文件动作、手机工具视图、授权 dock。 */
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
    // 授权卡片用原生审批卡：会话 composer 上方的 dock 里轮询原生桥的待确认请求。
    if (window.DeckShellBridge && hasBridge('getPhoneApproval')) {
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'deck-phone-approval', order: 30,
        inject: sessionId => ({ sessionId }),
      }, PhoneApprovalDock));
    }
    // 副屏租约：手机被别的会话占着时，被挂起的那个会话自己出卡片（强行接管/继续等待）。
    if (window.DeckShellBridge && hasBridge('getPhoneLease')) {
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
