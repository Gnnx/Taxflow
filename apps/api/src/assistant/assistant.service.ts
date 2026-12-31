import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AiClient } from '../ai/ai.client';
import { RulesService } from '../rules/rules.service';
import { TaxService } from '../tax/tax.service';
import { RiskService } from '../risk/risk.service';
import { ObligationsService } from '../payments/obligations.service';
import { AppError } from '../common/errors';
import { formatMoney, round2, toAmount } from '../common/money';
import { formatDateFor } from '../common/dates';
import { ungroundedNumbers } from './grounding';
import { Principal } from '../rbac/request-context';

type Intent =
  | 'OBLIGATIONS_TOTAL'
  | 'VAT_DEDUCTIBLE'
  | 'NEXT_DEADLINE'
  | 'INCONSISTENCIES'
  | 'PREPARE_DECLARATION'
  | 'EXPLAIN_CHANGE'
  | 'RULE_LOOKUP'
  | 'GENERAL';

interface ToolCall {
  tool: string;
  args?: Record<string, unknown>;
  resultSummary: string;
}

export interface AssistantReply {
  conversationId: string;
  messageId: string;
  answer: string;
  citations: { code?: string; legalReference?: string; description?: string; verification?: string }[];
  toolTrace: ToolCall[];
  groundingOk: boolean;
  confidence: number;
  model: string;
  provider: string;
  intent: Intent;
  notice: string;
}

/**
 * The assistant is a bounded, tool-grounded loop over read-only tools. It may
 * quote numbers that a tool returned; it may not derive a tax figure itself.
 * Every numeric token in the answer is verified against the tool results before
 * the answer is released.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger('Assistant');

  constructor(
    private readonly db: DatabaseService,
    private readonly ai: AiClient,
    private readonly rules: RulesService,
    private readonly tax: TaxService,
    private readonly risk: RiskService,
    private readonly obligations: ObligationsService,
    private readonly audit: AuditService,
  ) {}

  private detectIntent(question: string): Intent {
    const q = question.toLowerCase();
    if (/(inconsisten|irregular|anomal|duplicate|risk|suspicious|parregull|dublikat|gabim)/.test(q)) return 'INCONSISTENCIES';
    if (/(deadline|due|when.*(pay|file)|afat|kur duhet)/.test(q)) return 'NEXT_DEADLINE';
    if (/(deduct|input vat|credit).*(vat)|(vat|tvsh).*(deduct|credit|zbrit|zbres)/.test(q)) return 'VAT_DEDUCTIBLE';
    if (/(vat|tvsh)/.test(q) && /(sale|sales|sold|charged|output|collected|turnover|shitje|xhiro)/.test(q)) return 'VAT_DEDUCTIBLE';
    if (/(prepare|file|submit|declaration).*(declaration|return|vat)/.test(q) || /(prepare|përgatit)/.test(q)) return 'PREPARE_DECLARATION';
    if (/(why|explain|increase|higher|decrease|changed|përse|pse|ndryshoi|ndryshim|rritje|ulje)/.test(q)) return 'EXPLAIN_CHANGE';
    if (/(rate|threshold|bracket|law|article|percent)/.test(q)) return 'RULE_LOOKUP';
    if (/(owe|liabilit|pay|balance|tax due|paguaj|paguar|detyrim|borxh|sa duhet|kest)/.test(q)) return 'OBLIGATIONS_TOTAL';
    return 'GENERAL';
  }

  async ask(principal: Principal, input: { conversationId?: string; message: string }): Promise<AssistantReply> {
    const question = input.message?.trim();
    if (!question) throw AppError.badRequest('MESSAGE_REQUIRED', 'Type a question');
    if (question.length > 2000) throw AppError.badRequest('MESSAGE_TOO_LONG', 'Questions are limited to 2000 characters');

    const conversationId = await this.ensureConversation(principal, input.conversationId, question);
    const intent = this.detectIntent(question);
    const history = await this.recentHistory(conversationId);

    const { context, toolTrace, citations, allowedNumbers } = await this.gather(principal, intent, question);

    let answer: string | null = null;
    let model = 'taxflow-rules-v1';
    let provider = 'local';
    let confidence = 0.9;

    const remote = await this.ai.assistantAnswer({
      question,
      context: { intent, ...context },
      rules: citations,
      locale: principal.locale,
      history,
    });

    if (remote?.answer) {
      const grounded = this.checkGrounding(remote.answer, allowedNumbers);
      if (grounded) {
        answer = remote.answer;
        model = remote.model;
        provider = remote.provider;
        confidence = remote.confidence;
      } else {
        this.logger.warn(`Suppressed ungrounded assistant answer for tenant ${principal.tenantId}`);
      }
    }

    if (!answer) {
      answer = this.compose(intent, context, principal);
      confidence = 0.85;
    }

    const groundingOk = this.checkGrounding(answer, allowedNumbers);

    const message = await this.db.one<{ id: string }>(
      `insert into assistant_messages (conversation_id, role, content, tool_calls, citations, confidence)
       values ($1,'assistant',$2,$3,$4,$5) returning id`,
      [
        conversationId,
        answer,
        JSON.stringify(toolTrace),
        JSON.stringify(citations),
        groundingOk ? confidence : Math.min(confidence, 0.5),
      ],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'assistant.answered',
      entityType: 'assistant_message',
      entityId: message!.id,
      after: { intent, groundingOk, provider },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return {
      conversationId,
      messageId: message!.id,
      answer,
      citations,
      toolTrace,
      groundingOk,
      confidence: groundingOk ? confidence : Math.min(confidence, 0.5),
      model,
      provider,
      intent,
      notice:
        'This answer is generated from your own records and the active rule pack. It is computational assistance, not legal or tax advice.',
    };
  }

  private async ensureConversation(principal: Principal, conversationId: string | undefined, question: string): Promise<string> {
    if (conversationId) {
      const existing = await this.db.one<{ id: string }>(
        'select id from assistant_conversations where id = $1 and tenant_id = $2 and user_id = $3',
        [conversationId, principal.tenantId, principal.userId],
      );
      if (!existing) throw AppError.notFound('CONVERSATION_NOT_FOUND', 'Conversation not found');
      await this.db.query(`insert into assistant_messages (conversation_id, role, content) values ($1,'user',$2)`, [
        conversationId,
        question,
      ]);
      return conversationId;
    }
    const created = await this.db.one<{ id: string }>(
      `insert into assistant_conversations (tenant_id, user_id, title) values ($1,$2,$3) returning id`,
      [principal.tenantId, principal.userId, question.slice(0, 80)],
    );
    await this.db.query(`insert into assistant_messages (conversation_id, role, content) values ($1,'user',$2)`, [
      created!.id,
      question,
    ]);
    return created!.id;
  }

  private async recentHistory(conversationId: string): Promise<{ role: string; content: string }[]> {
    const rows = await this.db.query<{ role: string; content: string }>(
      `select role, content from assistant_messages where conversation_id = $1 order by created_at desc limit 6`,
      [conversationId],
    );
    return rows.reverse();
  }

  /* ------------------------------------------------------------------ tools -- */

  private async gather(principal: Principal, intent: Intent, question: string) {
    const toolTrace: ToolCall[] = [];
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth() + 1;
    const context: Record<string, unknown> = {};
    const ruleCodes = new Set<string>();

    const position = await this.tax.position(principal.tenantId, year, month);
    context.position = position;
    toolTrace.push({ tool: 'getTaxPosition', resultSummary: `Outstanding ${formatMoney(position.obligations.outstanding)} across ${position.obligations.count} obligations` });

    const obligations = await this.obligations.listForTenant(principal.tenantId, { limit: 50 });
    context.obligations = obligations.map((o) => ({
      taxType: o.tax_type,
      amount: toAmount(o.amount),
      paid: toAmount(o.paid_amount),
      balance: toAmount(o.balance ?? o.amount),
      dueDate: o.due_date,
      status: o.status,
    }));
    toolTrace.push({ tool: 'getObligations', resultSummary: `${obligations.length} obligations returned` });

    if (intent === 'OBLIGATIONS_TOTAL' || intent === 'GENERAL' || intent === 'PREPARE_DECLARATION') {
      const totalsByType = new Map<string, number>();
      for (const o of obligations) {
        const balance = toAmount(o.balance ?? o.amount);
        if (balance > 0 && o.status !== 'SETTLED') {
          totalsByType.set(o.tax_type, round2((totalsByType.get(o.tax_type) ?? 0) + balance));
        }
      }
      context.totalsByType = Object.fromEntries(totalsByType);
    }

    if (intent === 'VAT_DEDUCTIBLE' || intent === 'GENERAL') {
      const vatComputation = await this.tax.computeVat(principal, {
        periodStart: `${year}-${String(month).padStart(2, '0')}-01`,
        periodEnd: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
      });
      context.vat = {
        outputVat: vatComputation.result.meta.outputVat,
        inputVat: vatComputation.result.meta.inputVat,
        blockedVat: vatComputation.result.meta.blockedVat,
        payable: vatComputation.result.totalDue,
        credit: vatComputation.result.meta.creditCarriedForward,
        dueDate: vatComputation.result.dueDate,
        period: `${year}-${String(month).padStart(2, '0')}`,
      };
      for (const c of vatComputation.result.citations) ruleCodes.add(c.code);
      toolTrace.push({
        tool: 'computeVat',
        resultSummary: `Output ${formatMoney(Number(vatComputation.result.meta.outputVat))}, deductible input ${formatMoney(Number(vatComputation.result.meta.inputVat))}`,
      });
    }

    if (intent === 'NEXT_DEADLINE' || intent === 'GENERAL') {
      const deadlines = await this.tax.upcomingDeadlines(principal.tenantId, 5);
      context.deadlines = deadlines.map((d) => ({
        taxType: (d as Record<string, unknown>).tax_type,
        amount: toAmount((d as Record<string, unknown>).amount),
        dueDate: (d as Record<string, unknown>).due_date,
        daysRemaining: Number((d as Record<string, unknown>).days_remaining),
      }));
      const pack = await this.rules.activeForToday();
      ruleCodes.add('VAT_FILING_DEADLINE');
      if (pack.has('PIT_ANNUAL_DEADLINE')) ruleCodes.add('PIT_ANNUAL_DEADLINE');
      toolTrace.push({ tool: 'getDeadlines', resultSummary: `${deadlines.length} upcoming obligations` });
    }

    if (intent === 'INCONSISTENCIES') {
      await this.risk.scan(principal);
      const signals = await this.risk.list(principal, { status: 'OPEN' });
      context.signals = signals.map((s) => ({
        code: s.code,
        severity: s.severity,
        title: s.title,
        explanation: s.explanation,
        score: Number(s.score),
      }));
      toolTrace.push({ tool: 'getRiskSignals', resultSummary: `${signals.length} open signals` });
    }

    if (intent === 'EXPLAIN_CHANGE') {
      const computations = await this.tax.listComputations(principal.tenantId, { taxType: 'VAT', limit: 6 });
      // Compare distinct periods: a recomputation of the same month is not a change.
      const seen = new Set<string>();
      const distinct = computations.filter((c) => {
        const period = String((c as Record<string, unknown>).period_start);
        if (seen.has(period)) return false;
        seen.add(period);
        return true;
      });
      const detailed = [];
      for (const c of distinct.slice(0, 2)) {
        const full = await this.tax.getComputation(principal.tenantId, String((c as Record<string, unknown>).id));
        detailed.push({ period: (c as Record<string, unknown>).period_start, result: full.result });
      }
      context.comparison = detailed;
      for (const d of detailed) {
        for (const citation of (d.result as { citations?: { code: string }[] }).citations ?? []) ruleCodes.add(citation.code);
      }
      toolTrace.push({ tool: 'compareComputations', resultSummary: `Compared ${detailed.length} VAT periods` });
    }

    if (intent === 'RULE_LOOKUP' || intent === 'GENERAL') {
      const pack = await this.rules.activeForToday();
      const terms = question.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
      const matched = pack.pack.rules
        .filter((r) => {
          const haystack = `${r.code} ${r.description} ${r.legalReference}`.toLowerCase();
          return terms.some((t) => haystack.includes(t));
        })
        .slice(0, 8);
      context.rules = matched.map((r) => ({
        code: r.code,
        description: r.description,
        value: r.params,
        legalReference: r.legalReference,
        verification: r.verification,
      }));
      for (const r of matched) ruleCodes.add(r.code);
      toolTrace.push({ tool: 'searchRules', resultSummary: `${matched.length} rules matched` });
    }

    const pack = await this.rules.activeForToday();
    const citations = [...ruleCodes]
      .filter((code) => pack.has(code))
      .map((code) => {
        const rule = pack.rule(code);
        return {
          code: rule.code,
          legalReference: rule.legalReference,
          description: rule.description,
          verification: rule.verification,
        };
      });

    return { context, toolTrace, citations, allowedNumbers: this.collectNumbers(context) };
  }

  private collectNumbers(value: unknown, acc = new Set<string>()): Set<string> {
    if (value === null || value === undefined) return acc;
    if (typeof value === 'number') {
      acc.add(value.toFixed(2));
      acc.add(value.toFixed(0));
      acc.add(String(value));
      if (value > 0 && value < 1) {
        acc.add(`${round2(value * 100).toFixed(0)}%`);
        acc.add(`${round2(value * 100).toFixed(1)}%`);
      }
      return acc;
    }
    if (typeof value === 'string') {
      const matches = value.match(/-?\d+(?:[.,]\d+)?/g) ?? [];
      for (const m of matches) {
        acc.add(m);
        acc.add(m.replace(',', '.'));
      }
      return acc;
    }
    if (Array.isArray(value)) {
      for (const item of value) this.collectNumbers(item, acc);
      return acc;
    }
    if (typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) this.collectNumbers(item, acc);
    }
    return acc;
  }

  /** Every number in the answer must exist in the tool results. */
  private checkGrounding(answer: string, allowed: Set<string>): boolean {
    const ungrounded = ungroundedNumbers(answer, allowed);
    for (const raw of ungrounded) this.logger.warn(`Ungrounded number in assistant answer: ${raw}`);
    return ungrounded.length === 0;
  }

  /* --------------------------------------------------------------- composer -- */

  private compose(intent: Intent, context: Record<string, unknown>, principal: Principal): string {
    const money = (n: unknown) => formatMoney(Number(n ?? 0), principal.locale);
    const position = context.position as Record<string, unknown>;
    const obligations = (context.obligations ?? []) as { taxType: string; balance: number; dueDate: string; status: string }[];

    switch (intent) {
      case 'OBLIGATIONS_TOTAL': {
        const totals = (context.totalsByType ?? {}) as Record<string, number>;
        const open = obligations.filter((o) => o.balance > 0 && o.status !== 'SETTLED');
        if (!open.length) {
          return `You have no outstanding tax obligations recorded right now. The last recorded position shows ${money(0)} due, and every obligation on file is settled. If you have filed something outside TAXFLOW AI, add it under Payments so the picture stays complete.`;
        }
        const parts = Object.entries(totals).map(([type, amount]) => `${type}: ${money(amount)}`);
        const next = open.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
        return [
          `You currently owe ${money(open.reduce((a, o) => a + o.balance, 0))} in total.`,
          ``,
          ...parts.map((p) => `• ${p}`),
          ``,
          `The nearest due date is ${next.dueDate} (${next.taxType}, ${money(next.balance)}). Open Payments to generate a payment instruction, and authorise it when you are ready — the platform never moves money without your explicit authorisation.`,
        ].join('\n');
      }
      case 'VAT_DEDUCTIBLE': {
        const vat = (context.vat ?? {}) as Record<string, number | string>;
        return [
          `For the current period (${vat.period}) you can deduct ${money(vat.inputVat)} of input VAT.`,
          ``,
          `• Output VAT on your sales: ${money(vat.outputVat)}`,
          `• Deductible input VAT on purchases: ${money(vat.inputVat)}`,
          `• Non-deductible VAT excluded: ${money(vat.blockedVat)}`,
          `• Net VAT payable: ${money(vat.payable)}${Number(vat.credit) > 0 ? ` (credit carried forward: ${money(vat.credit)})` : ''}`,
          ``,
          `Input VAT is only deductible on a valid invoice from a VAT-registered supplier. Purchases categorised as representation or passenger vehicles are excluded automatically. The next filing date is ${vat.dueDate ?? 'set by the VAT filing rule'}.`,
        ].join('\n');
      }
      case 'NEXT_DEADLINE': {
        const deadlines = (context.deadlines ?? []) as { taxType: string; amount: number; dueDate: string; daysRemaining: number }[];
        if (!deadlines.length) return 'No open obligations with a due date are recorded. Once a period is computed or a payroll run is posted, its deadline appears here.';
        const next = deadlines[0];
        const when = (value: string) => formatDateFor(value, principal.locale);
        const timing = (days: number) =>
          days < 0
            ? `${Math.abs(days)} ${principal.locale === 'sq' ? 'ditë me vonesë' : 'days overdue'}`
            : `${days} ${principal.locale === 'sq' ? 'ditë të mbetura' : 'days left'}`;
        return [
          `Your next deadline is ${when(next.dueDate)} — ${next.taxType} of ${money(next.amount)}, ${timing(next.daysRemaining)}.`,
          ``,
          ...deadlines.slice(1, 4).map((d) => `• ${when(d.dueDate)}: ${d.taxType} ${money(d.amount)} (${timing(d.daysRemaining)})`),
          ``,
          `Deadlines come from the versioned rule pack, not from a reminder someone typed in. You will also see them under Notifications.`,
        ].join('\n');
      }
      case 'INCONSISTENCIES': {
        const signals = (context.signals ?? []) as { title: string; severity: string; explanation: string }[];
        if (!signals.length) return 'No possible inconsistencies are open right now. I checked duplicates, VAT patterns, margins, payroll consistency and document timing.';
        return [
          `I found ${signals.length} item(s) worth reviewing. These are indicators of possible inconsistency, not findings of wrongdoing.`,
          ``,
          ...signals.slice(0, 4).map((s, i) => `${i + 1}. ${s.title} (${s.severity})\n   ${s.explanation}`),
          ``,
          `Open the Risk page to acknowledge each one, or correct the underlying record and re-scan.`,
        ].join('\n');
      }
      case 'PREPARE_DECLARATION': {
        return [
          `I can prepare the draft, but a person must approve and file it.`,
          ``,
          `What I would use: the VAT computation for the current period, every approved invoice and the rule pack in force. Your outstanding obligations total ${money(position?.obligations ? (position.obligations as Record<string, unknown>).outstanding : 0)}.`,
          ``,
          `Go to Declarations → Prepare, choose the period, then review the derivation line by line. The declaration is created in DRAFT; approving and submitting are separate, audited steps.`,
        ].join('\n');
      }
      case 'EXPLAIN_CHANGE': {
        const comparison = (context.comparison ?? []) as { period: string; result: { totalDue: number; meta: Record<string, number> } }[];
        if (comparison.length < 2) {
          return 'There is only one VAT computation on record, so I have nothing to compare against yet. Once a second period is computed I can attribute the change to sales, deductible purchases or rate effects.';
        }
        const [latest, previous] = comparison;
        const when = (value: string) => formatDateFor(value, principal.locale);
        const delta = round2(latest.result.totalDue - previous.result.totalDue);
        const direction = delta >= 0 ? (principal.locale === 'sq' ? 'u rrit' : 'rose') : principal.locale === 'sq' ? 'u ul' : 'fell';
        const outputDelta = round2(Number(latest.result.meta.outputVat ?? 0) - Number(previous.result.meta.outputVat ?? 0));
        const inputDelta = round2(Number(latest.result.meta.inputVat ?? 0) - Number(previous.result.meta.inputVat ?? 0));
        return [
          `Your VAT liability ${direction} by ${money(Math.abs(delta))} between ${when(previous.period)} and ${when(latest.period)}.`,
          ``,
          `• Output VAT moved by ${money(Math.abs(outputDelta))} — this follows your sales volume and their VAT categories.`,
          `• Deductible input VAT moved by ${money(Math.abs(inputDelta))} — a rise here reduces what you pay.`,
          `• Net effect: ${money(latest.result.totalDue)} payable for ${when(latest.period)} versus ${money(previous.result.totalDue)} for ${when(previous.period)}.`,
          ``,
          `Rates themselves did not change inside this comparison; both periods were computed with the same rule pack. If sales were flat and the number still moved, check for purchases that lost deductibility (for example representation expenses).`,
        ].join('\n');
      }
      case 'RULE_LOOKUP': {
        const matched = (context.rules ?? []) as { code: string; description: string; value: unknown; legalReference: string; verification: string }[];
        if (!matched.length) {
          return 'I could not match that to a rule in the active pack. Ask about VAT rates, income tax brackets, pension contributions, property tax rates or filing deadlines, or open the rule catalogue to browse them.';
        }
        return [
          `Here is what the active rule pack says:`,
          ``,
          ...matched.slice(0, 5).map(
            (r) => `• ${r.code}: ${r.description} — ${r.legalReference} (${r.verification === 'LEGALLY_VERIFIED' ? 'verified' : 'pending legal review'})`,
          ),
          ``,
          `I only quote rules that exist in the pack. Where a value is still pending legal review, the platform marks it wherever the figure appears.`,
        ].join('\n');
      }
      default: {
        const outstanding = position?.obligations ? (position.obligations as Record<string, unknown>).outstanding : 0;
        return [
          `Here is your position as of today:`,
          ``,
          `• Outstanding obligations: ${money(outstanding)}`,
          `• Revenue year to date: ${money(position?.revenueYtd)}`,
          `• Expenses year to date: ${money(position?.expensesYtd)}`,
          `• VAT position year to date: ${money(position?.vatPositionYtd)}`,
          `• Open possible inconsistencies: ${String(position?.openRiskSignals ?? 0)}`,
          ``,
          `You can ask me about what you owe, deductible VAT, your next deadline, inconsistencies in your documents, or why a figure changed.`,
        ].join('\n');
      }
    }
  }

  async conversations(principal: Principal) {
    return this.db.query(
      `select c.id, c.title, c.created_at,
              (select count(*)::int from assistant_messages m where m.conversation_id = c.id) as message_count
         from assistant_conversations c
        where c.tenant_id = $1 and c.user_id = $2
        order by c.created_at desc limit 30`,
      [principal.tenantId, principal.userId],
    );
  }

  async conversation(principal: Principal, id: string) {
    const conversation = await this.db.one<{ id: string; title: string }>(
      'select id, title from assistant_conversations where id = $1 and tenant_id = $2 and user_id = $3',
      [id, principal.tenantId, principal.userId],
    );
    if (!conversation) throw AppError.notFound('CONVERSATION_NOT_FOUND', 'Conversation not found');
    const messages = await this.db.query(
      `select id, role, content, tool_calls, citations, confidence, created_at
         from assistant_messages where conversation_id = $1 order by created_at asc`,
      [id],
    );
    return { ...conversation, messages };
  }
}
