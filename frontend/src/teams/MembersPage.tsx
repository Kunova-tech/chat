import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useAddMembers, useChangeRole, useMembers, useRemoveMember } from '../api/teams'
import type { Member, Role } from '../api/types'
import { ConvoMenu } from '../chat/ConvoMenu'
import { PersonDetails } from '../chat/PersonCard'
import { TeamPeoplePicker } from '../chat/dialogs'
import { formatDate } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { MoreIcon, SearchIcon, TrashIcon, UserPlusIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { useCurrentTeam } from './useCurrentTeam'

const ROLES: Role[] = ['admin', 'member']
/** 角色前面的小圆点：负责人紫色，成员绿色 */
const ROLE_DOT: Record<Role, string> = { admin: 'var(--violet)', member: 'var(--ok)' }

/**
 * 团队页的「成员」：大家都能看；公司管理员在这里也能移人、设负责人。
 * 普通员工在电脑上和别的页一样不放大标题：左边成员名单（搜索，负责人带小标签），右边是选中那个人的资料卡（发消息、通话都在上面）；
 * 管理员（电脑和手机）和手机上的所有人还是原来的一张成员卡片，管理员在卡片上加人、移人、设负责人，不跳管理后台
 */
export function MembersPage() {
  const { t } = useTranslation()
  const team = useCurrentTeam()!
  const me = useMe().data!
  const mobile = useMobileShell()
  // 管理员要能在这里管人，电脑上也用原来的成员卡片（不跳管理后台）
  if (!mobile && me.role !== 'superadmin') return <MembersSplit teamId={team.id} teamName={team.name} />
  return (
    <div className="page manage-page">
      <h1 className="page-title">{t('teams.members.title')}</h1>
      {/* 人数在下面卡片的头一行（「3 位成员」），这里不再写一遍 */}
      <TeamMembers teamId={team.id} teamName={team.name} manage={me.role === 'superadmin'} />
    </div>
  )
}

/** 电脑上的成员页：名单加资料卡 */
function MembersSplit({ teamId, teamName }: { teamId: string; teamName: string }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const members = useMembers(teamId)
  const [query, setQuery] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const list = members.data ?? []
  const q = query.trim().toLowerCase()
  const shown = q
    ? list.filter((m) => m.displayName.toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q))
    : list
  // 没选过时先选第一个
  const picked = shown.find((m) => m.userId === pickedId) ?? shown[0] ?? null
  return (
    <div className="employee-split members-split">
      <h1 className="visually-hidden">{t('teams.members.title')}</h1>
      <section className="employee-list-pane" aria-label={t('teams.members.listLabel', { team: teamName })}>
        <div className="employee-list-tools">
          <span className="employee-search-box">
            <SearchIcon width={16} height={16} aria-hidden="true" />
            <input
              type="search"
              className="input employee-search"
              value={query}
              placeholder={t('teams.members.search')}
              aria-label={t('teams.members.search')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </span>
        </div>
        <p className="members-split-count">{t('teams.memberCount', { count: list.length })}</p>
        <ErrorNotice error={members.error} />
        {members.isSuccess && list.length === 0 && <p className="empty">{t('teams.members.empty')}</p>}
        {list.length > 0 && shown.length === 0 && <p className="empty">{t('teams.members.noMatch', { query: query.trim() })}</p>}
        <ul className="employee-list">
          {shown.map((m) => (
            <li key={m.userId}>
              <button
                type="button"
                className="employee-item"
                aria-current={picked?.userId === m.userId ? 'true' : undefined}
                onClick={() => setPickedId(m.userId)}
              >
                <Avatar name={m.displayName} seed={m.userId} size={36} src={m.avatarUrl} />
                <span className="employee-item-text">
                  <span className="employee-item-name">
                    <span className="admin-name-text name-clip" title={m.displayName}>
                      {m.displayName}
                    </span>
                    {m.userId === me.id && <span className="muted">{t('common.you')}</span>}
                  </span>
                  {m.email && <span className="employee-item-sub name-clip">{m.email}</span>}
                </span>
                {m.role === 'admin' && <span className="employee-tag is-admin">{t('teams.role.admin')}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <div className="employee-detail-pane">{picked && <PersonDetails key={picked.userId} userId={picked.userId} />}</div>
    </div>
  )
}

/**
 * 一个团队的成员卡片：上面一行是标题、人数和搜索，下面每人一行（名字和邮箱、角色、加入日期、⋯）。
 * manage 为 true（公司管理员）时能加人、改角色、移出团队。在这里加的人进团队和「综合」；别的频道在频道里各自拉人。
 * title 不给时卡片上不写标题（页面自己的标题已经是「成员」）
 */
export function TeamMembers({ teamId, teamName, manage, title }: {
  teamId: string
  teamName: string
  manage: boolean
  title?: string
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const members = useMembers(teamId)
  const changeRole = useChangeRole(teamId)
  const remove = useRemoveMember(teamId)
  const add = useAddMembers(teamId)
  const [pending, setPending] = useState<Member | null>(null)
  const [menu, setMenu] = useState<{ member: Member; x: number; y: number } | null>(null)
  const [query, setQuery] = useState('')
  // 「添加成员」弹窗开着没有
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const menuButtons = useRef(new Map<string, HTMLButtonElement>())
  const list = members.data ?? []
  const q = query.trim().toLowerCase()
  const shown = q
    ? list.filter((m) => m.displayName.toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q))
    : list
  // 管理员自己不在这个团队里：多一个「把我加进团队」，进来以后才看得到频道、能在频道里拉人
  const canJoinMyself = manage && members.isSuccess && !list.some((m) => m.userId === me.id)

  return (
    <section className="member-card" aria-labelledby={title ? 'member-card-title' : undefined} aria-label={title ? undefined : t('teams.members.title')}>
      <div className="member-card-head">
        {title && (
          <h2 id="member-card-title" className="member-card-title">
            {title}
          </h2>
        )}
        {/* 有标题时标题旁边一个小数字；没有标题（手机的成员页）写成「3 位成员」，光一个数字看不懂 */}
        {members.isSuccess &&
          (title ? (
            <span className="member-card-count">{list.length}</span>
          ) : (
            <span className="member-card-total">{t('teams.memberCount', { count: list.length })}</span>
          ))}
        <span className="member-card-gap" />
        {canJoinMyself && (
          <Button
            variant="quiet"
            size="small"
            busy={add.isPending}
            onClick={() => add.mutate([me.id], { onSuccess: () => setStatus(t('teams.members.addedMyself')) })}
          >
            {t('teams.members.addMyself')}
          </Button>
        )}
        {manage && members.isSuccess && (
          <Button
            size="small"
            onClick={() => setAdding(true)}
          >
            <UserPlusIcon width={16} height={16} />
            {t('teams.members.add')}
          </Button>
        )}
        {list.length > 0 && (
          <label className="member-search">
            <SearchIcon width={15} height={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder={t('teams.members.search')}
              aria-label={t('teams.members.search')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </div>
      {manage && <p className="member-card-hint">{t('teams.manageTeam.membersHint')}</p>}
      <ErrorNotice error={members.error ?? changeRole.error ?? (adding ? null : add.error)} />
      <p className="visually-hidden" role="status">
        {status}
      </p>
      {members.isSuccess && list.length === 0 && <p className="member-card-empty">{t('teams.members.empty')}</p>}
      {list.length > 0 && shown.length === 0 && (
        <p className="member-card-empty">{t('teams.members.noMatch', { query: query.trim() })}</p>
      )}

      {shown.length > 0 && (
        <table className={`rows members-rows${manage ? '' : ' is-view'}`}>
          <thead className="visually-hidden">
            <tr>
              <th scope="col">{t('teams.members.name')}</th>
              <th scope="col">{t('teams.members.role')}</th>
              <th scope="col">{t('teams.members.joined')}</th>
              {manage && <th scope="col">{t('teams.members.remove')}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.userId}>
                <td className="member-cell">
                  <span className="row-person">
                    <Avatar name={m.displayName} seed={m.userId} size={32} src={m.avatarUrl} />
                    {/* 邮箱放在名字下面：少一列，窄的地方名字也不会被挤成一字一行 */}
                    <span className="member-who">
                      <span className="name-wrap">
                        {m.displayName}
                        {m.userId === me.id && <span className="muted">{t('common.you')}</span>}
                      </span>
                      {m.email && <span className="member-email">{m.email}</span>}
                    </span>
                  </span>
                </td>
                <td className="col-role">
                  {manage ? (
                    <SelectMenu
                      value={m.role}
                      label={t('teams.members.changeRole', { name: m.displayName })}
                      disabled={changeRole.isPending}
                      options={ROLES.map((r) => ({
                        value: r,
                        label: t(`teams.role.${r}`),
                        hint: t(`teams.members.roleHint.${r}`),
                        dot: ROLE_DOT[r],
                      }))}
                      onChange={(role) =>
                        changeRole.mutate(
                          { userId: m.userId, role },
                          {
                            onSuccess: () =>
                              setStatus(t('teams.members.roleChanged', { name: m.displayName, role: t(`teams.role.${role}`) })),
                          },
                        )
                      }
                    />
                  ) : (
                    <span className={`badge${m.role === 'admin' ? ' badge-admin' : ''}`}>{t(`teams.role.${m.role}`)}</span>
                  )}
                </td>
                <td className="col-date muted">{t('teams.members.joinedOn', { date: formatDate(m.joinedAt, i18n.language) })}</td>
                {manage && (
                  <td className="col-action">
                    <button
                      type="button"
                      className="icon-button member-more"
                      ref={(el) => {
                        if (el) menuButtons.current.set(m.userId, el)
                        else menuButtons.current.delete(m.userId)
                      }}
                      aria-label={t('teams.members.more', { name: m.displayName })}
                      aria-haspopup="menu"
                      aria-expanded={menu?.member.userId === m.userId}
                      onClick={(e) => {
                        const box = e.currentTarget.getBoundingClientRect()
                        setMenu({ member: m, x: box.right, y: box.bottom + 4 })
                      }}
                    >
                      <MoreIcon width={18} height={18} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          alignRight
          label={t('teams.members.more', { name: menu.member.displayName })}
          items={[
            {
              key: 'remove',
              label: t('teams.members.removeConfirm'),
              danger: true,
              icon: <TrashIcon />,
              onSelect: () => {
                remove.reset()
                setPending(menu.member)
              },
            },
          ]}
          onClose={(restoreFocus) => {
            if (restoreFocus) menuButtons.current.get(menu.member.userId)?.focus()
            setMenu(null)
          }}
        />
      )}

      <AddTeamMembersDialog
        teamId={teamId}
        teamName={teamName}
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(count) => setStatus(t('teams.members.added', { count }))}
      />

      <Dialog
        open={pending !== null}
        title={t('teams.members.removeTitle', { name: pending?.displayName ?? '', team: teamName })}
        onClose={() => setPending(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() =>
                remove.mutate(pending!.userId, {
                  onSuccess: () => {
                    setStatus(t('teams.members.removed', { name: pending!.displayName }))
                    setPending(null)
                  },
                })
              }
            >
              {t('teams.members.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('teams.members.removeBody')}</p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </section>
  )
}

/**
 * 「添加成员」弹窗：从公司同事里选（已经在团队里的不列），加进团队和默认频道。
 * 管理团队页的成员卡片和团队列表的 ⋯ 菜单（直接加人，不用先进管理团队页）都用它
 */
export function AddTeamMembersDialog({ teamId, teamName, open, onClose, onAdded }: {
  teamId: string
  teamName: string
  open: boolean
  onClose: () => void
  onAdded?: (count: number) => void
}) {
  const { t } = useTranslation()
  const members = useMembers(teamId)
  const add = useAddMembers(teamId)
  const [picked, setPicked] = useState<string[]>([])
  const [wasOpen, setWasOpen] = useState(open)
  // 每次打开都从空的开始
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPicked([])
      add.reset()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('teams.members.addTitle', { team: teamName })}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={picked.length === 0}
            busy={add.isPending}
            onClick={() =>
              add.mutate(picked, {
                onSuccess: () => {
                  onAdded?.(picked.length)
                  onClose()
                },
              })
            }
          >
            {t('chat.addPeopleSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('teams.members.addLead')}</p>
      {open && members.data && (
        <TeamPeoplePicker
          teamId={teamId}
          wide
          exclude={members.data.map((m) => m.userId)}
          picked={picked}
          onChange={setPicked}
        />
      )}
      {/* 名单没拉到就不知道谁已经在里面，先不让选：说明原因，能重试 */}
      {open && !members.data && members.isFetching && <p className="empty">{t('common.loading')}</p>}
      {open && !members.data && !members.isFetching && (
        <>
          <ErrorNotice error={members.error} />
          <Button variant="quiet" size="small" onClick={() => void members.refetch()}>
            {t('common.retry')}
          </Button>
        </>
      )}
      <ErrorNotice error={add.error} />
    </Dialog>
  )
}
