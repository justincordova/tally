import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RichText } from '@/components/RichText'

test('shows paragraphs, lists, and bold', () => {
  render(
    <RichText
      text={'## Dining\nYou spent **$120**.\n\n- Tacos\n- Coffee\n\n1. First\n2. Second'}
    />,
  )
  expect(screen.getByText('$120').tagName).toBe('STRONG')
  expect(screen.getAllByRole('list')).toHaveLength(2)
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Tacos',
    'Coffee',
    'First',
    'Second',
  ])
})

test('never turns a reply into links, images, or HTML', () => {
  const { container } = render(
    <RichText text={'![x](https://evil.example/?d=1) [y](https://evil.example) <img src=x>'} />,
  )
  expect(container.querySelector('a, img')).toBeNull()
  expect(container).toHaveTextContent('<img src=x>')
})

test('a numbered list keeps counting after a bullet', () => {
  render(<RichText text={'1. Dining\n- Up $40\n2. Gas'} />)
  expect(screen.getAllByRole('list').at(-1)).toHaveAttribute('start', '2')
})
