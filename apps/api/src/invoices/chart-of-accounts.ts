export interface AccountDefinition {
  code: string;
  label: string;
  labelSq: string;
  direction: 'INCOME' | 'EXPENSE';
  /** Representation and similar categories give no input VAT credit. */
  vatDeductible: boolean;
}

export const CHART_OF_ACCOUNTS: AccountDefinition[] = [
  { code: '4010', label: 'Sales of goods', labelSq: 'Shitje mallrash', direction: 'INCOME', vatDeductible: true },
  { code: '4020', label: 'Revenue from services', labelSq: 'Të ardhura nga shërbimet', direction: 'INCOME', vatDeductible: true },
  { code: '4030', label: 'Other operating income', labelSq: 'Të ardhura të tjera operative', direction: 'INCOME', vatDeductible: true },
  { code: '5010', label: 'Cost of goods sold', labelSq: 'Kosto e mallrave të shitura', direction: 'EXPENSE', vatDeductible: true },
  { code: '5020', label: 'Rent and lease', labelSq: 'Qira dhe qira financiare', direction: 'EXPENSE', vatDeductible: true },
  { code: '5030', label: 'Utilities', labelSq: 'Shërbime komunale', direction: 'EXPENSE', vatDeductible: true },
  { code: '5040', label: 'Professional services', labelSq: 'Shërbime profesionale', direction: 'EXPENSE', vatDeductible: true },
  { code: '5050', label: 'Office supplies', labelSq: 'Materiale zyre', direction: 'EXPENSE', vatDeductible: true },
  { code: '5060', label: 'Travel and transport', labelSq: 'Udhëtim dhe transport', direction: 'EXPENSE', vatDeductible: true },
  { code: '5070', label: 'Telecommunications', labelSq: 'Telekomunikacion', direction: 'EXPENSE', vatDeductible: true },
  { code: '5080', label: 'Marketing and advertising', labelSq: 'Marketing dhe reklamim', direction: 'EXPENSE', vatDeductible: true },
  { code: '5090', label: 'Representation and hospitality', labelSq: 'Përfaqësim dhe mikpritje', direction: 'EXPENSE', vatDeductible: false },
  { code: '5100', label: 'Vehicles and fuel', labelSq: 'Automjete dhe karburant', direction: 'EXPENSE', vatDeductible: false },
  { code: '5110', label: 'Other operating expenses', labelSq: 'Shpenzime të tjera operative', direction: 'EXPENSE', vatDeductible: true },
  { code: '5120', label: 'Bank charges', labelSq: 'Tarifa bankare', direction: 'EXPENSE', vatDeductible: false },
];

export function accountByCode(code: string | null | undefined): AccountDefinition | null {
  if (!code) return null;
  return CHART_OF_ACCOUNTS.find((a) => a.code === code) ?? null;
}
