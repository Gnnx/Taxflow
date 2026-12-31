import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, ConfigService } from '../config/config.service';

export interface ExtractedLineItem {
  description: string;
  quantity?: number;
  unitPrice?: number;
  netAmount: number;
  vatRate: number;
  vatAmount: number;
  total?: number;
}

export interface ExtractedInvoice {
  documentType: 'INVOICE' | 'RECEIPT' | 'PROPERTY_BILL' | 'PAYMENT_CONFIRMATION' | 'OTHER';
  invoiceNumber: string | null;
  issueDate: string | null;
  dueDate: string | null;
  supplier: { name: string | null; vatNumber: string | null; address: string | null };
  customer: { name: string | null; vatNumber: string | null };
  currency: string;
  lineItems: ExtractedLineItem[];
  subtotal: number | null;
  vatAmount: number | null;
  total: number | null;
  vatRate: number | null;
  paymentMethod: string | null;
  iban: string | null;
  suggestedCategory: string | null;
  suggestedCategoryLabel: string | null;
}

export interface ExtractionResponse {
  fields: ExtractedInvoice;
  confidence: number;
  evidence: { field: string; text: string; page: number; confidence: number }[];
  validations: { code: string; severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }[];
  warnings: string[];
  rawText: string;
  model: string;
  provider: string;
  durationMs: number;
}

export interface AssistantAnswer {
  answer: string;
  citations: { code?: string; legalReference?: string; description?: string }[];
  toolTrace: { tool: string; args?: unknown; resultSummary?: string }[];
  groundingOk: boolean;
  confidence: number;
  model: string;
  provider: string;
  refused?: boolean;
}

/**
 * Typed client for the AI service. Every response is treated as untrusted:
 * schema-checked here, bounded in size, and gated by a circuit breaker so a
 * failing AI service degrades to the manual path instead of blocking work.
 */
@Injectable()
export class AiClient {
  private readonly logger = new Logger('AI');
  private failures = 0;
  private openUntil = 0;

  constructor(@Inject(CONFIG) private readonly config: ConfigService) {}

  private get enabled(): boolean {
    return this.config.values.ai.enabled && Date.now() > this.openUntil;
  }

  private trip(reason: string): void {
    this.failures += 1;
    if (this.failures >= 5) {
      this.openUntil = Date.now() + 30_000;
      this.failures = 0;
      this.logger.warn(`Circuit opened for AI service (${reason}) — falling back to manual entry for 30s`);
    }
  }

  private async post<T>(path: string, body: unknown, timeoutMs?: number): Promise<T | null> {
    if (!this.enabled) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs ?? this.config.values.ai.timeoutMs);
    try {
      const response = await fetch(`${this.config.values.ai.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': String(Date.now()) },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        this.trip(`status ${response.status}`);
        return null;
      }
      this.failures = 0;
      return (await response.json()) as T;
    } catch (err) {
      this.trip((err as Error).message);
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async extractInvoice(input: {
    tenantId: string;
    filename: string;
    mimeType: string;
    contentBase64: string;
  }): Promise<ExtractionResponse | null> {
    const result = await this.post<ExtractionResponse>('/v1/extract/invoice', input, 30_000);
    if (!result?.fields) return null;
    return this.sanitiseExtraction(result);
  }

  /** Defensive normalisation of model output before it touches the domain. */
  private sanitiseExtraction(raw: ExtractionResponse): ExtractionResponse {
    const f = raw.fields;
    const num = (v: unknown): number | null => {
      const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
      return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
    };
    return {
      ...raw,
      confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0)),
      fields: {
        documentType: f.documentType ?? 'INVOICE',
        invoiceNumber: f.invoiceNumber ? String(f.invoiceNumber).slice(0, 64) : null,
        issueDate: f.issueDate && /^\d{4}-\d{2}-\d{2}$/.test(f.issueDate) ? f.issueDate : null,
        dueDate: f.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(f.dueDate) ? f.dueDate : null,
        supplier: {
          name: f.supplier?.name ? String(f.supplier.name).slice(0, 200) : null,
          vatNumber: f.supplier?.vatNumber ? String(f.supplier.vatNumber).slice(0, 32) : null,
          address: f.supplier?.address ? String(f.supplier.address).slice(0, 300) : null,
        },
        customer: {
          name: f.customer?.name ? String(f.customer.name).slice(0, 200) : null,
          vatNumber: f.customer?.vatNumber ? String(f.customer.vatNumber).slice(0, 32) : null,
        },
        currency: (f.currency ?? 'EUR').slice(0, 3).toUpperCase(),
        lineItems: Array.isArray(f.lineItems)
          ? f.lineItems.slice(0, 100).map((li) => ({
              description: String(li.description ?? 'Item').slice(0, 300),
              quantity: num(li.quantity) ?? undefined,
              unitPrice: num(li.unitPrice) ?? undefined,
              netAmount: num(li.netAmount) ?? 0,
              vatRate: num(li.vatRate) ?? 0,
              vatAmount: num(li.vatAmount) ?? 0,
              total: num(li.total) ?? undefined,
            }))
          : [],
        subtotal: num(f.subtotal),
        vatAmount: num(f.vatAmount),
        total: num(f.total),
        vatRate: num(f.vatRate),
        paymentMethod: f.paymentMethod ? String(f.paymentMethod).slice(0, 40) : null,
        iban: f.iban ? String(f.iban).slice(0, 34) : null,
        suggestedCategory: f.suggestedCategory ? String(f.suggestedCategory).slice(0, 40) : null,
        suggestedCategoryLabel: f.suggestedCategoryLabel ? String(f.suggestedCategoryLabel).slice(0, 120) : null,
      },
      validations: Array.isArray(raw.validations) ? raw.validations.slice(0, 50) : [],
      warnings: Array.isArray(raw.warnings) ? raw.warnings.slice(0, 50) : [],
      evidence: Array.isArray(raw.evidence) ? raw.evidence.slice(0, 100) : [],
      rawText: String(raw.rawText ?? '').slice(0, 40_000),
    };
  }

  async assistantAnswer(input: {
    question: string;
    context: unknown;
    rules: unknown[];
    locale: string;
    history: { role: string; content: string }[];
  }): Promise<AssistantAnswer | null> {
    return this.post<AssistantAnswer>('/v1/assistant/answer', input, 20_000);
  }

  async riskScore(input: {
    tenantId: string;
    features: Record<string, number>;
  }): Promise<{ score: number; band: string; drivers: { code: string; contribution: number; note: string }[] } | null> {
    return this.post('/v1/risk/score', input, 8_000);
  }

  async classifyExpense(input: { description: string; supplier: string | null }): Promise<{
    accountCode: string;
    vatCategory: string;
    confidence: number;
    alternatives: { accountCode: string; confidence: number }[];
  } | null> {
    return this.post('/v1/classify/expense', input, 8_000);
  }

  async health(): Promise<{ ok: boolean; provider?: string; mode?: string }> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${this.config.values.ai.baseUrl}/healthz`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { ok: false };
      const body = (await res.json()) as { provider?: string; mode?: string };
      return { ok: true, provider: body.provider, mode: body.mode };
    } catch {
      return { ok: false };
    }
  }
}
