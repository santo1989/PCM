# Income tax return guide (Bangladesh, individual salaried taxpayer)

How the PCM **Income Tax** page (Money → Income Tax, `/income-tax?year=2025-2026`) prepares a resident individual's return under the Income Tax Act 2023, and which points NBR's *Income Tax Return Audit Guideline 2026* (আয়কর রিটার্ন অডিট নির্দেশনা, ২০২৬) looks at.

> The law as used here: Income Tax Act 2023, authentic English text (SRO 404-Law/2025, amendments up to Dec 2024); Finance Ordinance 2025 (rates, tax-free limits, minimum tax, salary exemption cap for AY 2026-27 and 2027-28); Ordinance 52/2025 (tax at source as final tax for some incomes); Ordinance 59/2025 (NBR split into a Revenue Policy Division and a Revenue Management Division — no rate change). Each year keeps its own copy of the rules and its source; a later Finance Act can change them. This guide is not legal advice.

## 1. Years and deadlines

Years are named by **income year**, the way returns are usually labelled: the "2025-2026" return covers income earned 1 Jul 2025 – 30 Jun 2026 and is filed in assessment year 2026-2027.

| Term | Meaning | Example |
|---|---|---|
| Income year | 1 July – 30 June in which the income is earned | 2025-2026 = 1 Jul 2025 – 30 Jun 2026 |
| Assessment year (AY) | The next July–June, in which the return is filed | 2026-2027 |
| Due date | 30 November after the income year (individuals); the Commissioner can extend up to 90 days on application | 30 Nov 2026 |

The year buttons are built from the records: every income year from the first ledger entry up to the one running now, plus every saved year. A year that is not saved is filled entirely from the records and marked *records*; saving the form keeps the figures (edited or not). Entering the filing date marks a year as filed.

Filing a return is compulsory when total income is above the tax-free limit, and also for anyone who needs proof of return submission (PSR) for a job, bank loan, credit card, trade licence, land registration, etc. (s.166, s.264). A salaried person filing a "zero tax" return still has to file it.

**Late return (s.174, Finance Act 2024; Finance Ordinance 2025):** tax is recomputed without the investment rebate and without exemptions, except those that survive a late return (salary exemption, gifts from spouse/parents/children/siblings, government pension, recognised provident/gratuity fund, foreign remittance), and interest is added:

```
A = B + (B − C) × D × 0.02
B = tax as if filed on time but without the rebate and lost exemptions
C = tax deducted at source + advance tax
D = months after the due date (part of a month counts as a month), at most 24
```

The page applies this automatically when the year is past its due date and no filing date (or a later one) is entered.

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
Exempt            = lesser of (1/3 of gross salary, fixed cap)          ← Sixth Schedule Part 1 para 27
Taxable salary    = gross salary − exempt
```

Cap: 4,50,000 up to AY 2025-26; 5,00,000 for AY 2026-27 and 2027-28 (Finance Ordinance 2025).

The page shows the salary as the employer's certificate does (Particulars · Monthly · Yearly, Sub Total, Festival Bonus, Grand Total) and then as Schedule 1 (b). Until certificate lines are entered it uses the salary and festival bonus recorded in the ledger, and it always shows a month-by-month cross-check of recorded salary against the certificate (audit guideline 6.1).

### 3.2 Total income and tax — IT-11GA

Add the other heads (rent, agriculture, business, capital gain, financial assets such as bank interest and dividends, other sources). Tax is charged slab by slab on the amount above the tax-free limit.

| Taxpayer | Limit, AY 2024-25 and 2025-26 | Limit, AY 2026-27 and 2027-28 |
|---|---|---|
| General | 3,50,000 | 3,75,000 |
| Women, aged 65+ | 4,00,000 | 4,25,000 |
| Disabled, third gender | 4,75,000 | 5,00,000 |
| War-wounded freedom fighter | 5,00,000 | 5,25,000 |
| Injured "July Warrior" (2024) | — | 5,25,000 |
| Parent of a disabled child | + 50,000 per child | + 50,000 per child |

| Slab above the limit | AY 2025-26 | AY 2026-27 and 2027-28 |
|---|---|---|
| 1st | 1,00,000 at 5% | 3,00,000 at 10% |
| 2nd | 4,00,000 at 10% | 4,00,000 at 15% |
| 3rd | 5,00,000 at 15% | 5,00,000 at 20% |
| 4th | 5,00,000 at 20% | 20,00,000 at 25% |
| 5th | 20,00,000 at 25% | rest at 30% |
| rest | 30% | |

(AY 2024-25 is the AY 2025-26 table with 25% on the rest; it comes from the Finance Act 2023, which was not among the uploaded documents, so it is marked unverified.)

**Minimum tax** (only when total income is above the limit): AY 2025-26 — 5,000 in Dhaka North/South and Chattogram city corporations, 4,000 in other city corporations, 3,000 elsewhere; AY 2026-27 onwards — 5,000 flat, 1,000 for a first-time taxpayer.

**Tax-exempt income shown separately (not taxed, but a source of fund in IT-10B):**
- Capital gain on listed shares up to 50 lakh (Sixth Schedule Part 1 para 36); above that it is taxable capital gain.
- Income from IT-enabled services (software development, SaaS, IT support, data, digital archiving, etc.) from 1 Jul 2024 to 30 Jun 2027, when all of it is received through a bank (Part 1 para 21).
- Gifts from spouse, parents, children (para 35) and siblings (Finance Ordinance 2025), shown in both returns or remitted from abroad through a bank.

**Final tax at source (Ordinance 52/2025, s.163(11)):** for individuals, the tax deducted on savings-certificate (Sanchayapatra) interest (s.105) and on capital gains from property transfer (s.125) or land-acquisition compensation (s.111) is the final tax on that income. Enter such income and its tax in the "final tax at source" fields; it stays outside the slabs and the rebate base.

### 3.3 Investment rebate — Schedule 5

```
Allowable investment = DPS (up to its cap, e.g. 1,20,000) + other eligible investments
Rebate               = lowest of ( 3% of taxable income, 15% of allowable investment, fixed cap e.g. 10,00,000 ), never more than the tax
Net tax              = gross tax − rebate
Tax payable          = higher of (net tax, minimum tax)    ← minimum tax applies only when income is above the limit
Balance              = tax payable − TDS − advance tax     ← positive: pay with the return; negative: refund
```

Eligible investments (s.78, Sixth Schedule Part 3): life-insurance premium (up to 10% of the sum assured), provident fund contributions, superannuation fund, government securities (up to 5 lakh), mutual fund / ETF units (up to 5 lakh), DPS (up to 1,20,000 — FDRs do not count), Universal Pension Scheme contributions, listed securities, Zakat paid to the government Zakat Fund, and donations to approved institutions. From AY 2026-27 the 3% base includes income subject to minimum tax but excludes income taxed finally at source.

Until a year is saved, Schedule 5 is filled from the records: deposits into DPS and Islamic DPS accounts, and listed shares bought (stock trades) in the income year.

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

1. Open the income year with the year buttons (or `?year=2025-2026`); years are listed automatically from your records.
2. Check the year's rules in **Settings** and tick *Checked against the law*.
3. Enter the taxpayer details and the salary certificate lines (yearly), TDS and advance tax.
4. Enter other income, gifts and every investment (DPS kind for DPS).
5. Review the lifestyle and asset lines filled from the ledger, correct them, and save.
6. Clear red and yellow audit flags until the wealth difference is about 0.
7. Print the page (*Print return*) as a working copy and transfer the figures to the e-return at <https://etaxnbr.gov.bd> (or the paper IT-11GA with IT-10B and IT-10BB).
8. Pay any balance (e-payment / challan), submit, and keep the acknowledgement slip (proof of submission).
9. Enter the filing date and save; the year is marked filed and next year's opening net wealth is taken from it.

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
