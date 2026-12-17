<?php

/**
 * Bangladesh personal income tax (Income Tax Act 2023). Rates change with each Finance Act, so every assessment year
 * keeps its own copy of these rules in income_tax_years.rules; this file only gives the starting values for a new year.
 * The owner checks them against NBR's published figures for that year (Settings card on the Income Tax page).
 *
 * Income year = 1 July .. 30 June; assessment year = the next July-June (income year 2025-26 → assessment year 2026-27).
 */
return [

    // Starting rules per assessment year (key). A year not listed copies the newest set before it.
    // Sources: Income Tax Act 2023, authentic English text (SRO 404-Law/2025, amended to Dec 2024): s.78 rebate,
    // Sixth Schedule Part 1 para 27 (salary exemption), Part 3 (DPS 1,20,000); Finance Ordinance 2025 (rates, limits,
    // minimum tax and the 5,00,000 salary exemption for AY 2026-27 and 2027-28); Ordinance 52/2025 (final tax at source).
    // minimum_tax_by_area applies when set (before AY 2026-27); later years have one flat minimum, 1,000 for new taxpayers.
    'rules' => [
        '2024-2025' => [
            'threshold' => 350000, 'threshold_women_65plus' => 400000, 'threshold_disabled_third_gender' => 475000, 'threshold_freedom_fighter' => 500000,
            'slabs' => [[100000, 5], [400000, 10], [500000, 15], [500000, 20], [null, 25]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 450000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'minimum_tax_by_area' => ['dhaka_ctg' => 5000, 'other_city' => 4000, 'other' => 3000], 'minimum_tax_new' => null,
            'disabled_child_extra' => 50000, 'verified' => false, 'source' => 'Finance Act 2023 (not in the uploaded documents: check)',
        ],
        '2025-2026' => [
            'threshold' => 350000, 'threshold_women_65plus' => 400000, 'threshold_disabled_third_gender' => 475000, 'threshold_freedom_fighter' => 500000,
            'slabs' => [[100000, 5], [400000, 10], [500000, 15], [500000, 20], [2000000, 25], [null, 30]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 450000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'minimum_tax_by_area' => ['dhaka_ctg' => 5000, 'other_city' => 4000, 'other' => 3000], 'minimum_tax_new' => null,
            'disabled_child_extra' => 50000, 'verified' => true, 'source' => 'Finance Ordinance 2025 (AY 2025-26 table); ITA 2023 Sixth Schedule para 27',
        ],
        '2026-2027' => [
            'threshold' => 375000, 'threshold_women_65plus' => 425000, 'threshold_disabled_third_gender' => 500000, 'threshold_freedom_fighter' => 525000,
            'threshold_july_warrior' => 525000,
            'slabs' => [[300000, 10], [400000, 15], [500000, 20], [2000000, 25], [null, 30]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 500000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'minimum_tax_by_area' => null, 'minimum_tax_new' => 1000,
            'disabled_child_extra' => 50000, 'verified' => true, 'source' => 'Finance Ordinance 2025 (AYs 2026-27 & 2027-28)',
        ],
        '2027-2028' => [
            'threshold' => 375000, 'threshold_women_65plus' => 425000, 'threshold_disabled_third_gender' => 500000, 'threshold_freedom_fighter' => 525000,
            'threshold_july_warrior' => 525000,
            'slabs' => [[300000, 10], [400000, 15], [500000, 20], [2000000, 25], [null, 30]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 500000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'minimum_tax_by_area' => null, 'minimum_tax_new' => 1000,
            'disabled_child_extra' => 50000, 'verified' => false, 'source' => 'Finance Ordinance 2025 (AYs 2026-27 & 2027-28); a later Finance Act may change it',
        ],
    ],

    // Fixed in the Act, so kept in App\Services\IncomeTax\Calculator: s.174 late interest 2% a month (max 24 months),
    // listed-share capital gain exempt up to 50 lakh (Sixth Schedule Part 1 para 36).
    // IT-enabled services income exempt 1 Jul 2024 – 30 Jun 2027 when received through a bank (Sixth Schedule Part 1 para 21).
    'ites_exempt_until' => '2027-06-30',

    // Salary certificate lines (employer's "Certificate of Payment of Salary"), in return Schedule 1(b) order.
    'salary_lines' => [
        'basic' => 'Basic Salary', 'house_rent' => 'House Rent', 'conveyance' => 'Conveyance Allowance', 'medical' => 'Medical Allowance',
        'other' => 'Other Allowance', 'festival_bonus' => 'Festival Bonus', 'leave' => 'Leave Allowance', 'arrear' => 'Advance / Arrear Salary',
        'received' => 'Salary received (from your records, no certificate yet)',
    ],

    // IT-10BB lifestyle lines, and which ledger categories (by name) fill them. A category not listed is not lifestyle
    // (savings, loan principal, business costs, stock valuation). Each year can override this on the page.
    'lifestyle_lines' => [
        1 => 'Personal and family fooding, clothing and other essentials',
        2 => 'Housing expense',
        3 => 'Personal transport expense',
        4 => 'Utility expense (electricity, gas, water, telephone, mobile, internet)',
        5 => 'Education expense',
        6 => 'Local and foreign travel, vacation',
        7 => 'Festival and other special expense',
        8 => 'Tax deducted / paid (last year)',
        9 => 'Interest paid on personal loans',
    ],
    'lifestyle_map' => [
        'FOOD' => 1, 'GROCERIES' => 1, 'SHOPPING' => 1, 'TOILETRIES' => 1, 'MEDICINE' => 1, 'INSURANCES' => 1,
        'EATING OUT AT RESTAURANTS OR CAFES, OR ORDERING TAKEAWAYS' => 1,
        'HOUSING' => 2, 'TRANSPORTATION' => 3, 'PHONE AND INTERNET BILL' => 4, 'EDUCATIONAL COST' => 5,
        'TRAVEL & VACATION' => 6, 'HOLIDAYS' => 6,
        'GIFTS & DONATIONS, SOCIALIZING' => 7, 'ENTERTAINMENT & TICKETS' => 7, 'ZAKAT 2.5%' => 7,
    ],

    // Ledger income categories besides salary, and what they become in the return until the year is saved:
    // business = freelance/IT income less its costs (may be ITES-exempt), interest = financial assets,
    // share_gain = realised listed-share gain less losses/commission (exempt up to the cap), gift = receipts from family.
    'other_income_map' => [
        'FREELANCING INCOME' => 'business', 'AUGUSTA IT INCOME' => 'business', 'BANK INTEREST' => 'interest',
        'STOCK INCOME FROM DSE' => 'share_gain', 'FESTIVAL GIFT' => 'gift', 'MA FOR OTHER' => 'gift',
    ],
    'cost_map' => ['FREELANCING COST' => 'business', 'AUGUSTA IT COST' => 'business', 'STOCK LOSS' => 'share_gain', 'STOCK COMM.' => 'share_gain'],
    'salary_categories' => ['MONTHLY SALARY', 'FESTIVAL BONUS'],
    'bonus_categories' => ['FESTIVAL BONUS'],
    // DPS accounts whose deposits count for the rebate (FDR does not: Sixth Schedule Part 3 para 2(7)(c)).
    'rebate_dps_accounts' => ['DPS', 'ISLAMIC_DPS'],

    // Hand-cash accounts as IT-10B asset lines on 30 June (positive balances only).
    'wealth_accounts' => [
        'bank' => ['CITY_BANK', 'CITY_BANK_ISLAMIC', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL'],
        'cash' => ['PETI', 'CASH', 'MOBILE_BKASH', 'MOBILE_ROCKET', 'MOBILE_NAGAD'],
        'dps' => ['DPS', 'ISLAMIC_DPS', 'FD'],
        'shares' => ['INVESTMENT'],
        'loan_given' => ['LOAN'],
        // Any account below zero on 30 June (DPSLOAN, MYLOAN, CREDITCARD, LOAN) counts as a liability.
    ],
];
