import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUp, Check, Stop } from '@phosphor-icons/react'
import {
  assistantSettingsQuery,
  useConversation,
  useSuggestion,
  type Proposal,
  type Suggestion,
  type Turn,
} from '@/api/assistant'
import { RichText } from '@/components/RichText'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FormError } from '@/components/ui/field'
import { formatDay, formatMonth } from '@/lib/dates'
import { formatMoney } from '@/lib/money'

interface AssistantProps {
  open: boolean
  /** Text to start the question box with. */
  question: string
  onClose: () => void
}

const IDEAS = [
  'How is this month going?',
  'What did I spend the most on last month?',
  'Which budgets should I change?',
  'What bills are still coming up?',
]

/** The panel can close while an answer is on its way, because the conversation lives here. */
export default function Assistant({ open, question, onClose }: AssistantProps) {
  const conversation = useConversation()
  const settings = useQuery({ ...assistantSettingsQuery, enabled: open })
  const box = useRef<HTMLTextAreaElement>(null)
  if (!open) return null
  const ready = settings.data?.ready ?? false
  const { turns, busy } = conversation
  // Both buttons disappear when pressed, so the keyboard continues in the question box.
  const focusBox = () => box.current?.focus()
  return (
    <Dialog
      open
      side
      onClose={onClose}
      title="Ask Tally"
      description="Answers come from your own numbers. Nothing changes until you apply it."
      footer={ready && <Composer key={question} box={box} start={question} {...conversation} />}
    >
      <QueryState query={settings}>
        {(saved) =>
          !saved.ready ? (
            <NeedsKey onLeave={onClose} />
          ) : turns.length === 0 ? (
            <Ideas
              onPick={(idea) => {
                conversation.send(idea)
                focusBox()
              }}
            />
          ) : (
            <>
              <Conversation {...conversation} />
              {!busy && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-6 -ml-3 text-muted"
                  onClick={() => {
                    conversation.clear()
                    focusBox()
                  }}
                >
                  Start over
                </Button>
              )}
            </>
          )
        }
      </QueryState>
    </Dialog>
  )
}

function NeedsKey({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="space-y-4 text-sm">
      <p>
        The assistant uses your own account with Anthropic, OpenAI, Google, or OpenRouter, or a
        model on your own computer. You choose what it can see.
      </p>
      <Link
        to="/settings"
        search={{ section: 'assistant' }}
        onClick={onLeave}
        className="inline-block font-medium text-accent underline underline-offset-2"
      >
        Set up the assistant
      </Link>
    </div>
  )
}

function Ideas({ onPick }: { onPick: (question: string) => void }) {
  return (
    <ul className="rows">
      {IDEAS.map((idea) => (
        <li key={idea}>
          <button
            type="button"
            onClick={() => onPick(idea)}
            className="w-full px-3 py-3 text-left text-sm font-medium -outline-offset-2 transition-colors duration-100 hover:bg-raised/60"
          >
            {idea}
          </button>
        </li>
      ))}
    </ul>
  )
}

type ConversationProps = Pick<
  ReturnType<typeof useConversation>,
  'turns' | 'busy' | 'saveSuggestion'
>

function Conversation({ turns, busy, saveSuggestion }: ConversationProps) {
  const log = useRef<HTMLDivElement>(null)
  const count = useRef(0)

  // Follows the answer as it grows, unless the reader has scrolled back up.
  useLayoutEffect(() => {
    const box = log.current?.closest('[data-scroll]')
    if (!box) return
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight
    if (count.current !== turns.length || distance < 160) box.scrollTop = box.scrollHeight
    count.current = turns.length
  }, [turns])

  return (
    <div ref={log} role="log" aria-label="Conversation" aria-busy={busy} className="space-y-8">
      {turns.map((turn, index) => (
        <Exchange
          key={turn.id}
          turn={turn}
          waiting={busy && index === turns.length - 1}
          onSaved={(at, saved) => saveSuggestion(turn.id, at, saved)}
        />
      ))}
    </div>
  )
}

interface ExchangeProps {
  turn: Turn
  waiting: boolean
  onSaved: (index: number, saved: Suggestion) => void
}

function Exchange({ turn, waiting, onSaved }: ExchangeProps) {
  const { question, answer, activity, suggestions, error } = turn
  return (
    <div className="space-y-4 text-sm">
      <p className="ml-auto w-fit max-w-[85%] rounded-xl rounded-br-sm bg-raised px-3.5 py-2 break-words whitespace-pre-line">
        <span className="sr-only">You asked: </span>
        {question}
      </p>
      {answer && <RichText text={answer} />}
      {suggestions.map((suggestion, index) => (
        <SuggestionCard
          key={index}
          suggestion={suggestion}
          onSaved={(saved) => onSaved(index, saved)}
        />
      ))}
      {waiting && (activity || !answer) && (
        <p className="flex items-center gap-2.5 text-muted">
          <Thinking />
          {activity ?? 'Thinking'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-over">
          {error}
        </p>
      )}
    </div>
  )
}

/** Four strokes and a slash, counted over and over. */
function Thinking() {
  return (
    <svg
      viewBox="0 0 22 16"
      className="h-4 w-5.5 text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden
    >
      {['M4 2.5V13.5', 'M8.5 2.5V13.5', 'M13 2.5V13.5', 'M17.5 2.5V13.5', 'M1.5 11L20 5'].map(
        (path, index) => (
          <path
            key={path}
            d={path}
            className="animate-tick"
            style={{ animationDelay: `${index * 140}ms` }}
          />
        ),
      )}
    </svg>
  )
}

const FIELDS = { merchant: 'the merchant', description: 'the description' }
const MATCHES = { contains: 'contains', equals: 'is', starts_with: 'starts with' }

function wording(proposal: Proposal): { title: string; detail: string } {
  switch (proposal.kind) {
    case 'budget': {
      const { category, previous_amount: before, amount, month } = proposal
      const from = before === null ? 'New budget' : `Now ${formatMoney(before)}`
      return {
        title: `${category} budget: ${formatMoney(amount)} a month`,
        detail: `${from}. Applies from ${formatMonth(month)} until the next month with its own amount.`,
      }
    }
    case 'category': {
      const { merchant, category, previous_category, date, amount, currency } = proposal
      return {
        title: `${merchant}: ${category}`,
        detail: `${formatMoney(amount, {}, currency)} on ${formatDay(date)}. Now ${previous_category ?? 'uncategorized'}.`,
      }
    }
    case 'rule': {
      const { field, match, value, category, matches } = proposal
      return {
        title: `Always use ${category} when ${FIELDS[field]} ${MATCHES[match]} "${value}"`,
        detail: `Matches ${matches} past ${matches === 1 ? 'transaction' : 'transactions'}.`,
      }
    }
  }
}

interface SuggestionCardProps {
  suggestion: Suggestion
  onSaved: (saved: Suggestion) => void
}

function SuggestionCard({ suggestion, onSaved }: SuggestionCardProps) {
  const save = useSuggestion(onSaved)
  const { title, detail } = wording(suggestion.proposal)
  const { applied } = suggestion
  return (
    <section aria-label={`Suggestion: ${title}`} className="card space-y-3 p-4">
      <div>
        <p className="font-semibold break-words">{title}</p>
        <p className="mt-0.5 text-muted">{detail}</p>
      </div>
      <FormError error={save.error} />
      <div className="flex min-h-8 items-center gap-3">
        {applied && (
          <span role="status" className="flex items-center gap-1.5 font-medium text-positive">
            <Check className="size-4" aria-hidden />
            Applied
          </span>
        )}
        <Button
          size="sm"
          variant={applied ? 'ghost' : 'primary'}
          aria-disabled={save.isPending}
          onClick={() => !save.isPending && save.mutate(suggestion)}
        >
          {applied ? 'Undo' : 'Apply'}
        </Button>
      </div>
    </section>
  )
}

interface ComposerProps {
  box: RefObject<HTMLTextAreaElement | null>
  start: string
  busy: boolean
  send: (question: string) => void
  stop: () => void
}

function Composer({ box, start, busy, send, stop }: ComposerProps) {
  const [text, setText] = useState(start)
  const question = text.trim()

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !question) return
    send(question)
    setText('')
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter also picks a word in Japanese and Chinese keyboards, so leave that one alone.
    if (event.key !== 'Enter' || event.shiftKey) return
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.preventDefault()
    submit()
  }

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <textarea
        ref={box}
        aria-label="Your question"
        placeholder="Ask about your money"
        autoFocus
        rows={1}
        maxLength={4000}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none rounded-md border border-field bg-surface px-3 py-2 text-base sm:text-sm"
      />
      {busy ? (
        <Button size="icon" variant="outline" aria-label="Stop" onClick={stop}>
          <Stop weight="fill" />
        </Button>
      ) : (
        <Button type="submit" size="icon" aria-label="Send" disabled={!question}>
          <ArrowUp />
        </Button>
      )}
    </form>
  )
}
