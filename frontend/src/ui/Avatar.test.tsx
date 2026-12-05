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
})
