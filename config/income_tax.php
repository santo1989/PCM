<?php

/**
 * Bangladesh personal income tax (Income Tax Act 2023). Rates change with each Finance Act, so every assessment year
 * keeps its own copy of these rules in income_tax_years.rules; this file only gives the starting values for a new year.
 * The owner checks them against NBR's published figures for that year (Settings card on the Income Tax page).
 *
 * Income year = 1 July .. 30 June; assessment year = the next July-June (income year 2025-26 → assessment year 2026-27).
 */
return [

    // Starting rules per assessment year. Unknown years copy the newest one.
    // Sources disagreed when this was written (Dec 2026): 'verified' => false until the owner confirms with NBR.
    'rules' => [
        '2025-2026' => [
            'threshold' => 350000, 'threshold_women_65plus' => 400000, 'threshold_disabled_third_gender' => 475000, 'threshold_freedom_fighter' => 500000,
            'slabs' => [[100000, 5], [400000, 10], [500000, 15], [500000, 20], [2000000, 25], [null, 30]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 450000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'verified' => false,
        ],
        '2026-2027' => [
            'threshold' => 375000, 'threshold_women_65plus' => 425000, 'threshold_disabled_third_gender' => 500000, 'threshold_freedom_fighter' => 525000,
            'slabs' => [[300000, 10], [400000, 15], [500000, 20], [2000000, 25], [null, 30]],
            'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 500000,
            'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000,
            'minimum_tax' => 5000, 'verified' => false,
        ],
    ],

    // Salary certificate lines (employer's "Certificate of Payment of Salary"), in return Schedule 1(b) order.
    'salary_lines' => [
        'basic' => 'Basic Salary', 'house_rent' => 'House Rent', 'conveyance' => 'Conveyance Allowance', 'medical' => 'Medical Allowance',
        'other' => 'Other Allowance', 'festival_bonus' => 'Festival Bonus', 'leave' => 'Leave Allowance', 'arrear' => 'Advance / Arrear Salary',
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

    // Ledger income categories that may need declaring besides salary (shown as checks, never added automatically).
    'other_income_map' => [
        'FREELANCING INCOME' => 'business', 'AUGUSTA IT INCOME' => 'business', 'BANK INTEREST' => 'financial_assets',
        'STOCK INCOME FROM DSE' => 'capital_gain', 'FESTIVAL GIFT' => 'gift', 'MA FOR OTHER' => 'gift',
    ],
    'salary_categories' => ['MONTHLY SALARY', 'FESTIVAL BONUS'],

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
