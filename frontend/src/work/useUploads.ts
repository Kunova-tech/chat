import { useState, type ClipboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { workApi, type WorkFile } from '../api/work'
import { errorMessage } from '../lib/errors'

const MAX_BYTES = 50 * 1024 * 1024

/** 选了、拖进来、贴上的文件马上传到 AIOS，交的时候只带 id */
export function useUploads(entityId: string, start: WorkFile[]) {
  const { t } = useTranslation()
  const [files, setFiles] = useState(start)
  const [sending, setSending] = useState(0)
  const [problem, setProblem] = useState('')
  const add = (picked: File[]) => {
    setProblem('')
    for (const file of picked) {
      if (file.size > MAX_BYTES) {
        setProblem(t('errors.work_file_too_large'))
        continue
      }
      setSending((n) => n + 1)
      workApi.upload(entityId, file)
        .then((saved) => setFiles((list) => [...list, saved]))
        .catch((e: unknown) => setProblem(errorMessage(e, t)))
        .finally(() => setSending((n) => n - 1))
    }
  }
  return {
    files, sending, problem, add,
    remove: (id: string) => setFiles((list) => list.filter((f) => f.id !== id)),
    clear: () => setFiles([]),
    /** 贴的是文件（截图）就当附件，贴的是字照常贴进框里 */
    onPaste: (e: ClipboardEvent) => {
      const pasted = [...e.clipboardData.files]
      if (pasted.length === 0) return
      e.preventDefault()
      add(pasted)
    },
  }
}
