# Income tax return guide (Bangladesh, individual salaried taxpayer)

How the PCM **Income Tax** page (Money → Income Tax, `/income-tax?ay=2026-2027`) prepares a resident individual's return under the Income Tax Act 2023, and which points NBR's *Income Tax Return Audit Guideline 2026* (আয়কর রিটার্ন অডিট নির্দেশনা, ২০২৬) looks at.

> Rates change with every Finance Act. The page keeps a separate copy of the rules for each assessment year and marks them "not verified" until you tick *I checked these with NBR* in Settings. Check against NBR's "Income Tax at a Glance" / the Finance Act for that year before filing. This guide is not legal advice.

## 1. Years and deadlines

| Term | Meaning | Example |
|---|---|---|
| Income year | 1 July – 30 June in which the income is earned | 1 Jul 2025 – 30 Jun 2026 |
| Assessment year (AY) | The next July–June, in which the return is filed | 2026-2027 |
| Tax Day | Last date to file the return: 30 November of the AY | 30 Nov 2026 |

Filing a return is compulsory when total income is above the tax-free limit, and also for anyone who needs proof of return submission (PSR) for a job, bank loan, credit card, trade licence, land registration, etc. (s.166, s.264). A salaried person filing a "zero tax" return still has to file it.

Filing after Tax Day is allowed but the taxpayer can lose tax exemptions/rebate and pay delay interest — file as early as possible.

## 2. Documents to collect

1. **Salary certificate** from the employer (Certificate of Payment of Salary): every component for the income year, festival bonus, arrear, and tax deducted at source (TDS).
2. **Bank statements** for every account for the whole income year (the audit matches salary to bank credits).
3. Certificates for every investment: DPS, FDR, savings certificates (Sanchayapatra), life-insurance premium, provident fund, listed shares (BO statement / portfolio).
4. Bank interest and tax-deducted certificates; dividend warrants.
5. Gift deeds with the donor's TIN and proof of the transfer.
6. Last year's return (opening net wealth must equal last year's closing net wealth).

## 3. Computing the return

### 3.1 Income from employment — Schedule 1 (b)

```
Gross salary      = basic + house rent + conveyance + medical + other allowances + festival bonus + leave + arrear
Exempt            = lesser of (1/3 of gross salary, fixed cap)          ← cap per year, e.g. 4,50,000 / 5,00,000
Taxable salary    = gross salary − exempt
```

The page shows the salary as the employer's certificate does (Particulars · Monthly · Yearly, Sub Total, Festival Bonus, Grand Total) and then as Schedule 1 (b).

### 3.2 Total income and tax — IT-11GA Part 2

Add the other heads (rent, agriculture, business, capital gain, financial assets such as bank interest and dividends, other sources). Tax is charged slab by slab on the amount above the tax-free limit:

| Taxpayer | Tax-free limit (AY 2026-27, verify) |
|---|---|
| General | 3,75,000 |
| Women, aged 65+ | 4,25,000 |
| Disabled, third gender | 5,00,000 |
| War-wounded freedom fighter | 5,25,000 |

Slabs above the limit (AY 2026-27, verify): 10% on the next 3,00,000; 15% on the next 4,00,000; 20% on the next 5,00,000; 25% on the next 20,00,000; 30% on the rest.

### 3.3 Investment rebate — Schedule 5

```
Allowable investment = DPS (up to its cap, e.g. 1,20,000) + other eligible investments
Rebate               = lowest of ( 3% of taxable income, 15% of allowable investment, fixed cap e.g. 10,00,000 ), never more than the tax
Net tax              = gross tax − rebate
Tax payable          = higher of (net tax, minimum tax)    ← minimum tax applies only when income is above the limit
Balance              = tax payable − TDS − advance tax     ← positive: pay with the return; negative: refund
```

Eligible investments include DPS, savings certificates, listed shares, life-insurance premium, contributions to provident funds, and donations to approved institutions (see the Sixth Schedule / Finance Act for the year's list and caps).

### 3.4 Lifestyle — IT-10BB

| Line | What goes in | PCM categories (default mapping, `config/income_tax.php`) |
|---|---|---|
| 1 | Food, clothing, essentials | Food, Groceries, Shopping, Toiletries, Medicine, Insurances, Eating out |
| 2 | Housing | Housing |
| 3 | Personal transport | Transportation |
| 4 | Utilities (electricity, gas, water, phone, internet) | Phone and internet bill |
| 5 | Education | Educational cost |
| 6 | Travel and vacation | Travel & vacation, Holidays |
| 7 | Festival and special | Gifts & donations, Entertainment, Zakat |
| 8 | Tax paid | TDS + advance tax (filled automatically) |
| 9 | Interest on personal loans | — |

Savings, loan principal, card pay-offs, business costs and stock valuation changes are **not** lifestyle. Until a year is saved, the page fills these lines from the ledger for that income year.

### 3.5 Assets, liabilities and reconciliation — IT-10B

List every asset on 30 June: bank balances, cash and mobile wallets, DPS/FDR/savings certificates, shares, loans given, gold, furniture, electronics, land/flat, vehicle. Subtract liabilities (loans taken, DPS loans, card dues). Until saved, the page fills these from the account balances on 30 June (any account below zero counts as a liability).

The wealth statement must reconcile:

```
opening net wealth + total income + tax-exempt income + gifts − lifestyle (incl. tax) − other outflow
  = closing net wealth (assets − liabilities)
```

Any difference is "unexplained wealth" or "unexplained expenditure" and is the main audit trigger. The page shows the difference and flags anything over Tk 1,000.

## 4. Audit-risk points (Audit Guideline 2026, individuals)

The guideline lists what an audit officer checks in a return selected for audit (s.182). The page turns the ones that apply to a salaried person into automatic checks:

| Guideline point | Check on the page |
|---|---|
| Salary shown must match bank credits and the employer's records | Certificate salary less TDS vs salary + bonus in the ledger (flag if more than 10% apart) |
| All income shown (business, freelancing, interest, dividends, capital gain) | Each income category in the ledger with no matching head in the return |
| Assets and liabilities consistent with last year | Opening net wealth vs last year's saved closing net wealth; reconciliation difference |
| Lifestyle consistent with income and assets | IT-10BB vs ledger spending (flag if more than 15% apart); spending above all income |
| Gifts supported by evidence | Any gift → reminder to keep the gift deed, donor TIN and bank proof |
| Financial assets shown in IT-10B / Schedule 5 | DPS/FD deposits in the ledger with nothing in Schedule 5 |

## 5. Tax saving (what the page suggests)

* Stay under the tax-free limit where possible; the page shows the headroom left.
* When tax is due: invest enough to earn the full rebate. Needed investment = (lowest of 3% of income and the cap) ÷ 15%. The page shows the extra amount and the tax it saves.
* DPS above the DPS cap earns no rebate; use other eligible investments.
* Claim TDS and advance tax already paid; a negative balance is a refund.
* Declare gifts from close relatives as tax-exempt receipts with proof rather than leaving them unexplained.
* Keep the wealth statement reconciled every year — the cheapest way to avoid an audit.

The **AI tax-saving advice** card sends only aggregated figures (salary, taxable income, tax, rebate, investment, wealth gap — never name, TIN or employer) to the free AI, and rejects any answer containing numbers that are not in those figures. Without the AI, the rule-based advice above is shown.

## 6. Filing steps

1. Open the year on the Income Tax page (`?ay=YYYY-YYYY` or the year buttons; *Open year* creates a new one with the newest rules).
2. Check the year's rules in **Settings** and tick *I checked these with NBR*.
3. Enter the taxpayer details and the salary certificate lines (yearly), TDS and advance tax.
4. Enter other income, gifts and every investment (DPS kind for DPS).
5. Review the lifestyle and asset lines filled from the ledger, correct them, and save.
6. Clear red and yellow audit flags until the wealth difference is about 0.
7. Print the page (*Print return*) as a working copy and transfer the figures to the e-return at <https://etaxnbr.gov.bd> (or the paper IT-11GA with IT-10B and IT-10BB).
8. Pay any balance (e-payment / challan), submit, and keep the acknowledgement slip (proof of submission).
9. Save the year; next year's opening net wealth is taken from it.

## 7. Where things are

| Piece | File |
|---|---|
| Rules per year, IT-10BB mapping, account groups | `config/income_tax.php` |
| Calculation (pure) | `app/Services/IncomeTax/Calculator.php` |
| Audit checks and tips (pure) | `app/Services/IncomeTax/Review.php` |
| Ledger facts for an income year | `app/Services/IncomeTax/Ledger.php` |
| Page and form | `app/Http/Controllers/IncomeTaxController.php`, `resources/views/backend/income_tax/index.blade.php` |
| Saved years | table `income_tax_years` (rules + data JSON per assessment year) |
| Tests | `tests/Unit/IncomeTaxCalculatorTest.php` |
