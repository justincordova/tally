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
import { ArrowUp, Stop } from '@phosphor-icons/react'
import { assistantSettingsQuery } from '@/api/assistant'
import { useConversation, type Turn } from '@/api/conversation'
import { type Suggestion } from '@/api/suggestions'
import { SuggestionCard } from '@/components/assistant/SuggestionCard'
import { QueryState } from '@/components/QueryState'
import { RichText } from '@/components/RichText'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/input'
import { showNotice } from '@/lib/notice'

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

/** The conversation and the unsent question live here, so they survive closing the panel. */
export default function Assistant({ open, question, onClose }: AssistantProps) {
  const conversation = useConversation()
  const settings = useQuery({ ...assistantSettingsQuery, enabled: open })
  const box = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState(question)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && question) setDraft(question)
  }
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
      footer={ready && <Composer box={box} text={draft} onEdit={setDraft} {...conversation} />}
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
                    showNotice({
                      message: 'Started a new conversation.',
                      tone: 'info',
                      action: { label: 'Undo', run: () => conversation.restore(turns) },
                    })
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
        className="inline-block text-link"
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
            className="w-full px-3 py-3 text-left text-sm font-medium -outline-offset-2 transition-colors duration-100 hover:bg-raised/60 active:bg-raised"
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
  const { question, answer, activity, suggestions, error, stopped } = turn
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
      {stopped && <p className="text-muted">Stopped.</p>}
      {error && (
        <p role="alert" className="text-over">
          {error}
        </p>
      )}
    </div>
  )
}

function Thinking() {
  return (
    <span className="flex gap-1" aria-hidden>
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="size-1.5 animate-tick rounded-full bg-accent"
          style={{ animationDelay: `${index * 160}ms` }}
        />
      ))}
    </span>
  )
}

interface ComposerProps {
  box: RefObject<HTMLTextAreaElement | null>
  text: string
  onEdit: (text: string) => void
  busy: boolean
  send: (question: string) => void
  stop: () => void
}

function Composer({ box, text, onEdit, busy, send, stop }: ComposerProps) {
  const question = text.trim()

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !question) return
    send(question)
    onEdit('')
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
      <Textarea
        ref={box}
        aria-label="Your question"
        placeholder="Ask about your money"
        autoFocus
        rows={1}
        maxLength={4000}
        value={text}
        onChange={(event) => onEdit(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-40 min-h-10 min-w-0 flex-1 resize-none"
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
