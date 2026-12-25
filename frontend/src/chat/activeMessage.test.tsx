import { act, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useActiveMessage } from './activeMessage'

// 平板上点一下亮着工具栏的那条：点别处收掉，点它自己、它打开的菜单和弹窗不收

describe('active message (finger, no phone layout)', () => {
  afterEach(() => (document.body.innerHTML = ''))

  function open() {
    document.body.innerHTML = `
      <div id="msg-m1" class="msg"><p class="msg-body">hi</p><div class="msg-tools"><button>👍</button></div></div>
      <div id="msg-m2" class="msg"><p class="msg-body">other</p></div>
      <div class="convo-menu"><button>复制</button></div>
      <div class="emoji-picker"><button>🎉</button></div>
      <dialog open><button>删除</button></dialog>
      <textarea></textarea>`
    const { result } = renderHook(() => useActiveMessage())
    act(() => result.current[1]('m1'))
    return () => result.current[0]
  }

  it.each(['#msg-m2 .msg-body', 'textarea', 'body'])('pressing %s puts it away', (where) => {
    const active = open()
    fireEvent.pointerDown(document.querySelector(where)!)
    expect(active()).toBeNull()
  })

  it.each(['#msg-m1 .msg-body', '.msg-tools button', '.convo-menu button', '.emoji-picker button', 'dialog button'])(
    'pressing %s keeps it',
    (where) => {
      const active = open()
      fireEvent.pointerDown(document.querySelector(where)!)
      expect(active()).toBe('m1')
    },
  )

  // 带触摸屏的笔记本：改用鼠标以后，两条的工具栏不会一起亮着
  it('switching to the mouse puts it away: moving onto another message or turning the wheel, but not over itself', () => {
    const active = open()
    const over = (where: string, pointerType: string) =>
      fireEvent.pointerMove(document.querySelector(where)!, { pointerType })
    over('#msg-m1 .msg-body', 'mouse')
    over('textarea', 'mouse')
    over('.convo-menu button', 'mouse')
    over('#msg-m2 .msg-body', 'touch')
    expect(active()).toBe('m1')
    over('#msg-m2 .msg-body', 'mouse')
    expect(active()).toBeNull()

    const again = open()
    fireEvent.wheel(document.querySelector('.convo-menu button')!)
    expect(again()).toBe('m1')
    fireEvent.wheel(document.querySelector('#msg-m2 .msg-body')!)
    expect(again()).toBeNull()
  })
})
