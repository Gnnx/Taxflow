'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, Notice, PageHeader } from '@/components/ui';
import { api } from '@/lib/client';
import { formatDate } from '@/lib/format';
import type { AssistantAnswer } from '@/lib/types';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answer?: AssistantAnswer;
}

export default function AssistantPage() {
  const { dict, locale } = useLocale();
  const searchParams = useSearchParams();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const seeded = useRef(false);

  const suggestions =
    locale === 'sq'
      ? ['Sa kam për të paguar gjithsej?', 'Sa TVSH mund të zbres këtë periudhë?', 'Cili është afati i radhës?', 'Përse ndryshoi TVSH-ja?', 'A ka parregullsi në faturat e mia?']
      : ['How much do I owe in total?', 'How much VAT can I deduct this period?', 'What is my next deadline?', 'Why did my VAT change?', 'Are there inconsistencies in my invoices?'];

  const send = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setInput('');
    const userMessage: Message = { id: `u-${Date.now()}`, role: 'user', content: trimmed };
    setMessages((previous) => [...previous, userMessage]);
    try {
      const answer = await api<AssistantAnswer>('/v1/assistant/messages', {
        method: 'POST',
        body: JSON.stringify({ message: trimmed, ...(conversationId ? { conversationId } : {}) }),
      });
      if (answer.conversationId) setConversationId(answer.conversationId);
      setMessages((previous) => [...previous, { id: `a-${Date.now()}`, role: 'assistant', content: answer.answer, answer }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The assistant could not answer');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const question = searchParams.get('q');
    if (question && !seeded.current) {
      seeded.current = true;
      void send(question);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const lastAnswer = [...messages].reverse().find((message) => message.answer)?.answer;

  return (
    <>
      <PageHeader title={dict.assistantTitle} subtitle={dict.assistantHint} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={dict.assistantTitle} action={<Badge tone="brand">{locale === 'sq' ? 'vetëm të dhënat e tua' : 'your records only'}</Badge>} />
          <div className="flex h-[52vh] flex-col gap-3 overflow-y-auto px-4 py-4 scroll-thin">
            {messages.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{dict.suggestedQuestions}</p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      onClick={() => send(suggestion)}
                      className="rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-brand hover:text-brand"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((message) =>
              message.role === 'user' ? (
                <div key={message.id} className="ml-auto max-w-[80%] rounded-card bg-brand px-3 py-2 text-sm text-white">
                  {message.content}
                </div>
              ) : (
                <div key={message.id} className="max-w-[90%] rounded-card border border-line bg-canvas px-3 py-2">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{message.content}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone={message.answer?.groundingOk ? 'ok' : 'warn'}>
                      {message.answer?.groundingOk ? dict.grounded : locale === 'sq' ? 'pa bazë të plotë' : 'not fully grounded'}
                    </Badge>
                    <span className="text-2xs text-slate-400">
                      {message.answer?.provider} · {message.answer?.model}
                    </span>
                  </div>
                </div>
              ),
            )}
            {busy ? <div className="text-xs text-muted">{dict.loading}</div> : null}
            <div ref={bottom} />
          </div>

          {error ? <p className="px-4 pb-2 text-xs text-rose-700">{error}</p> : null}

          <form
            className="flex gap-2 border-t border-line px-4 py-3"
            onSubmit={(event) => {
              event.preventDefault();
              void send(input);
            }}
          >
            <input
              className="input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={locale === 'sq' ? 'Shkruaj pyetjen…' : 'Ask a question…'}
              aria-label={dict.assistantTitle}
            />
            <Button type="submit" disabled={busy || input.trim().length === 0}>
              {dict.sendMessage}
            </Button>
          </form>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title={dict.evidence} subtitle={locale === 'sq' ? 'Çdo shifër vjen nga një thirrje mjeti' : 'Every figure came from a tool call'} />
            <div className="max-h-72 space-y-2 overflow-y-auto px-4 py-3 scroll-thin">
              {lastAnswer?.toolTrace?.length ? (
                lastAnswer.toolTrace.map((trace, index) => (
                  <div key={index} className="rounded border border-line px-2 py-1.5">
                    <p className="font-mono text-2xs text-brand-800">{trace.tool}</p>
                    <p className="text-2xs text-muted">{trace.resultSummary ?? '—'}</p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted">{dict.noData}</p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title={dict.citations} />
            <ul className="max-h-64 space-y-2 overflow-y-auto px-4 py-3 scroll-thin">
              {(lastAnswer?.citations ?? []).map((citation, index) => (
                <li key={`${citation.code}-${index}`} className="text-2xs text-muted">
                  <p className="font-medium text-ink">{citation.code ?? '—'}</p>
                  <p>{citation.legalReference}</p>
                  {citation.verification && citation.verification !== 'LEGALLY_VERIFIED' ? (
                    <Badge tone="warn">{locale === 'sq' ? 'pa verifikim ligjor' : 'pending legal review'}</Badge>
                  ) : null}
                </li>
              ))}
              {!lastAnswer?.citations?.length ? <li className="text-xs text-muted">{dict.noData}</li> : null}
            </ul>
          </Card>

          <Notice tone="neutral">
            {locale === 'sq'
              ? 'Asistenti nuk jep këshillë ligjore dhe nuk shpik shifra: nëse nuk ka të dhënë, të drejton te katalogu i rregullave.'
              : 'The assistant gives no legal advice and invents no figures: where the records are silent it points you to the rule catalogue.'}
          </Notice>
          {conversationId ? <p className="text-2xs text-slate-400">{formatDate(new Date().toISOString(), locale)}</p> : null}
        </div>
      </div>
    </>
  );
}
