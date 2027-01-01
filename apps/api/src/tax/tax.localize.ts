/**
 * The tax kernel is pure and locale-free: it emits the derivation in English and
 * keeps it identical for every run, which is what makes a computation comparable
 * year over year. The person reading it may be on the Albanian interface, so the
 * wording is translated on the way out — never the numbers, never the formula.
 *
 * Translations are pattern-based because the labels are formulaic ("Output VAT on
 * standard supplies", "Bracket 10%"). A label that has no pattern is left as it is
 * rather than guessed at.
 */
interface StepLike {
  label: string;
  detail: string;
  expression?: string;
}

interface LineLike {
  label: string;
  code?: string;
}

export interface LocalizableResult {
  steps?: StepLike[];
  lines?: LineLike[];
  warnings?: string[];
  meta?: Record<string, unknown>;
}

const CATEGORY_SQ: Record<string, string> = {
  standard: 'standarde',
  reduced: 'të reduktuar',
  zero: 'me normë zero',
  zero_rated: 'me normë zero',
  exempt: 'të përjashtuar',
  export: 'eksporti',
  residential: 'banesë',
  commercial: 'biznes',
  agricultural: 'tokë bujqësore',
  industrial: 'industri',
};

function category(name: string): string {
  return CATEGORY_SQ[name.trim().toLowerCase().replace(/ /g, '_')] ?? name.trim().toLowerCase();
}

const EXACT: Record<string, string> = {
  // VAT
  'Deductible input VAT': 'TVSH e zbritshme e hyrave',
  'Blocked input VAT': 'TVSH e hyra e pazbritshme',
  'VAT payable': 'TVSH për pagesë',
  'Output VAT less deductible input VAT': 'TVSH e dalë minus TVSH-ja e zbritshme e hyrave',
  'Output VAT less deductible input VAT and blocked VAT': 'TVSH e dalë minus TVSH-ja e zbritshme dhe ajo e pazbritshme',
  'VAT credit carried forward': 'Kredi TVSH e bartur',
  'The period ends in a VAT credit. Credits are carried forward; only a legally compliant refund claim can be paid out.':
    'Periudha mbyllet me kredi TVSH. Kreditë barten në periudhat e ardhshme; vetëm një kërkesë rimbursimi e përputhshme ligjërisht mund të paguhet.',
  'No purchase documents were found for this period. Confirm that all supplier invoices were uploaded.':
    'Nuk u gjet asnjë dokument blerjeje për këtë periudhë. Konfirmo që të gjitha faturat e furnitorëve janë ngarkuar.',
  // CIT
  'Accounting profit': 'Fitimi kontabël',
  'Revenue less deductible expenses for the fiscal year': 'Të ardhurat minus shpenzimet e zbritshme për vitin fiskal',
  'Loss carried forward applied': 'Humbja e bartur e zbatuar',
  'Non-deductible expenses added back': 'Shpenzimet e pazbritshme i shtohen fitimit',
  'Expenses disallowed for tax purposes increase taxable profit': 'Shpenzimet e palejuara për qëllime tatimore rrisin fitimin e tatueshëm',
  'Corporate income tax': 'Tatimi mbi të ardhurat e korporatave',
  'Prepayments credited': 'Paradhëniet e kredituara',
  'Amounts already paid during the year': 'Shumat e paguara gjatë vitit',
  'Prepayments exceed the calculated liability; the excess is creditable against future periods.':
    'Paradhëniet kalojnë detyrimin e llogaritur; teprica kreditohet ndaj periudhave të ardhshme.',
  // PIT
  'Total gross income': 'Të ardhura bruto gjithsej',
  'Deductions and contributions': 'Zbritjet dhe kontributet',
  'Statutory contributions and eligible deductions reduce taxable income':
    'Kontributet e detyrueshme dhe zbritjet e lejuara ulin të ardhurat e tatueshme',
  'Personal income tax': 'Tatimi mbi të ardhurat personale',
  'Tax already withheld': 'Tatimi i mbajtur më parë',
  'Withholding credited': 'Mbajtja në burim e kredituar',
  'Tax withheld at source by employers or payers': 'Tatimi i mbajtur në burim nga punëdhënësit ose pagatorët',
  'The applied bracket table has no zero-rate band; confirm the rule pack version.':
    'Tabela e shkallëve e zbatuar nuk ka brez me normë zero; konfirmo versionin e paketës së rregullave.',
  // Payroll
  'Gross salary': 'Paga bruto',
  'Contractual gross for the month': 'Bruto kontraktuale për muajin',
  'Mandatory employee social contribution': 'Kontribut i detyrueshëm social i punëmarrësit',
  'Net salary': 'Paga neto',
  'Gross less employee contribution and income tax': 'Bruto minus kontributi i punëmarrësit dhe tatimi mbi të ardhurat',
  'Paid by the employer in addition to gross salary': 'Paguahet nga punëdhënësi përveç pagës bruto',
  // Property
  'Taxable value': 'Vlera e tatueshme',
  'Primary residence exemption': 'Përjashtimi i banesës primare',
  'Property tax assessed': 'Tatimi në pronë i vlerësuar',
};

const PATTERNS: [RegExp, string][] = [
  // VAT
  [/^Output VAT — (.+) rate ([\d.]+)%$/, 'TVSH e dalë — norma $1 $2%'],
  [/^Output VAT on (.+) supplies$/, 'TVSH e dalë për furnizime $1'],
  [/^Taxable base €([\d.,]+) at ([\d.]+)%$/, 'Baza e tatueshme €$1 me $2%'],
  [/^Deductible purchases of €([\d.,]+)$/, 'Blerje të zbritshme prej €$1'],
  [/^€([\d.,]+) of purchases are non-deductible and give no credit$/, '€$1 blerje janë të pazbritshme dhe nuk japin kredi'],
  [/^(.+) of €([\d.,]+) is not deductible and was excluded from input VAT\.$/, '$1 prej €$2 nuk është i zbritshëm dhe u përjashtua nga TVSH-ja e hyrave.'],
  // CIT
  [/^Losses may be offset for up to (\d+) years$/, 'Humbjet mund të kompensohen deri në $1 vjet'],
  [/^Corporate income tax at ([\d.]+)%$/, 'Tatimi mbi të ardhurat e korporatave me $1%'],
  [/^Taxable profit €([\d.,]+)$/, 'Fitimi i tatueshëm €$1'],
  [
    /^The small-taxpayer rate was applied because annual turnover of €([\d.,]+) is within the €([\d.,]+) threshold\. Confirm eligibility under the applicable article\.$/,
    'Norma e tatimpaguesit të vogël u zbatua sepse xhiroja vjetore prej €$1 është brenda pragut prej €$2. Konfirmo përshtatshmërinë sipas nenit përkatës.',
  ],
  // PIT
  [/^(.+) income$/, 'Të ardhura nga $1'],
  [/^(\d+) income sources? declared for the year$/, '$1 burime të ardhurash të deklaruara për vitin'],
  [/^Bracket ([\d.]+)%$/, 'Shkalla $1%'],
  [/^Taxable slice €([\d.,]+)$/, 'Pjesa e tatueshme €$1'],
  [/^Withholding exceeds the calculated liability; €([\d.,]+) is a potential refund\.$/, 'Mbajtja në burim kalon detyrimin e llogaritur; €$1 është rimbursim i mundshëm.'],
  [/^Deductions were capped at €([\d.,]+) per the deduction cap rule \(claimed €([\d.,]+)\)\.$/, 'Zbritjet u kufizuan në €$1 sipas rregullit të kufirit (u kërkua €$2).'],
  // Payroll
  [/^Employee pension contribution ([\d.]+)%$/, 'Kontributi i pensionit i punëmarrësit $1%'],
  [/^Employer pension contribution ([\d.]+)%$/, 'Kontributi i pensionit i punëdhënësit $1%'],
  [/^Income tax ([\d.]+)%$/, 'Tatimi mbi të ardhurat $1%'],
  // Property
  [/^Valuation base €([\d.,]+) × ownership share ([\d.,]+)%$/, 'Baza e vlerësimit €$1 × pjesa e pronësisë $2%'],
  [/^First (\d+) m² of the primary residence are exempt$/, '$1 m² e parë të banesës primare janë të përjashtuar'],
  [/^Municipal rate ([\d.]+)%$/, 'Norma komunale $1%'],
  [
    /^The municipal rate of ([\d.]+)% is outside the statutory band ([\d.]+)%–([\d.]+)%\. Review the municipality's decision\.$/,
    'Norma komunale prej $1% është jashtë brezit ligjor $2%–$3%. Shqyrto vendimin e komunës.',
  ],
  [/^(.+), zone (.+) \((.+)\)$/, '$1, zona $2 ($3)'],
];

/** Translates one kernel string, or returns it unchanged when nothing matches. */
export function localizeKernelText(text: string): string {
  const trimmed = text.trim();
  if (EXACT[trimmed]) return EXACT[trimmed];
  for (const [pattern, replacement] of PATTERNS) {
    const match = trimmed.match(pattern);
    if (match) {
      const translated = trimmed.replace(pattern, replacement);
      // Category words that came from the data (standard, reduced, residential…)
      const lowered = match.slice(1).map((part) => category(part));
      if (lowered.length === 1 && /^[a-z_ ]+$/i.test(match[1])) {
        return translated.replace(match[1], lowered[0]);
      }
      return translated;
    }
  }
  return text;
}

/** Returns a copy of the result with steps, lines and warnings in Albanian. */
export function localizeTaxResult<T extends LocalizableResult>(result: T, locale: string): T {
  if (locale !== 'sq') return result;
  return {
    ...result,
    steps: result.steps?.map((step) => ({
      ...step,
      label: localizeKernelText(step.label),
      detail: localizeKernelText(step.detail),
    })),
    lines: result.lines?.map((line) => ({ ...line, label: localizeKernelText(line.label) })),
    warnings: result.warnings?.map((warning) => localizeKernelText(warning)),
  };
}
