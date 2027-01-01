import { toAmount } from '../common/money';

/**
 * Risk signals are written once, in English, and kept as the audit record. The
 * person reading them may be on the Albanian interface, so the wording is rebuilt
 * here from the stored `code` and `evidence` — the same facts, in their language.
 * Numbers are not recomputed, only re-worded, and unknown codes keep the stored
 * text rather than inventing a translation.
 */
export interface StoredSignal {
  code: string;
  title: string;
  explanation: string;
  evidence?: unknown;
}

function euros(value: unknown): string {
  const amount = toAmount(value);
  return `€${amount.toFixed(2)}`;
}

function evidenceOf(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw as Record<string, unknown>;
}

export function localizeSignalText<T extends StoredSignal>(signal: T, locale: string): T {
  if (locale !== 'sq') return signal;
  const evidence = evidenceOf(signal.evidence);
  let title = signal.title;
  let explanation = signal.explanation;

  switch (signal.code) {
    case 'DUPLICATE_INVOICE': {
      const invoice = String(evidence.invoiceNumber ?? '');
      title = `Fatura ${invoice} është regjistruar më shumë se një herë`;
      explanation = `Fatura ${invoice} nga i njëjti furnitor shfaqet ${Number(evidence.occurrences ?? 0)} herë në libra, gjithsej ${euros(evidence.total)}. Nëse të dyja regjistrimet janë të vërteta, duhet të dallohen; përndryshe njëri është me gjasë shpenzim i dubluar.`;
      break;
    }
    case 'REPEATED_IDENTICAL_AMOUNT': {
      title = 'Shumë identike nga i njëjti furnitor brenda një jave';
      explanation = `Dy shpenzime prej ${euros(evidence.amount)} nga i njëjti furnitor janë ${Number(evidence.daysApart ?? 0)} ditë larg njëri-tjetrit, me numra faturash të ndryshëm. Faturat e përsëritura mujore janë normale; shumat identike kaq afër ia vlen të konfirmohen.`;
      break;
    }
    case 'PERSISTENT_VAT_CREDIT': {
      const periods = Array.isArray(evidence.periods) ? evidence.periods.length : 0;
      title = 'Kredi TVSH e bartur në periudha radhazi';
      explanation = `Kreditë e TVSH-së u bartën në ${periods} nga 3 periudhat e fundit (${euros(evidence.totalCredit)} gjithsej). Kreditet e vazhdueshme mund të jenë legjitime (eksporte, furnizime me normë zero, blerje sezonale), por kërkesat për rimbursim tërheqin vëmendje — mbaji dokumentet përcjellëse gati.`;
      break;
    }
    case 'MARGIN_ZERO_WITHOUT_PAYROLL': {
      const revenue = toAmount(evidence.revenue);
      const expenses = toAmount(evidence.expenses);
      const ratio = revenue > 0 ? ((expenses / revenue) * 100).toFixed(1) : '0.0';
      title = 'Shpenzimet pothuajse të barabarta me të ardhurat, pa të punësuar';
      explanation = `Në 12 muajt e fundit të ardhurat janë ${euros(revenue)} dhe shpenzimet ${euros(expenses)} (${ratio}%), pa asnjë të punësuar të regjistruar. Kjo mund të jetë thjesht një biznes kalimtar, por është një model që administratat tatimore e shqyrtojnë.`;
      break;
    }
    case 'BACKDATED_DOCUMENT': {
      title = 'Dokument i regjistruar shumë kohë pas datës së lëshimit';
      explanation = `Dokumenti mban datën ${String(evidence.occurredOn ?? '')} por u regjistrua ${Number(evidence.daysLate ?? 0)} ditë më vonë. Regjistrimi me vonesë është i zakonshëm; përsëritja pranë mbylljes së periudhës mund të ndikojë në periudhën ku zbritet TVSH-ja.`;
      break;
    }
    case 'REPEATED_EXTRACTION_CORRECTIONS': {
      title = 'Korrigjime manuale të shpeshta të dokumenteve';
      explanation = `${Number(evidence.corrections ?? 0)} dokumente kërkuan korrigjim manual në 90 ditët e fundit. Zakonisht kjo do të thotë që një format i përsëritur furnitori lexohet keq — çështje cilësie, jo përputhshmërie, por rrit gjasat që një shifër të jetë shtypur gabimisht.`;
      break;
    }
    case 'INPUT_VAT_WITHOUT_SUPPLIER_VAT_NUMBER': {
      title = 'TVSH e hyra e zbritur pa numrin e TVSH-së së furnitorit';
      explanation = `Një blerje prej ${euros(evidence.amount)} nga ${String(evidence.supplier ?? 'një furnitor i paidentifikuar')} mban TVSH por pa numër TVSH-je të furnitorit. TVSH-ja e hyra zbritet vetëm me faturë të përputhshme, ndaj kjo kredi mund të vihet në pyetje.`;
      break;
    }
    case 'PAYROLL_INCONSISTENCY': {
      title = 'Mospërputhje në paga';
      break;
    }
    case 'PROPERTY_INCONSISTENCY': {
      title = 'Mospërputhje në tatimin në pronë';
      break;
    }
    default:
      return signal;
  }

  return { ...signal, title, explanation };
}

export const RISK_NOTICE = {
  sq: 'Këta tregues mund të nënkuptojnë mospërputhje që ia vlen t’i shqyrtojë. Nuk janë konstatim shkeljeje dhe asnjë gjobë nuk vendoset automatikisht.',
  en: 'These indicators point to possible inconsistencies that deserve review. They are not findings of wrongdoing and no penalty is applied automatically.',
};

/** "3 new possible inconsistencies detected. Highest: …" in the reader's language. */
export function riskAlertSummary(created: number, highest: string | undefined, locale: string): string {
  if (locale === 'sq') {
    return `${created} mospërputhje të reja të mundshme u zbuluan. Më e rënda: ${highest ?? 'n/a'}.`;
  }
  return `${created} new possible inconsistenc${created === 1 ? 'y' : 'ies'} detected. Highest: ${highest ?? 'n/a'}.`;
}
