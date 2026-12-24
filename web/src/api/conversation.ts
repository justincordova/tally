import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { streamLines } from '@/api/client'
import { describeProposal, type Proposal, type Suggestion } from '@/api/suggestions'

type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; label: string }
  | { type: 'proposal'; proposal: Proposal }
  | { type: 'done' }
  | { type: 'error'; message: string }

export interface Turn {
  id: number
  question: string
  answer: string
  /** What the assistant is looking up right now. */
  activity: string | null
  suggestions: Suggestion[]
  error: string | null
  /** The person cut the answer short. */
  stopped: boolean
}

// The API accepts 40 messages, and each earlier turn is two.
const TURNS_SENT = 19
// It also refuses messages over 20,000 characters.
const LONGEST_MESSAGE = 15_000

/** Tells the assistant which of its suggestions the person really applied. */
function outcomes(turn: Turn | undefined): string {
  if (!turn?.suggestions.length) return ''
  const lines = turn.suggestions.map(
    ({ proposal, applied }) =>
      `[${applied ? 'Applied' : 'Not applied'}: ${describeProposal(proposal)}]`,
  )
  return `${lines.join('\n')}\n\n`
}

/** Keeps the end, which holds the question itself. */
const clip = (text: string) => text.trim().slice(-LONGEST_MESSAGE)

type Message = { role: 'user' | 'assistant'; text: string }

function toMessages(turns: Turn[], question: string): Message[] {
  const kept = turns.slice(-TURNS_SENT)
  return [
    ...kept.flatMap((turn, index): Message[] => [
      { role: 'user', text: clip(outcomes(kept[index - 1]) + turn.question) },
      { role: 'assistant', text: clip(turn.answer) || 'I had no answer to that.' },
    ]),
    { role: 'user', text: clip(outcomes(kept.at(-1)) + question) },
  ]
}

/** One conversation. It lives in memory only, and is gone after a reload. */
export function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([])
  const stopper = useRef<AbortController | null>(null)
  const nextId = useRef(1)

  function edit(id: number, change: (turn: Turn) => Partial<Turn>) {
    setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...change(turn) } : turn)))
  }

  function receive(id: number, event: ChatEvent) {
    switch (event.type) {
      case 'text':
        return edit(id, ({ answer }) => ({ answer: answer + event.text, activity: null }))
      case 'tool':
        // A lookup starts a new paragraph if the answer goes on after it.
        return edit(id, ({ answer }) => ({
          answer: answer && !answer.endsWith('\n\n') ? `${answer}\n\n` : answer,
          activity: event.label,
        }))
      case 'proposal':
        return edit(id, ({ suggestions }) => ({
          suggestions: [...suggestions, { proposal: event.proposal, applied: false }],
        }))
      case 'error':
        return edit(id, () => ({ error: event.message }))
    }
  }

  // A mutation, so an expired session returns to the login page like everywhere else.
  const ask = useMutation({
    meta: { showsOwnError: true },
    mutationFn: async ({ id, messages }: { id: number; messages: Message[] }) => {
      const stop = new AbortController()
      stopper.current = stop
      let finished = false
      try {
        for await (const event of streamLines<ChatEvent>(
          '/assistant/chat',
          { messages },
          stop.signal,
        )) {
          if (event.type === 'done' || event.type === 'error') finished = true
          receive(id, event)
        }
      } catch (error) {
        if (stop.signal.aborted) return edit(id, () => ({ stopped: true }))
        throw error
      }
      if (!finished) throw new Error('The answer was cut off. Ask again to get the rest.')
    },
    onError: (error, { id }) =>
      edit(id, () => ({
        error:
          error instanceof TypeError ? 'The connection dropped. Try asking again.' : error.message,
      })),
    onSettled: (_data, _error, { id }) => edit(id, () => ({ activity: null })),
  })

  return {
    turns,
    busy: ask.isPending,
    send(question: string) {
      const id = nextId.current++
      const turn: Turn = {
        id,
        question,
        answer: '',
        activity: null,
        suggestions: [],
        error: null,
        stopped: false,
      }
      setTurns((all) => [...all, turn])
      ask.mutate({ id, messages: toMessages(turns, question) })
    },
    stop: () => stopper.current?.abort(),
    clear() {
      stopper.current?.abort()
      setTurns([])
    },
    /** Puts a cleared conversation back, before anything asked since. */
    restore: (cleared: Turn[]) => setTurns((all) => [...cleared, ...all]),
    saveSuggestion(id: number, index: number, saved: Suggestion) {
      edit(id, ({ suggestions }) => ({
        suggestions: suggestions.map((old, at) => (at === index ? saved : old)),
      }))
    },
  }
}
