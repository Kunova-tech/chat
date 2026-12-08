import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { TeamDialog } from '../admin/TeamDialog'
import { Button } from '../ui/Button'
import { PlusIcon } from '../ui/icons'

/**
 * 管理员的「创建团队」：填名字，建好直接进新团队的「管理团队」加人。
 * 建团队的管理员不会自动进团队，所以不能跳到 /t/<id>（那里会把非成员送回聊天）
 */
export function CreateTeamButton() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  return (
    <>
      <Button type="button" variant="quiet" onClick={() => setCreating(true)}>
        <PlusIcon />
        {t('teams.create')}
      </Button>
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
