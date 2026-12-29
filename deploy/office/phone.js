// 手机上编辑器的样子（ADR-0039「手机上的界面」，设计稿 docs/mockups/phone-files.html）：编辑器自己那排小图标收起来，
// 下面换成带字的一排；它的面板改成从下面升起、有多少内容就多高。标题那一条是聊天室画的（撤销、⋯ 从那边发命令过来）。
// 底部这一排一定要画在这里、不能画在聊天室里：iPhone 只在同一次点击里放光标才弹键盘，隔着跨域消息就弹不出来。
// 靠的是编辑器页面里的 class 和 api，升级编辑器要重新看一遍手机。找不到的东西就跳过，不影响改文件。
// 改了这个文件要把 editor.html 里的 phone.js?v= 和 frontend/src/chat/FileEditor.tsx 里的 ?v= 都加一
window.PhoneFrame = (() => {
  const PATHS = {
    pen: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', find: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4', plus: 'M12 5v14M5 12h14',
    chat: 'M4 5h16v11H9l-5 4z', send: 'M4 12l16-8-6 16-3-7z', list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
    play: 'M7 4l12 8-12 8z', img: 'M4 5h16v14H4zM4 16l5-5 5 5 2-2 4 4M15 9h.01', tab: 'M4 5h16v14H4zM4 10h16M10 5v14',
    text: 'M5 6h14M12 6v13', sum: 'M17 5H6l6 7-6 7h11', chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8', more: 'M5 12h.01M12 12h.01M19 12h.01',
  }
  const WORDS = {
    zh: { find: '查找', comments: '评论', send: '发到聊天', edit: '编辑', cell: '改内容', format: '格式', insert: '插入', play: '放映', done: '完成',
      close: '收起', bold: '加粗', italic: '斜体', underline: '下划线', list: '列表', sum: '求和', formatMore: '更多格式', table: '表格',
      image: '图片', comment: '批注', fn: '函数', chart: '图表', other: '其他' },
    en: { find: 'Find', comments: 'Comments', send: 'Send to chat', edit: 'Edit', cell: 'Edit cell', format: 'Format', insert: 'Insert', play: 'Play', done: 'Done',
      close: 'Close', bold: 'Bold', italic: 'Italic', underline: 'Underline', list: 'List', sum: 'Sum', formatMore: 'More formatting', table: 'Table',
      image: 'Picture', comment: 'Comment', fn: 'Function', chart: 'Chart', other: 'More' },
  }
  const COLORS = {
    dark: '--bar:#111a31;--sheet:#18223f;--row:#1f2a4b;--ink:#f5f7fa;--dim:#9aa2b6;--edge:rgb(255 255 255/.09);--accent:#7357dc;--accent-text:#b9a6f7;--soft:rgb(138 105 232/.2);--desk:#0a1120',
    light: '--bar:#f7f7fd;--sheet:#fff;--row:#f1f2f9;--ink:#141a2e;--dim:#5b6378;--edge:rgb(20 26 46/.1);--accent:#6650cb;--accent-text:#5740c0;--soft:rgb(102 80 203/.12);--desk:#dfe2ee',
  }
  const CHROME = `
    body{display:flex;flex-direction:column;background:var(--desk);color:var(--ink);font:15px/1.4 system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;-webkit-tap-highlight-color:transparent}
    #editor,body>iframe:first-of-type{display:block;position:static!important;flex:1;min-height:0;height:auto!important}
    #phone-bar{flex:none;background:var(--bar);border-top:1px solid var(--edge);user-select:none;-webkit-user-select:none}
    #phone-bar[hidden]{display:none}
    #phone-bar button,#phone-insert button{font:inherit;color:inherit;border:0;background:none;padding:0;touch-action:manipulation}
    #phone-bar svg,#phone-insert svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
    .tools{display:flex;gap:2px;padding:6px}
    .tools button{flex:1;min-width:0;height:52px;border-radius:12px;display:grid;justify-items:center;align-content:center;gap:2px;font-size:12px!important;white-space:nowrap}
    .tools .main{color:#fff!important;background:var(--accent)!important}
    .strip{display:flex;align-items:center;padding:4px}
    .strip button{width:44px;height:44px;flex:0 1 44px;display:grid;place-items:center;border-radius:12px}
    .strip .t{font:700 19px Georgia,serif!important}
    .strip [aria-pressed=true]{background:var(--soft)!important;color:var(--accent-text)!important}
    .strip .done{width:auto;flex:none;margin-left:auto;padding:0 14px!important;color:var(--accent-text)!important;font-weight:600!important;white-space:nowrap}
    #phone-bar button:active,#phone-insert button:active{background:var(--soft)}
    button:focus-visible{outline:2px solid var(--accent-text);outline-offset:-3px}
    #phone-insert{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none;color:var(--ink)}
    #phone-insert::backdrop{background:rgb(3 7 18/.5)}
    #phone-insert .panel{position:absolute;inset:auto 0 0;max-height:80%;overflow:auto;background:var(--sheet);border-radius:22px 22px 0 0;padding:8px 14px 16px;animation:rise .22s ease-out}
    .grab{width:38px;height:4px;border-radius:9px;background:var(--dim);opacity:.45;margin:0 auto 4px}
    #phone-insert h2{margin:0;font-size:17px;display:flex;justify-content:space-between;align-items:center;min-height:44px}
    #phone-insert h2 button{color:var(--accent-text);font-weight:600;height:44px;padding:0 6px}
    #phone-insert .panel:focus{outline:0}
    .group{border-radius:14px;background:var(--row);overflow:hidden}
    .group button{width:100%;min-height:50px;display:flex;align-items:center;gap:14px;padding:0 14px!important;text-align:left}
    .group button+button{border-top:1px solid var(--edge)!important}
    @keyframes rise{from{transform:translateY(100%)}}
    @media(prefers-reduced-motion:reduce){#phone-insert .panel{animation:none}}`
  /** 放进编辑器页面里的样式：工具栏收起来，颜色跟聊天室走，面板从下面升起 */
  const INNER = `
    body{--brand-word:var(--accent-text)!important;--brand-cell:var(--accent-text)!important;--brand-slide:var(--accent-text)!important;--f7-theme-color:var(--accent-text)!important;
      --background-primary:var(--bar)!important;--background-secondary:var(--row)!important;--background-tertiary:var(--sheet)!important;--background-menu-divider:var(--edge)!important;
      --text-normal:var(--ink)!important;--text-secondary:var(--dim)!important;background:var(--desk)!important}
    .main-navbar,.fab,#idx-box-add-tab{display:none!important}
    body.chat-find .main-navbar{display:block!important}
    body:not(.chat-find) .page-with-subnavbar>.page-content{padding-top:0!important}
    .main-navbar .left,.main-navbar .right,.main-navbar .title,.main-navbar .main-logo{visibility:hidden}
    .searchbar-inner__left,.searchbar-inner__center,.searchbar-inner__right{visibility:visible}
    .main-navbar :is(.navbar-bg,.subnavbar,.searchbar,.searchbar-bg){background:var(--bar)!important}
    .searchbar-inner__right{display:flex!important;flex-flow:row nowrap!important;align-items:center;width:auto!important;flex:none!important;height:44px}
    .searchbar-inner__right .buttons-row{display:flex;flex-wrap:nowrap}
    .searchbar-input-wrap input{font-size:16px!important}
    #idx-celleditor.collapsed{flex:none!important;height:44px!important;background:var(--bar)!important}
    #idx-celleditor.collapsed :is(.ce-group,textarea){height:44px!important}
    #idx-celleditor.collapsed textarea{line-height:44px!important;padding-top:0!important;padding-bottom:0!important;font-size:16px!important}
    #box-cell-name{min-width:58px;display:flex!important;align-items:center;justify-content:center;border-right:1px solid var(--edge)}
    #box-cell-name::before{content:attr(data-cell);font-weight:700;font-size:15px;color:var(--ink)}
    #idx-btn-function,#box-cell-name #idx-cell-name{display:none!important}
    #idx-statusbar{flex:none!important;height:46px!important;background:var(--bar)!important;border-top:1px solid var(--edge)}
    #idx-statusbar .statusbar--box-tabs,#idx-statusbar ul{height:46px!important;display:flex;align-items:center;gap:4px;background:none!important}
    #idx-statusbar .statusbar--box-tabs{padding:0 6px}
    #idx-statusbar li{background:none!important;border:0!important;height:34px!important;border-radius:9px}
    #idx-statusbar li a{height:34px!important;line-height:34px!important;padding:0 14px!important;font-size:14px!important;color:var(--dim)!important;border:0!important;box-shadow:none!important;background:none!important}
    #idx-statusbar li.active{background:var(--soft)!important}
    #idx-statusbar li.active a{color:var(--accent-text)!important;font-weight:600}
    .sheet-modal.modal-in,.sheet-modal,.add-popup.popup{border-radius:22px 22px 0 0!important;overflow:hidden!important;background:var(--sheet)!important;height:var(--fit,50%)!important}
    .add-popup.popup{top:auto!important;bottom:0!important;margin:0!important;left:0!important;width:100%!important}
    :is(.sheet-modal,.add-popup) .navbar{height:52px!important;--f7-navbar-height:52px;background:var(--sheet)!important;color:var(--ink)!important}
    :is(.sheet-modal,.add-popup) .navbar :is(.title,.left a){color:var(--ink)!important}
    :is(.sheet-modal,.add-popup) :is(.navbar-bg,.navbar-inner){background:var(--sheet)!important;backdrop-filter:none!important}
    :is(.sheet-modal,.add-popup) .navbar-bg::after{background:var(--edge)!important}
    :is(.sheet-modal,.add-popup) .navbar-inner::before{content:'';position:absolute;left:50%;top:6px;width:38px;height:4px;margin-left:-19px;border-radius:9px;background:var(--dim);opacity:.45}
    :is(.sheet-modal,.add-popup) .page{--f7-page-navbar-offset:52px;background:var(--sheet)!important}
    :is(.sheet-modal,.add-popup) .page-content{padding-bottom:14px!important}
    :is(.sheet-close,.add-popup .popup-close) svg{display:none!important}
    :is(.sheet-close,.add-popup .popup-close)::after{content:var(--done);font-weight:600;font-size:16px;color:var(--accent-text);white-space:nowrap}
    :is(.sheet-close,.add-popup .popup-close){width:auto!important;min-width:56px;padding:0 12px!important}
    .tab-buttons{border-color:var(--edge)!important}
    .tab-buttons a{color:var(--accent-text)!important;border-color:var(--edge)!important}
    .tab-buttons a.tab-link-active{background:var(--accent)!important;color:#fff!important}
    .tab-buttons a.tab-link-active svg{fill:#fff!important}
    .tab-buttons .tab-link-highlight{display:none!important}
    :is(.sheet-modal,.add-popup) .row a.active{background:var(--soft)!important}
    :is(.sheet-modal,.add-popup) .item-inner{min-height:48px!important}`

  const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"${name === 'more' ? ' stroke-width="3"' : ''}/></svg>`
  const wait = (ms) => new Promise((done) => window.setTimeout(done, ms))

  return (options) => {
    const { kind, view, dark, lang, tell, asks = [] } = options
    const t = WORDS[lang === 'en' ? 'en' : 'zh']
    const colors = COLORS[dark ? 'dark' : 'light']
    const inside = () => document.querySelector('iframe').contentWindow
    const api = () => inside().Asc.editor
    const word = kind === 'word', cell = kind === 'cell'
    /** Word 先是看，点了「编辑」才改；Excel 是正在打一格 */
    let editing = false
    let state = { bold: false, italic: false, underline: false }

    document.documentElement.style.cssText = colors
    const style = document.createElement('style')
    style.textContent = CHROME
    document.head.append(style)
    const bar = document.createElement('nav')
    bar.id = 'phone-bar'
    bar.hidden = true
    document.body.append(bar)

    const tool = (does, icon, label, main) => `<button type="button" class="${main ? 'main' : ''}" data-do="${does}">${svg(icon)}${label}</button>`
    const small = (does, inner, label, pressed) =>
      `<button type="button" class="${inner.length === 1 ? 't' : ''}" data-do="${does}" aria-label="${label}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${inner}</button>`
    const draw = () => {
      const talk = (asks.includes('comments') ? tool('comments', 'chat', t.comments) : '') + (asks.includes('send') ? tool('send', 'send', t.send) : '')
      const now = view ? tool('find', 'find', t.find) + talk
        : editing ? null
          : word ? tool('find', 'find', t.find) + talk + tool('edit', 'pen', t.edit, true)
            : (cell ? tool('edit', 'pen', t.cell, true) : '') + tool('format', 'text', t.format) + tool('insert', 'plus', t.insert) + tool('find', 'find', t.find)
              + (cell ? '' : tool('play', 'play', t.play, true))
      const html = now ? `<div class="tools">${now}</div>`
        : `<div class="strip">${small('bold', 'B', t.bold, state.bold)}${small('italic', '<i>I</i>', t.italic, state.italic)}${small('underline', '<u>U</u>', t.underline, state.underline)
        }${word ? small('list', svg('list'), t.list) : small('sum', svg('sum'), t.sum)}${small('format', svg('text'), t.formatMore)}${small('insert', svg('plus'), t.insert)
        }<button type="button" class="done" data-do="close">${t.close}</button></div>`
      if (bar.innerHTML !== html) bar.innerHTML = html
      for (const letter of bar.querySelectorAll('.strip i, .strip u')) letter.parentElement.classList.add('t')
    }
    const set = (next) => {
      if (Object.keys(next).every((k) => state[k] === next[k])) return
      state = { ...state, ...next }
      draw()
    }

    const resize = () => {
      inside().dispatchEvent(new (inside().Event)('resize'))
      ;(api().asc_Resize ?? api().Resize)?.call(api())
    }
    const click = (selector) => {
      const found = inside().document.querySelector(selector)
      found?.click()
      return !!found
    }
    /** 编辑器收起来的那排按钮：从右数第几个 */
    const press = (fromEnd) => {
      const links = inside().document.querySelectorAll('#editor-navbar .right a')
      links[links.length - fromEnd]?.click()
    }

    // ---- 编辑器的面板：有多少内容就多高，往下拉收起来 ----
    const fit = (modal) => {
      const tabs = [...modal.querySelectorAll('.page-current .tab-active, .page-current .page-content, .page .page-content')].filter((x) => x.offsetHeight > 0)
      const page = tabs.find((x) => x.closest('.page-current')) ?? tabs[0]
      if (!page) return
      const body = [...page.children].reduce((sum, x) => sum + (inside().getComputedStyle(x).position === 'absolute' ? 0 : x.offsetHeight + parseFloat(inside().getComputedStyle(x).marginTop) + parseFloat(inside().getComputedStyle(x).marginBottom)), 0)
      const most = Math.round(inside().innerHeight * 0.72)
      modal.style.setProperty('--fit', `${Math.min(most, Math.max(150, Math.round(body) + 52 + 18))}px`)
    }
    const watchPanels = () => {
      const doc = inside().document
      let queued = 0
      const later = () => {
        if (queued) return
        queued = window.setTimeout(() => {
          queued = 0
          for (const m of doc.querySelectorAll('.sheet-modal.modal-in, .add-popup.modal-in')) fit(m)
        }, 30)
      }
      new (inside().MutationObserver)(later).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
      let from = null
      doc.addEventListener('touchstart', (e) => {
        const bar = e.target.closest?.('.navbar')
        const modal = bar?.closest('.sheet-modal, .add-popup')
        from = modal ? { modal, y: e.touches[0].clientY } : null
      }, { passive: true })
      doc.addEventListener('touchend', (e) => {
        if (from && e.changedTouches[0].clientY - from.y > 50) from.modal.f7Modal?.close()
        from = null
      }, { passive: true })
    }

    // ---- 查找：编辑器自己的查找条，用的时候才露出来 ----
    const find = () => {
      const doc = inside().document
      doc.body.classList.add('chat-find')
      doc.querySelector('#editor-navbar .searchbar')?.f7Searchbar?.enable()
      doc.querySelector('#editor-navbar .searchbar-input')?.focus()
      bar.hidden = true
      resize()
    }
    const watchFind = () => {
      const doc = inside().document, search = doc.querySelector('#editor-navbar')
      if (!search) return
      search.addEventListener('searchbar:disable', () => endFind())
      const done = doc.createElement('a')
      done.className = 'link chat-find-done'
      done.textContent = t.done
      done.style.cssText = 'padding:0 6px 0 10px;font-weight:600;white-space:nowrap;color:var(--accent-text);visibility:visible'
      done.addEventListener('click', () => {
        doc.querySelector('#editor-navbar .searchbar')?.f7Searchbar?.disable()
        endFind()
      })
      const place = () => {
        const right = doc.querySelector('#editor-navbar .searchbar-inner__right')
        if (right && !right.contains(done)) right.append(done)
      }
      place()
      watchFind.place = place
    }
    const endFind = () => {
      if (!inside().document.body.classList.contains('chat-find')) return
      inside().document.body.classList.remove('chat-find')
      inside().document.activeElement?.blur()
      bar.hidden = false
      resize()
    }

    // ---- 插入：先是一张短的单子，挑好了再打开编辑器的那一页 ----
    const sheet = document.createElement('dialog')
    sheet.id = 'phone-insert'
    sheet.setAttribute('aria-label', t.insert)
    document.body.append(sheet)
    /** 点开编辑器「添加」里的第几页、哪一项 */
    const add = async (tab, icon) => {
      const doc = inside().document
      press(3)
      for (let i = 0; i < 20 && !doc.querySelector('.add-popup.modal-in'); i++) await wait(25)
      if (tab) doc.querySelector(`.add-popup .page-current [data-tab="${tab}"], .add-popup [data-tab="${tab}"]`)?.click()
      if (!icon) return
      await wait(60)
      const use = [...doc.querySelectorAll('.add-popup use')].filter((x) => icon.test(x.getAttribute('href') ?? '') && x.closest('li, a.item-link, .item-content')?.getClientRects().length)
      const item = use.at(-1)?.closest('.item-link') ?? use.at(-1)?.closest('li') ?? use.at(-1)?.closest('.item-content')
      item?.click()
    }
    const PLACES = {
      table: () => word ? add('#add-table') : add('#add-other', /icon-add-table/),
      fn: () => add('#add-function'),
      chart: () => add('#add-chart'),
      image: () => add('#add-other', /icon-(ins)?image/),
      comment: () => add('#add-other', /icon-insert-comment/),
      other: () => add('#add-other'),
    }
    const row = (does, icon) => `<button type="button" data-add="${does}">${svg(icon)}${t[does]}</button>`
    sheet.innerHTML = `<div class="panel" tabindex="-1" autofocus><div class="grab"></div><h2>${t.insert}<button type="button" data-add="">${t.done}</button></h2><div class="group">${
      cell ? row('fn', 'sum') + row('chart', 'chart') : row('table', 'tab')}${row('image', 'img')}${row('comment', 'chat')}${row('other', 'more')}</div></div>`
    sheet.addEventListener('click', (e) => {
      const at = e.target.closest('[data-add]')
      if (!at && e.target.closest('.panel')) return
      sheet.close()
      if (at?.dataset.add) void PLACES[at.dataset.add]()
    })
    let pulled = 0
    sheet.addEventListener('touchstart', (e) => { pulled = e.touches[0].clientY }, { passive: true })
    sheet.addEventListener('touchend', (e) => e.changedTouches[0].clientY - pulled > 50 && sheet.close(), { passive: true })

    /** 放映时右上角放一个「完成」：编辑器自己只能一直点到最后一张才出得来 */
    const leavePlaying = async () => {
      const doc = inside().document
      for (let i = 0; i < 40 && !doc.querySelector('#pe-preview'); i++) await wait(25)
      const shown = doc.querySelector('#pe-preview')
      if (!shown) return
      bar.hidden = true
      const done = doc.createElement('button')
      done.type = 'button'
      done.textContent = t.done
      done.style.cssText = 'position:absolute;right:12px;top:12px;z-index:1;width:auto;height:44px;padding:0 18px;border:0;border-radius:99px;background:rgb(12 18 36/.82);color:#fff;font:600 16px system-ui'
      const stop = (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (e.type !== 'touchstart' && e.type !== 'touchmove') api().EndDemonstration()
      }
      for (const kind of ['touchstart', 'touchmove', 'touchend', 'click']) done.addEventListener(kind, stop, { passive: false })
      shown.append(done)
      while (shown.isConnected) await wait(150)
      bar.hidden = false
      resize()
    }

    const setEditing = (on) => {
      if (editing === on) return
      editing = on
      draw()
      tell('phone', { editing: on })
    }
    const DO = {
      find,
      comments: () => tell('ask', 'comments'),
      send: () => tell('ask', 'send'),
      edit: () => {
        if (word) {
          click('.fab a')
          setEditing(true)
          // 键盘要在这一下点击里叫出来，晚一点 iPhone 就不弹了
          inside().AscCommon.g_inputContext?.HtmlArea?.focus()
          return
        }
        const line = inside().document.querySelector('#idx-cell-content')
        line?.focus()
        line?.click()
      },
      close: () => {
        if (cell) api().asc_closeCellEditor(false)
        else click('.back-reader-mode')
        inside().document.activeElement?.blur()
        setEditing(false)
      },
      bold: () => cell ? api().asc_setCellBold(!state.bold) : api().put_TextPrBold(!state.bold),
      italic: () => cell ? api().asc_setCellItalic(!state.italic) : api().put_TextPrItalic(!state.italic),
      underline: () => cell ? api().asc_setCellUnderline(!state.underline) : api().put_TextPrUnderline(!state.underline),
      list: () => api().put_ListType(0, 1),
      sum: () => api().asc_insertInCell(api().asc_getFormulaLocaleName('SUM'), inside().Asc.c_oAscPopUpSelectorType.Func, false),
      format: () => {
        inside().document.activeElement?.blur()
        press(4)
      },
      insert: () => sheet.showModal(),
      // PPT 收起来的那排最左边是「放映」
      play: () => {
        inside().document.querySelector('#editor-navbar .right a')?.click()
        void leavePlaying()
      },
      undo: () => (api().asc_Undo ?? api().Undo).call(api()),
      print: () => api().asc_Print(),
    }
    const run = (name) => {
      try {
        DO[name]?.()
      } catch (reason) {
        console.warn('phone', name, reason)
      }
    }
    // 按住时不让焦点跑掉，不然键盘会缩回去
    bar.addEventListener('mousedown', (e) => e.preventDefault())
    bar.addEventListener('click', (e) => {
      const name = e.target.closest('[data-do]')?.dataset.do
      if (name) run(name)
    })

    const listen = () => {
      const a = api()
      const on = (name, act) => a.asc_registerCallback(name, act)
      const undo = (can) => tell('phone', { undo: can === true })
      if (cell) {
        on('asc_onCanUndoChanged', undo)
        const name = inside().document.querySelector('#box-cell-name')
        on('asc_onSelectionNameChanged', (at) => typeof at === 'string' && name?.setAttribute('data-cell', at.replaceAll('$', '')))
        name?.setAttribute('data-cell', (a.asc_getActiveRangeStr?.(0, true) ?? 'A1').replaceAll('$', ''))
        on('asc_onEditCell', (now) => setEditing(now !== inside().Asc.c_oAscCellEditorState.editEnd))
        on('asc_onSelectionChanged', (info) => {
          const font = info?.asc_getXfs?.()
          if (font) set({ bold: !!font.asc_getFontBold(), italic: !!font.asc_getFontItalic(), underline: !!font.asc_getFontUnderline() })
        })
        on('asc_onEditorSelectionChanged', (font) => font && set({ bold: !!font.asc_getFontBold?.(), italic: !!font.asc_getFontItalic?.(), underline: !!font.asc_getFontUnderline?.() }))
      } else {
        on('asc_onCanUndo', undo)
        on('asc_onBold', (x) => set({ bold: !!x }))
        on('asc_onItalic', (x) => set({ italic: !!x }))
        on('asc_onUnderline', (x) => set({ underline: !!x }))
      }
    }

    return {
      run,
      /** 编辑器的界面出来了：换上聊天室的样子 */
      dress: () => {
        const doc = inside().document
        doc.body.style.setProperty('--done', `"${t.done}"`)
        const css = doc.createElement('style')
        css.textContent = `html{${colors}}${INNER}`
        doc.head.append(css)
      },
      /** 文件读好了：接上命令，底部那一排出来 */
      ready: () => {
        const a = api()
        // 编辑器给自己的工具栏在页面顶上留了空，工具栏收起来了就不留
        const offset = a.SetMobileTopOffset
        if (offset) {
          a.SetMobileTopOffset = function (...args) {
            return offset.call(this, ...args.map((x) => typeof x === 'number' ? 0 : x))
          }
          a.SetMobileTopOffset(0, 0)
        }
        const skin = inside().AscCommon.GlobalSkin
        const desk = dark ? '#0a1120' : '#dfe2ee'
        if (skin && a.asc_setSkin && !cell) a.asc_setSkin({ ...skin, BackgroundColor: desk, BackgroundColorThumbnails: desk })
        // 中文不在它的词典里，每个字下面都是红线
        a.asc_setSpellCheck?.(false)
        listen()
        watchPanels()
        watchFind()
        draw()
        bar.hidden = false
        if (word && !view && options.start === 'edit') run('edit')
        resize()
      },
    }
  }
})()
