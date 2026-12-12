/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import { useResolvedStoreId } from '@/hooks/useResolvedStoreId'
import { DEFAULT_BARGAIN_EXPERIENCE } from '@/lib/bargain/experience/types'
import { BargainExperienceStudio } from '../experience-studio'

jest.mock('@/lib/shopify-session-fetch', () => ({ shopifySessionFetch: jest.fn() }))
jest.mock('@/hooks/useResolvedStoreId', () => ({ useResolvedStoreId: jest.fn() }))

const mockedFetch = shopifySessionFetch as jest.Mock
const mockedStore = useResolvedStoreId as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  mockedStore.mockReturnValue({ storeId: 'store-1' })
  mockedFetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      experience: { ...DEFAULT_BARGAIN_EXPERIENCE, avatarVariant: 'alex' },
      history: [],
    }),
  } as unknown as Response)
})

afterEach(() => cleanup())

it('previews real chat reactions from four example scenarios for the selected avatar', async () => {
  const { container } = render(<BargainExperienceStudio />)
  await waitFor(() => expect(screen.getByText('Live Preview')).toBeTruthy())

  const cases: Array<[string, string, string]> = [
    ['Lowball', 'lowball', 'alex-reactions-a.png'],
    ['Walkout', 'walk_away', 'alex-reactions-b.png'],
    ['Accept deal', 'deal', 'alex-reactions-b.png'],
    ['Say hello', 'scene_greeting', 'alex-reactions-scene.png'],
  ]

  for (const [label, reaction, sheet] of cases) {
    fireEvent.click(screen.getByRole('button', { name: label }))
    await waitFor(() => {
      expect(container.querySelector('.cg-stage')?.getAttribute('data-avatar-reaction')).toBe(reaction)
      expect(container.querySelector('.cg-v2-art')?.getAttribute('style')).toContain(sheet)
    })
  }
})

it('applies the complete invitation preset when a design is selected', async () => {
  const { container } = render(<BargainExperienceStudio />)
  await waitFor(() => expect(screen.getByPlaceholderText('Got a price in mind?')).toBeTruthy())

  fireEvent.click(screen.getByText('Playful Bargain Club'))

  await waitFor(() => {
    expect((screen.getByPlaceholderText('Got a price in mind?') as HTMLInputElement).value).toBe('Think you can beat this price? 😏')
  })
  expect((screen.getByPlaceholderText("Let's chat and make a better deal! 🚀") as HTMLInputElement).value).toBe('A cheeky little negotiation, no pressure at all.')
  expect(container.querySelector('.cg-premium-invite')?.getAttribute('style')).toContain('#f97316')
})

it('previews invitation edits and blocks publishing until they are saved', async () => {
  const { container } = render(<BargainExperienceStudio />)
  await waitFor(() => expect(screen.getByPlaceholderText('Got a price in mind?')).toBeTruthy())

  fireEvent.change(screen.getByPlaceholderText('Got a price in mind?'), { target: { value: 'Name your price today' } })

  expect(screen.getByText('Name your price today')).toBeTruthy()
  expect(container.querySelector('.cg-premium-invite')).toBeTruthy()
  const publish = screen.getByRole('button', { name: /Publish/ }) as HTMLButtonElement
  expect(publish.hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(/You have unsaved changes/)).toBeTruthy()
})
