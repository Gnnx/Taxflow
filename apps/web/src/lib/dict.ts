export type Locale = 'sq' | 'en';

export interface Dictionary {
  // shell
  appName: string;
  productTagline: string;
  navOverview: string;
  navInvoices: string;
  navTax: string;
  navDeclarations: string;
  navProperty: string;
  navPayroll: string;
  navPayments: string;
  navPlan: string;
  navRisk: string;
  navAssistant: string;
  navReports: string;
  navSettings: string;
  navAudit: string;
  navInstitution: string;
  navPlatform: string;
  navGuide: string;
  institutionalBanner: string;
  signOut: string;
  language: string;
  notifications: string;
  loading: string;

  // auth
  signIn: string;
  signInSubtitle: string;
  email: string;
  password: string;
  signInAction: string;
  demoAccounts: string;
  signInError: string;
  signInNoCookie: string;
  landingHeadline: string;
  landingLead: string;

  // common
  save: string;
  cancel: string;
  close: string;
  approve: string;
  reject: string;
  review: string;
  refresh: string;
  computeNow: string;
  viewDetails: string;
  noData: string;
  errorTitle: string;
  errorHint: string;

  // dashboard
  taxPosition: string;
  vatDue: string;
  citAccrued: string;
  payrollDue: string;
  propertyDue: string;
  outstanding: string;
  overdue: string;
  settled: string;
  revenueYtd: string;
  expensesYtd: string;
  documents: string;
  needsReview: string;
  approved: string;
  possibleInconsistencies: string;
  openSignals: string;
  riskBand: string;
  nextDeadlines: string;
  dueDate: string;
  daysLeft: string;
  daysAgo: string;
  askAssistant: string;
  seeAll: string;

  // documents
  uploadDocument: string;
  dropHint: string;
  allDocuments: string;
  supplier: string;
  invoiceNumber: string;
  issueDate: string;
  total: string;
  vat: string;
  confidence: string;
  status: string;
  extractedFields: string;
  derivation: string;
  aiUnavailable: string;

  // tax / declarations
  taxType: string;
  period: string;
  amount: string;
  rulePack: string;
  legalReference: string;
  step: string;
  calculation: string;
  result: string;
  computations: string;
  prepareDeclaration: string;
  submit: string;
  amend: string;
  statusSubmitted: string;
  reference: string;

  // payments
  obligations: string;
  paymentInstructions: string;
  payments: string;
  createInstruction: string;
  authorise: string;
  paidOn: string;
  method: string;
  balance: string;

  // payroll
  employees: string;
  payrollRuns: string;
  gross: string;
  net: string;
  incomeTax: string;
  pension: string;
  employerCost: string;
  createRun: string;
  calculate: string;
  post: string;

  // property
  properties: string;
  assessed: string;
  variance: string;
  municipality: string;
  area: string;

  // risk
  severity: string;
  acknowledge: string;
  dismiss: string;
  advisoryNotice: string;

  // assistant
  assistantTitle: string;
  assistantHint: string;
  paymentPlan: string;
  paymentPlanHint: string;
  healthIndicator: string;
  healthIndicatorHint: string;
  planOrder: string;
  planWhy: string;
  sendMessage: string;
  evidence: string;
  toolsUsed: string;
  citations: string;
  grounded: string;
  suggestedQuestions: string;

  // settings / audit
  tenant: string;
  members: string;
  settings: string;
  auditLog: string;
  actor: string;
  action: string;
  when: string;
}

export const en: Dictionary = {
  appName: 'TAXFLOW AI',
  productTagline: 'Intelligent tax automation for Kosovo',
  navOverview: 'Overview',
  navInvoices: 'Invoices',
  navTax: 'Tax',
  navDeclarations: 'Declarations',
  navProperty: 'Property',
  navPayroll: 'Payroll',
  navPayments: 'Payments',
  navPlan: 'Payment plan',
  navRisk: 'Risk',
  navAssistant: 'Assistant',
  navReports: 'Reports',
  navSettings: 'Settings',
  navAudit: 'Audit log',
  navInstitution: 'Institution',
  navPlatform: 'Platform',
  navGuide: 'Guide',
  institutionalBanner: 'Institutional view — every access is logged.',
  signOut: 'Sign out',
  language: 'Language',
  notifications: 'Notifications',
  loading: 'Loading…',

  signIn: 'Sign in',
  signInSubtitle: 'Your books, your deadlines and your filings in one place.',
  email: 'Email',
  password: 'Password',
  signInAction: 'Sign in',
  demoAccounts: 'Demo accounts — password Taxflow!2026',
  signInError: 'That email and password combination was not accepted.',
  signInNoCookie:
    'The password was accepted, but this browser did not keep the session cookie. The site must be opened over https:// on a public address (or, on a plain http:// host, set COOKIE_SECURE=false and restart).',
  landingHeadline: 'Tax handled end to end, with the working shown.',
  landingLead:
    'Upload invoices, let the platform read them, review what it proposes, and file with every figure traceable to a rule and a legal reference.',

  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  approve: 'Approve',
  reject: 'Reject',
  review: 'Review',
  refresh: 'Refresh',
  computeNow: 'Compute now',
  viewDetails: 'View details',
  noData: 'Nothing here yet.',
  errorTitle: 'That did not work',
  errorHint: 'Nothing was changed. Check the details and try again.',

  taxPosition: 'Tax position',
  vatDue: 'VAT due',
  citAccrued: 'CIT accrued',
  payrollDue: 'Payroll due',
  propertyDue: 'Property',
  outstanding: 'Outstanding',
  overdue: 'Overdue',
  settled: 'Settled',
  revenueYtd: 'Revenue, year to date',
  expensesYtd: 'Expenses, year to date',
  documents: 'Documents',
  needsReview: 'Needs review',
  approved: 'Approved',
  possibleInconsistencies: 'Possible inconsistencies',
  openSignals: 'open',
  riskBand: 'Risk band',
  nextDeadlines: 'Next deadlines',
  dueDate: 'Due',
  daysLeft: 'days left',
  daysAgo: 'days overdue',
  askAssistant: 'Ask the assistant',
  seeAll: 'See all',

  uploadDocument: 'Upload document',
  dropHint: 'PDF or image. It is read automatically and waits for your review.',
  allDocuments: 'All documents',
  supplier: 'Supplier',
  invoiceNumber: 'Invoice no.',
  issueDate: 'Issue date',
  total: 'Total',
  vat: 'VAT',
  confidence: 'Confidence',
  status: 'Status',
  extractedFields: 'Extracted fields',
  derivation: 'Derivation',
  aiUnavailable: 'Automatic reading is unavailable — you can still enter details manually.',

  taxType: 'Tax type',
  period: 'Period',
  amount: 'Amount',
  rulePack: 'Rule pack',
  legalReference: 'Legal reference',
  step: 'Step',
  calculation: 'Calculation',
  result: 'Result',
  computations: 'Computations',
  prepareDeclaration: 'Prepare declaration',
  submit: 'Submit',
  amend: 'Amend',
  statusSubmitted: 'Submitted',
  reference: 'Reference',

  obligations: 'Obligations',
  paymentInstructions: 'Payment instructions',
  payments: 'Payments',
  createInstruction: 'Create payment instruction',
  authorise: 'Authorise payment',
  paidOn: 'Paid on',
  method: 'Method',
  balance: 'Balance',

  employees: 'Employees',
  payrollRuns: 'Payroll runs',
  gross: 'Gross',
  net: 'Net',
  incomeTax: 'Income tax',
  pension: 'Pension',
  employerCost: 'Employer cost',
  createRun: 'Create run',
  calculate: 'Calculate',
  post: 'Post',

  properties: 'Properties',
  assessed: 'Assessed',
  variance: 'Variance',
  municipality: 'Municipality',
  area: 'Area',

  severity: 'Severity',
  acknowledge: 'Acknowledge',
  dismiss: 'Dismiss',
  advisoryNotice: 'Advisory indicators for human review — never a finding of wrongdoing.',

  assistantTitle: 'Tax assistant',
  assistantHint: 'Answers use only your records and cite the rule behind every figure.',
  paymentPlan: 'Payment plan',
  paymentPlanHint: 'What to pay now, in what order, and what keeps your record clean with the state.',
  healthIndicator: 'Internal health indicator',
  healthIndicatorHint: 'A TAXFLOW AI indicator built from your own records — not a state score and not a credit rating.',
  planOrder: 'Order of operations',
  planWhy: 'What pulls the indicator down',
  sendMessage: 'Send',
  evidence: 'Evidence',
  toolsUsed: 'Tool calls',
  citations: 'Rules cited',
  grounded: 'Grounded in your records',
  suggestedQuestions: 'Try one of these',

  tenant: 'Tenant',
  members: 'Members',
  settings: 'Settings',
  auditLog: 'Audit log',
  actor: 'Actor',
  action: 'Action',
  when: 'When',
};

export const sq: Dictionary = {
  appName: 'TAXFLOW AI',
  productTagline: 'Automatizim inteligjent i tatimeve për Kosovën',
  navOverview: 'Përmbledhje',
  navInvoices: 'Faturat',
  navTax: 'Tatimet',
  navDeclarations: 'Deklaratat',
  navProperty: 'Prona',
  navPayroll: 'Pagat',
  navPayments: 'Pagesat',
  navPlan: 'Plani i pagesave',
  navRisk: 'Rreziku',
  navAssistant: 'Asistenti',
  navReports: 'Raportet',
  navSettings: 'Cilësimet',
  navAudit: 'Regjistri i auditimit',
  navInstitution: 'Institucioni',
  navPlatform: 'Platforma',
  navGuide: 'Udhëzues',
  institutionalBanner: 'Pamje institucionale — çdo qasje regjistrohet.',
  signOut: 'Shkëputu',
  language: 'Gjuha',
  notifications: 'Njoftimet',
  loading: 'Duke u ngarkuar…',

  signIn: 'Hyr',
  signInSubtitle: 'Libri, afatet dhe deklarimet e tua në një vend.',
  email: 'Email',
  password: 'Fjalëkalimi',
  signInAction: 'Hyr',
  demoAccounts: 'Llogari demo — fjalëkalimi Taxflow!2026',
  signInError: 'Ky kombinim email dhe fjalëkalim nuk u pranua.',
  signInNoCookie:
    'Fjalëkalimi u pranua, por shfletuesi nuk e mbajti cookie-n e sesionit. Faqja duhet hapur me https:// në një adresë publike (ose, në një host me http:// të thjeshtë, vëre COOKIE_SECURE=false dhe rindize serverin).',
  landingHeadline: 'Tatimet nga fillimi në fund, me punën të treguar.',
  landingLead:
    'Ngarko faturat, lëri platformës t’i lexojë, rishiko çka propozon dhe deklaro çdo shifër të lidhur me rregullin dhe referencën ligjore.',

  save: 'Ruaj',
  cancel: 'Anulo',
  close: 'Mbyll',
  approve: 'Aprovo',
  reject: 'Refuzo',
  review: 'Rishiko',
  refresh: 'Rifresko',
  computeNow: 'Llogarit tani',
  viewDetails: 'Shiko detajet',
  noData: 'Nuk ka ende të dhëna.',
  errorTitle: 'Nuk funksionoi',
  errorHint: 'Asgjë nuk u ndryshua. Kontrollo të dhënat dhe provo përsëri.',

  taxPosition: 'Pozicioni tatimor',
  vatDue: 'TVSH për pagesë',
  citAccrued: 'Tatimi i korporatave',
  payrollDue: 'Pagat për pagesë',
  propertyDue: 'Prona',
  outstanding: 'Për pagesë',
  overdue: 'Të vonuara',
  settled: 'Të shlyera',
  revenueYtd: 'Të ardhura, nga fillimi i vitit',
  expensesYtd: 'Shpenzime, nga fillimi i vitit',
  documents: 'Dokumentet',
  needsReview: 'Për rishikim',
  approved: 'Të aprovuara',
  possibleInconsistencies: 'Parregullsi të mundshme',
  openSignals: 'të hapura',
  riskBand: 'Niveli i rrezikut',
  nextDeadlines: 'Afatet e radhës',
  dueDate: 'Afati',
  daysLeft: 'ditë të mbetura',
  daysAgo: 'ditë me vonesë',
  askAssistant: 'Pyet asistentin',
  seeAll: 'Shiko të gjitha',

  uploadDocument: 'Ngarko dokument',
  dropHint: 'PDF ose imazh. Lexohet automatikisht dhe pret rishikimin tënd.',
  allDocuments: 'Të gjitha dokumentet',
  supplier: 'Furnitori',
  invoiceNumber: 'Nr. i faturës',
  issueDate: 'Data e lëshimit',
  total: 'Totali',
  vat: 'TVSH',
  confidence: 'Besueshmëria',
  status: 'Statusi',
  extractedFields: 'Fushat e nxjerra',
  derivation: 'Zbërthimi',
  aiUnavailable: 'Leximi automatik nuk është i disponueshëm — mund t’i shkruash të dhënat manualisht.',

  taxType: 'Lloji i tatimit',
  period: 'Periudha',
  amount: 'Shuma',
  rulePack: 'Paketa e rregullave',
  legalReference: 'Referenca ligjore',
  step: 'Hapi',
  calculation: 'Llogaritja',
  result: 'Rezultati',
  computations: 'Llogaritjet',
  prepareDeclaration: 'Përgatit deklaratën',
  submit: 'Dorëzo',
  amend: 'Korrigjo',
  statusSubmitted: 'Dorëzuar',
  reference: 'Referenca',

  obligations: 'Detyrimet',
  paymentInstructions: 'Udhëzimet e pagesës',
  payments: 'Pagesat',
  createInstruction: 'Krijo udhëzim pagese',
  authorise: 'Autorizo pagesën',
  paidOn: 'Paguar më',
  method: 'Mënyra',
  balance: 'Bilanci',

  employees: 'Punonjësit',
  payrollRuns: 'Përpunimet e pagave',
  gross: 'Bruto',
  net: 'Neto',
  incomeTax: 'Tatimi mbi të ardhurat',
  pension: 'Kontributi pensional',
  employerCost: 'Kostoja e punëdhënësit',
  createRun: 'Krijo përpunim',
  calculate: 'Llogarit',
  post: 'Posto',

  properties: 'Pronat',
  assessed: 'Vlerësuar',
  variance: 'Diferenca',
  municipality: 'Komuna',
  area: 'Sipërfaqja',

  severity: 'Rëndësia',
  acknowledge: 'Merr në dijeni',
  dismiss: 'Shpërfill',
  advisoryNotice: 'Tregues këshillues për rishikim njerëzor — nuk është konstatim shkeljeje.',

  assistantTitle: 'Asistenti tatimor',
  assistantHint: 'Përgjigjet përdorin vetëm të dhënat e tua dhe citojnë rregullin pas çdo shifre.',
  paymentPlan: 'Plani i pagesave',
  paymentPlanHint: 'Çka me pagu tani, në çfarë radhe, dhe çka e mban evidencën të pastër ndaj shtetit.',
  healthIndicator: 'Treguesi i brendshëm i shëndetit',
  healthIndicatorHint: 'Tregues i TAXFLOW AI i ndërtuar nga të dhënat e tua — jo notë e shtetit dhe jo vlerësim kredie.',
  planOrder: 'Radha e veprimeve',
  planWhy: 'Çka e ul treguesin',
  sendMessage: 'Dërgo',
  evidence: 'Dëshmia',
  toolsUsed: 'Thirrjet e mjeteve',
  citations: 'Rregullat e cituara',
  grounded: 'Bazuar në të dhënat e tua',
  suggestedQuestions: 'Provo një nga këto',

  tenant: 'Klienti',
  members: 'Anëtarët',
  settings: 'Cilësimet',
  auditLog: 'Regjistri i auditimit',
  actor: 'Aktori',
  action: 'Veprimi',
  when: 'Kur',
};

export const dictionaries: Record<Locale, Dictionary> = { en, sq };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? sq;
}
