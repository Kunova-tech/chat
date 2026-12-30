import { useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { groupRoles } from '../api/chats'
import type { Conversation } from '../api/types'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { PersonAvatar } from './PersonAvatar'
import { useLastSeenTexts } from './usePresenceText'
import { UserPlusIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { usePeopleMap } from './names'
import { PersonCard } from './PersonCard'

/**
 * 小群头部的「人」按钮（像 Teams）：人的图标加人数，点开是成员名单，最上面一项「添加人员」。
 * 电脑上是贴着按钮的下拉菜单，手机上是从底部升起的列表；点成员看他的资料卡
 */
export function GroupPeopleButton({ conversation: c, onAdd }: { conversation: Conversation; onAdd: () => void }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const members = usePeopleMap(c.teamId)
  const mobile = useMobileShell()
  const button = useRef<HTMLButtonElement>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [sheet, setSheet] = useState(false)
  const [cardFor, setCardFor] = useState<string | null>(null)
  const lastSeenOf = useLastSeenTexts(menuAt !== null || sheet)

  const nameOf = (id: string) => members.get(id)?.displayName ?? t('chat.formerMember')
  const label = t('chat.groupMembers', { count: c.memberIds.length })

  const open = (e: MouseEvent<HTMLButtonElement>) => {
    if (mobile) return setSheet(true)
    if (menuAt) return setMenuAt(null)
    const box = e.currentTarget.getBoundingClientRect()
    setMenuAt({ x: box.right, y: box.bottom + 4 })
  }

  const items: ConvoMenuItem[] = [
    // 群锁定了，普通成员不能拉人
    ...(groupRoles(c, me.id).canEdit ? [{ key: 'add', label: t('chat.groupAddPeople'), icon: <UserPlusIcon />, onSelect: onAdd }] : []),
    ...c.memberIds.map((id, i) => ({
      key: `member-${id}`,
      label: nameOf(id),
      section: i === 0 ? t('chat.groupMembers', { count: c.memberIds.length }) : undefined,
      content: (
        <>
          <PersonAvatar name={nameOf(id)} userId={id} size={24} src={members.get(id)?.avatarUrl} active={members.get(id)?.active !== false} />
          <span className="group-member-lines">
            <span className="convo-menu-label name-clip">
              {nameOf(id)}
              {id === me.id && t('common.you')}
            </span>
            {members.get(id)?.active !== false && id !== me.id && lastSeenOf(id) && <span className="group-member-seen name-clip">{lastSeenOf(id)}</span>}
          </span>
        </>
      ),
      onSelect: () => {
        if (id !== me.id) setCardFor(id)
      },
    })),
  ]

  return (
    <>
      <button
        ref={button}
        type="button"
        className="convo-people"
        title={label}
        aria-label={label}
        aria-haspopup={mobile ? 'dialog' : 'menu'}
        aria-expanded={mobile ? undefined : menuAt !== null}
        // 菜单开着时再点这个按钮：别让「点到别处」先把菜单关掉、再被这一下点开
        onPointerDown={(e) => {
          if (menuAt) e.stopPropagation()
        }}
        onClick={open}
      >
        <UsersIcon />
        <span className="convo-people-count">{c.memberIds.length}</span>
      </button>
      {mobile ? (
        <Sheet open={sheet} onClose={() => setSheet(false)} side="bottom" label={label}>
          <p className="sheet-title">{label}</p>
          <div className="me-list">
            <button
              type="button"
              className="me-row"
              onClick={() => {
                setSheet(false)
                onAdd()
              }}
            >
              <UserPlusIcon />
              {t('chat.groupAddPeople')}
            </button>
            {c.memberIds.map((id) => (
              <button
                key={id}
                type="button"
                className="me-row"
                disabled={id === me.id}
                onClick={() => {
                  setSheet(false)
                  setCardFor(id)
                }}
              >
                <PersonAvatar name={nameOf(id)} userId={id} size={28} src={members.get(id)?.avatarUrl} active={members.get(id)?.active !== false} />
                <span className="group-member-lines">
                  <span className="name-clip">
                    {nameOf(id)}
                    {id === me.id && t('common.you')}
                  </span>
                  {members.get(id)?.active !== false && id !== me.id && lastSeenOf(id) && <span className="group-member-seen name-clip">{lastSeenOf(id)}</span>}
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      ) : (
        menuAt && (
          <ConvoMenu
            x={menuAt.x}
            y={menuAt.y}
            alignRight
            className="group-people-menu"
            label={label}
            items={items}
            onClose={(restoreFocus) => {
              setMenuAt(null)
              if (restoreFocus) button.current?.focus()
            }}
          />
        )
      )}
      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
    </>
  )
}
