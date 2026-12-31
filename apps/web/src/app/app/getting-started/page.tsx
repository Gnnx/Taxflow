'use client';

import Link from 'next/link';
import { useLocale } from '@/components/locale';
import { STEP_COPY, type OnboardingState } from '@/components/getting-started';
import { Badge, Card, CardHeader, Grid, PageHeader, Skeleton, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatNumber } from '@/lib/format';

const AREAS = [
  {
    href: '/app/invoices',
    sq: { title: 'Dokumentet', does: 'Lexon faturat, faturat e shpenzimeve dhe dokumentet e tjera, i kthen në të dhëna dhe i kalon në radhën e shqyrtimit.', when: 'Çdo ditë — sapo të mbërrijë një dokument.' },
    en: { title: 'Documents', does: 'Reads invoices, expense receipts and other tax documents, turns them into fields and puts them in a review queue.', when: 'Every day — as soon as a document arrives.' },
  },
  {
    href: '/app/tax',
    sq: { title: 'Tatimet', does: 'Njehson TVSH-në, tatimin mbi të ardhurat dhe kontributet, dhe tregon zbërthimin deri te rregulli që u zbatua.', when: 'Para çdo afati mujor, dhe sa herë don të kontrollosh një numër.' },
    en: { title: 'Tax', does: 'Computes VAT, corporate income tax and contributions, and shows the derivation down to the rule that was applied.', when: 'Before every monthly deadline, and whenever you want to check a number.' },
  },
  {
    href: '/app/declarations',
    sq: { title: 'Deklaratat', does: 'Kthen një njehsim në deklaratë, e mban në pritje për shqyrtim dhe e dorëzon vetëm pas aprovimit njerëzor.', when: 'Kur njehsimi është kontrolluar dhe duhet dorëzuar.' },
    en: { title: 'Declarations', does: 'Turns a computation into a declaration, keeps it for review and submits it only after a human approval.', when: 'Once a computation has been checked and has to be filed.' },
  },
  {
    href: '/app/property-tax',
    sq: { title: 'Tatimi në pronë', does: 'Mban pronat, faturat komunale dhe variancat mes faturës dhe njehsimit.', when: 'Nëse zotëron pronë ose e jep me qira.' },
    en: { title: 'Property tax', does: 'Keeps properties, municipal bills and the variances between a bill and the recomputation.', when: 'If the organisation owns property or rents it out.' },
  },
  {
    href: '/app/payroll',
    sq: { title: 'Paga', does: 'Punonjësit, kontratat, librat e pagave dhe kontributet, me aprovim dhe postim.', when: 'Çdo muaj, para pagimit të pagave.' },
    en: { title: 'Payroll', does: 'Employees, contracts, payroll runs and contributions, with approval and posting.', when: 'Every month, before salaries are paid.' },
  },
  {
    href: '/app/payments',
    sq: { title: 'Pagesat', does: 'Detyrimet, udhëzimet e pagesës dhe autorizimi — pagesa nuk ekzekutohet pa njeriun që e autorizon.', when: 'Kur një detyrim duhet paguar.' },
    en: { title: 'Payments', does: 'Obligations, payment instructions and authorisation — nothing is paid without the person who authorises it.', when: 'When an obligation has to be paid.' },
  },
  {
    href: '/app/risk',
    sq: { title: 'Rreziku', does: 'Sinjalizon fatura të dyfishta, mospërputhje dhe pagesa që mungojnë, me shpjegim.', when: 'Një herë në javë, ose kur diçka duket e çuditshme.' },
    en: { title: 'Risk', does: 'Flags duplicate invoices, mismatches and missing payments, each with an explanation.', when: 'Once a week, or when something looks off.' },
  },
  {
    href: '/app/reports',
    sq: { title: 'Raportet', does: 'Katalogu i raporteve dhe eksporti CSV për kontabilistin ose bankën.', when: 'Në fund të muajit ose kur dikush kërkon një ekstrakt.' },
    en: { title: 'Reports', does: 'The report catalogue and CSV export for the accountant or the bank.', when: 'At month end, or when someone asks for an extract.' },
  },
  {
    href: '/app/assistant',
    sq: { title: 'Asistenti', does: 'Përgjigjet në shqip ose anglisht duke u mbështetur vetëm te të dhënat e tua, me panel provash.', when: 'Kur do një përgjigje të shpejtë për një numër ose një afat.' },
    en: { title: 'Assistant', does: 'Answers in Albanian or English, grounded only in your own data, with an evidence panel.', when: 'When you want a quick answer about a number or a deadline.' },
  },
];

const FIRST_HOUR = [
  {
    sq: ['Ngarko tre dokumente', 'Hap Dokumentet → Ngarko. Pranon PDF, JPG, PNG dhe TIFF deri në 20 MB. Mund të ngarkosh edhe një faturë shpenzimi me një fotografi.'],
    en: ['Upload three documents', 'Open Documents → Upload. PDF, JPG, PNG and TIFF up to 20 MB are accepted, including a photo of an expense receipt.'],
  },
  {
    sq: ['Shqyrto fushat', 'TAXFLOW AI lexon dokumentin dhe shënon çdo fushë me provën e saj. Kontrollo totalin, TVSH-në dhe datën pranë faqes origjinale.'],
    en: ['Check the fields', 'TAXFLOW AI reads the document and marks every field with its evidence. Check the total, the VAT and the date against the original page.'],
  },
  {
    sq: ['Approvo', 'Aprovimi e kalon dokumentin në libra: krijohet zëri i librit me TVSH-në dhe kategoria sugjerohet automatikisht.'],
    en: ['Approve', 'Approval lands the document in the books: the ledger entry is created with its VAT, and the category is suggested automatically.'],
  },
  {
    sq: ['Njehso pozicionin', 'Hap Tatimet → Njehso. Merr TVSH-në e muajit, tatimin mbi të ardhurat dhe zbërthimin hap pas hapi.'],
    en: ['Compute the position', 'Open Tax → Compute. You get the month’s VAT, the corporate income tax and the step-by-step derivation.'],
  },
  {
    sq: ['Përgatit deklaratën', 'Nga njehsimi, krijo deklaratën. Mbetet në pritje derisa ta shqyrtosh dhe ta dorëzosh.'],
    en: ['Prepare the declaration', 'From the computation, create the declaration. It waits until you review and submit it.'],
  },
  {
    sq: ['Fto kontabilistin', 'Në Cilësimet → Ekipi, fto email-in e kontabilistit me rolin ACCOUNTANT. Ai punon në të njëjtat të dhëna, pa i ndryshuar rolet e tua.'],
    en: ['Invite the accountant', 'In Settings → Team, invite the accountant’s email with the ACCOUNTANT role. They work on the same data without changing your roles.'],
  },
];

const ROLES = [
  { role: 'BUSINESS_OWNER', sq: 'Gjithçka në organizatë, përfshirë cilësimet dhe pagesat.', en: 'Everything in the organisation, including settings and payments.' },
  { role: 'BUSINESS_ADMIN', sq: 'Cilësimet, përdoruesit, integrimet — pa aprovim deklaratash.', en: 'Settings, users and integrations — but not declaration approval.' },
  { role: 'ACCOUNTANT / ACCOUNTANT_SENIOR', sq: 'Punon për klientët ku është i autorizuar; senior-i aprovon deklaratat.', en: 'Works on clients they are granted; the senior approves declarations.' },
  { role: 'PAYROLL_OFFICER / APPROVER', sq: 'Librat e pagave dhe aprovimi i tyre.', en: 'Payroll runs and their approval.' },
  { role: 'VIEWER', sq: 'Vetëm lexim: panele, raporte, dokumente.', en: 'Read-only: dashboards, reports, documents.' },
];

const FAQ = [
  {
    sq: ['Çfarë formatash pranohen?', 'PDF, JPG, PNG dhe TIFF deri në 20 MB për dokument. Skedarët ruhen me hash SHA-256 që të provohet që nuk kanë ndryshuar.'],
    en: ['Which formats are accepted?', 'PDF, JPG, PNG and TIFF up to 20 MB per document. Files are stored with a SHA-256 hash so it can be shown they were not altered.'],
  },
  {
    sq: ['Çka nëse sistemi lexon gabim?', 'Korrigjo fushat në shqyrtim dhe aprovo; ose refuzo dokumentin me arsye dhe ngarko versionin e saktë. Njehsimi përdoret vetëm nga dokumentet e aprovuara.'],
    en: ['What if it reads a field wrong?', 'Correct the fields during review and approve, or reject the document with a reason and upload the right version. Only approved documents feed the computations.'],
  },
  {
    sq: ['Pse një faturë shënohet si e dyfishtë?', 'Kur numri i faturës, pala dhe totali përputhen me një dokument tjetër. Nuk bllokohet — aprovohet vetëm pasi e pranon vetë.'],
    en: ['Why is an invoice flagged as a duplicate?', 'When the invoice number, counterparty and total match another document. It is not blocked — it is approved only after you acknowledge it.'],
  },
  {
    sq: ['Kush e sheh të dhënat e mia?', 'Vetëm anëtarët e organizatës me rol aktiv. Administratori i platformës menaxhon organizatat, jo faturat e tua. Institucionet shohin vetëm përmbledhje, me grant të afatizuar dhe të audituar.'],
    en: ['Who sees my data?', 'Only members of the organisation with an active role. The platform administrator manages organisations, not your invoices. Institutions see aggregates only, through a time-boxed, audited grant.'],
  },
  {
    sq: ['Ku ruhen të dhënat?', 'Në serverin ku është instaluar aplikacioni. Në instalimin për Windows, gjithçka mbetet në kompjuterin tënd, në dosjen data.'],
    en: ['Where is the data stored?', 'On the server where the app is installed. In the Windows build everything stays on your own machine, in the data folder.'],
  },
];

export default function GettingStartedPage() {
  const { locale } = useLocale();
  const sq = locale === 'sq';
  const state = useAsync<OnboardingState>(() => api<OnboardingState>('/v1/onboarding'), []);
  const data = state.data;

  return (
    <>
      <PageHeader
        title={sq ? 'Si funksionon TAXFLOW AI' : 'How TAXFLOW AI works'}
        subtitle={
          sq
            ? 'Udhëzues i shkurtër për organizatën e re: çka bën aplikacioni, ku fillon dhe si kontrollon çdo numër.'
            : 'A short guide for a new organisation: what the app does, where to start and how every number is checked.'
        }
        action={
          <Link href="/app/invoices" className="btn-primary">
            {sq ? 'Ngarko dokumentin e parë' : 'Upload the first document'}
          </Link>
        }
      />

      <Card>
        <CardHeader
          title={sq ? 'Çka bën aplikacioni' : 'What the app does'}
          subtitle={
            sq
              ? 'TAXFLOW AI është zyra e tatimeve e organizatës tënde: lexon dokumentet, mban librat, njehson tatimet, përgatit deklaratat dhe ruan gjurmë auditimi.'
              : 'TAXFLOW AI is your organisation’s tax office: it reads the documents, keeps the books, computes the taxes, prepares the filings and keeps the audit trail.'
          }
        />
        <Grid cols={3}>
          {[
            {
              sq: ['Lexon dokumentin, jo formularin', 'Ngarko PDF-in ose fotografinë; aplikacioni nxjerr fushat, i lidh me librat dhe të tregon provën për secilën.'],
              en: ['Reads the document, not a form', 'Upload the PDF or the photo; the app extracts the fields, links them to the books and shows the evidence for each one.'],
            },
            {
              sq: ['Çdo numër ka zbërthim', 'TVSH, CIT dhe kontribute llogariten nga rregullat e Kosovës 2026 dhe çdo shifër mund të hapet deri te rregulli.'],
              en: ['Every number has a derivation', 'VAT, corporate income tax and contributions are computed from the Kosovo 2026 rules, and every figure opens down to the rule.'],
            },
            {
              sq: ['Asgjë nuk dorëzohet pa ty', 'Përgatitja, aprovimi dhe pagesa ndahen mes roleve; çdo veprim shkruhet në zinxhirin e auditimit.'],
              en: ['Nothing is filed without you', 'Preparing, approving and paying are split across roles, and every action is written to the hash-chained audit log.'],
            },
          ].map((item) => (
            <Card key={item.en[0]}>
              <div className="px-4 py-3">
                <p className="text-sm font-semibold text-ink">{sq ? item.sq[0] : item.en[0]}</p>
                <p className="mt-1 text-xs text-muted">{sq ? item.sq[1] : item.en[1]}</p>
              </div>
            </Card>
          ))}
        </Grid>
      </Card>

      <div className="mt-4">
        <Card>
          <CardHeader
            title={sq ? 'Hapat e fillimit' : 'Your first steps'}
            subtitle={
              data
                ? sq
                  ? `${data.completed} nga ${data.total} hapa u kryen për ${data.tenant.name}.`
                  : `${data.completed} of ${data.total} steps done for ${data.tenant.name}.`
                : sq
                  ? 'Duke ngarkuar…'
                  : 'Loading…'
            }
          />
          <div className="px-4 pb-4">
            {state.loading || !data ? (
              <Skeleton rows={4} />
            ) : (
              <ul className="space-y-2">
                {data.steps.map((key, index) => {
                  const copy = STEP_COPY[key];
                  const done = Boolean(data.done[key]);
                  return (
                    <li key={key} className="flex items-start justify-between gap-3 border-b border-line/60 py-2">
                      <div className="flex min-w-0 items-start gap-3">
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold ${
                            done ? 'bg-emerald-600 text-white' : 'border border-line text-muted'
                          }`}
                          aria-hidden
                        >
                          {done ? '✓' : index + 1}
                        </span>
                        <div className="min-w-0">
                          <p className={`text-sm ${done ? 'text-muted line-through' : 'font-medium text-ink'}`}>
                            {sq ? copy.sq.title : copy.en.title}
                          </p>
                          <p className="text-xs text-muted">{sq ? copy.sq.body : copy.en.body}</p>
                        </div>
                      </div>
                      {done ? (
                        <Badge tone="ok">{sq ? 'Kryer' : 'Done'}</Badge>
                      ) : (
                        <Link href={copy.href} className="btn-secondary shrink-0 text-2xs">
                          {sq ? 'Hap' : 'Open'}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {data ? (
              <p className="mt-3 text-2xs text-muted">
                {sq ? 'Organizata u krijua më' : 'Organisation created on'} {data.tenant.createdAt ? formatDate(data.tenant.createdAt) : '—'}
                {' · '}
                {sq ? 'dokumente' : 'documents'}: {formatNumber(data.counts.documents)}
                {' · '}
                {sq ? 'anëtarë' : 'members'}: {formatNumber(data.counts.members)}
              </p>
            ) : null}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4">
        <Card>
          <CardHeader
            title={sq ? 'Fushat e punës' : 'The work areas'}
            subtitle={sq ? 'Nëntë vende, secili me një punë të qartë.' : 'Nine places, each with one clear job.'}
          />
          <div className="px-4 pb-4">
            <Grid cols={3}>
              {AREAS.map((area) => (
                <div key={area.href} className="rounded-card border border-line p-3">
                  <Link href={area.href} className="text-sm font-semibold text-brand hover:underline">
                    {sq ? area.sq.title : area.en.title}
                  </Link>
                  <p className="mt-1 text-xs text-muted">{sq ? area.sq.does : area.en.does}</p>
                  <p className="mt-2 text-2xs text-muted">
                    <span className="font-semibold uppercase tracking-wide">{sq ? 'Kur' : 'When'}: </span>
                    {sq ? area.sq.when : area.en.when}
                  </p>
                </div>
              ))}
            </Grid>
          </div>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Ora e parë, hap pas hapi' : 'Your first hour, step by step'}
            subtitle={sq ? 'Saktësisht çka të klikosh dhe pse.' : 'Exactly what to click, and why.'}
          />
          <ol className="space-y-2 px-4 pb-4">
            {FIRST_HOUR.map((step, index) => (
              <li key={step.en[0]} className="flex gap-3 border-b border-line/60 pb-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-2xs font-semibold text-white">
                  {index + 1}
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">{sq ? step.sq[0] : step.en[0]}</p>
                  <p className="text-xs text-muted">{sq ? step.sq[1] : step.en[1]}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Kush mund të bëjë çka' : 'Who can do what'}
            subtitle={sq ? 'Ndarja e detyrave është strukturore, jo thjesht një rregull.' : 'Separation of duties is structural, not just a policy.'}
          />
          <div className="px-4 pb-4">
            <Table head={[sq ? 'Roli' : 'Role', sq ? 'Në praktikë' : 'In practice']}>
              {ROLES.map((row) => (
                <tr key={row.role}>
                  <td className="whitespace-nowrap font-mono text-2xs text-ink">{row.role}</td>
                  <td className="text-xs text-muted">{sq ? row.sq : row.en}</td>
                </tr>
              ))}
            </Table>
          </div>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Pyetje praktike' : 'Practical questions'}
            subtitle={sq ? 'Gjërat që bëhen më shpesh.' : 'The things people ask most.'}
          />
          <dl className="space-y-2 px-4 pb-4">
            {FAQ.map((entry) => (
              <div key={entry.en[0]} className="border-b border-line/60 pb-2">
                <dt className="text-sm font-medium text-ink">{sq ? entry.sq[0] : entry.en[0]}</dt>
                <dd className="mt-0.5 text-xs text-muted">{sq ? entry.sq[1] : entry.en[1]}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Ku të vazhdosh' : 'Where to go next'}
            subtitle={sq ? 'Tre vende që i duhen çdo organizate të re.' : 'Three places every new organisation needs.'}
          />
          <div className="flex flex-wrap gap-2 px-4 pb-4">
            <Link href="/app/invoices" className="btn-primary">
              {sq ? 'Ngarko dokumente' : 'Upload documents'}
            </Link>
            <Link href="/app/settings" className="btn-secondary">
              {sq ? 'Fto ekipin' : 'Invite the team'}
            </Link>
            <Link href="/app/assistant" className="btn-secondary">
              {sq ? 'Pyet asistentin' : 'Ask the assistant'}
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}
