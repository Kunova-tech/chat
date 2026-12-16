import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { TeamDialog } from '../admin/TeamDialog'
import { Button } from '../ui/Button'
import { PlusIcon } from '../ui/icons'

/**
 * 管理员的「创建团队」：填名字，建好直接进新团队的「管理团队」加人。
 * 建团队的管理员自动是负责人，左栏的团队列表在建好后会重新拉（useCreateTeam 里）。
 * compact：团队头像栏最后的一个圆形「＋」（只有图标，名字在 aria-label 和鼠标提示里）
 */
export function CreateTeamButton({ compact }: { compact?: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  return (
    <>
      {compact ? (
        <button type="button" className="team-pick-add" aria-label={t('teams.create')} title={t('teams.create')} onClick={() => setCreating(true)}>
          <PlusIcon aria-hidden="true" />
        </button>
      ) : (
        <Button type="button" variant="quiet" onClick={() => setCreating(true)}>
          <PlusIcon />
          {t('teams.create')}
        </Button>
      )}
      {creating && (
        <TeamDialog
          team={null}
          onClose={() => setCreating(false)}
          onCreated={(created) => navigate(`/t/${created.id}/manage`)}
        />
      )}
    </>
  )
}
