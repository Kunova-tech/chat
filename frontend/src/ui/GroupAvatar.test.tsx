import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GroupAvatar } from './GroupAvatar'

const person = (id: string, name: string, src: string | null = null) => ({ id, name, src })

describe('GroupAvatar', () => {
  it('shows the group icon when there is one, not the members', () => {
    const icon = '/api/chats/g1/icon/0123456789'
    const { container } = render(
      <GroupAvatar iconUrl={icon} people={[person('a', 'Ann'), person('b', 'Ben')]} name="项目组" seed="g1" />,
    )
    expect(container.querySelector('.group-avatar')).toHaveClass('is-single')
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(container.querySelector('img')).toHaveAttribute('src', icon)
  })

  it('two people are drawn as an overlapping pair, using photos or their own initials', () => {
    const photo = '/api/users/a/avatar/0123456789'
    const { container } = render(
      <GroupAvatar people={[person('a', 'Ann Lee', photo), person('b', '王芳')]} name="Ann Lee、王芳" seed="g1" size={28} />,
    )
    expect(container.querySelector('.group-avatar')).toHaveClass('is-pair')
    expect(container.querySelectorAll('.avatar')).toHaveLength(2)
    expect(container.querySelector('img')).toHaveAttribute('src', photo)
    expect(container).toHaveTextContent('芳')
  })

  it('three people are laid out in a grid of three', () => {
    const { container } = render(
      <GroupAvatar people={[person('a', 'Ann'), person('b', 'Ben'), person('c', 'Cat')]} name="x" seed="g1" size={56} />,
    )
    const box = container.querySelector('.group-avatar')!
    expect(box).toHaveClass('is-grid')
    expect(box).toHaveAttribute('data-count', '3')
    expect(container.querySelectorAll('.avatar')).toHaveLength(3)
  })

  it('more than four people: three avatars and how many are left', () => {
    const people = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => person(id, id.toUpperCase() + 'x'))
    const { container } = render(<GroupAvatar people={people} name="x" seed="g1" size={56} />)
    expect(container.querySelectorAll('.avatar')).toHaveLength(4)
    expect(container).toHaveTextContent('+3')
  })

  it('small avatars (list, header) only overlap the first two people', () => {
    const people = ['a', 'b', 'c', 'd'].map((id) => person(id, id.toUpperCase() + 'x'))
    const { container } = render(<GroupAvatar people={people} name="x" seed="g1" size={28} />)
    expect(container.querySelector('.group-avatar')).toHaveClass('is-pair')
    expect(container.querySelectorAll('.avatar')).toHaveLength(2)
  })

  it('nobody else in the group: falls back to the group name', () => {
    const { container } = render(<GroupAvatar people={[]} name="项目组" seed="g1" />)
    expect(container.querySelector('.group-avatar')).toHaveClass('is-single')
    expect(container).toHaveTextContent('组')
  })

  it('sizes the box to the requested size', () => {
    const { container } = render(<GroupAvatar people={[person('a', 'A'), person('b', 'B')]} name="x" seed="g1" size={36} />)
    expect(container.querySelector('.group-avatar')).toHaveStyle({ width: '36px', height: '36px' })
  })
})
