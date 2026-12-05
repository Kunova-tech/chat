import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Avatar } from './Avatar'

const photo = '/api/users/u1/avatar/0123456789'

describe('Avatar', () => {
  it('shows the photo when given', () => {
    const { container } = render(<Avatar name="Hong Soon" seed="u1" src={photo} />)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('src', photo)
    expect(img).toHaveAttribute('alt', '')
    expect(container).not.toHaveTextContent('HS')
  })

  it('falls back when the image fails', () => {
    const { container } = render(<Avatar name="Hong Soon" seed="u1" src={photo} />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('HS')
  })

  it('retries when src changes', () => {
    const { container, rerender } = render(<Avatar name="Hong Soon" seed="u1" src={photo} />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    const next = '/api/users/u1/avatar/abcdefabcd'
    rerender(<Avatar name="Hong Soon" seed="u1" src={next} />)
    expect(container.querySelector('img')).toHaveAttribute('src', next)
  })

  it('shows initials without a photo', () => {
    const { container } = render(<Avatar name="Hong Soon" seed="u1" src={null} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('HS')
  })

  it('draws the given text as is instead of working out initials again', () => {
    // 团队头像自己算好缩写（中文取第一个字），传进来就照画，不再按人名规则缩一次
    const { container } = render(<Avatar name="设计部" text="设" seed="t1" />)
    expect(container.querySelector('.avatar')).toHaveTextContent(/^设$/)
  })
})
