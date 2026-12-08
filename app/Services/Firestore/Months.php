<?php

namespace App\Services\Firestore;

/** PHP port of model.js delta/merge/change/nest/build: what a row adds to the months/{YYYY-MM} summaries, in poisha. */
class Months
{
    public static function poisha($taka): int
    {
        return (int) round((float) $taka * 100);
    }

    /** @return array<string, array<string, int>> { 'YYYY-MM': { 'e.07.12': poisha, 'a.CITY_BANK': poisha } } */
    public static function delta(string $kind, array $r, int $sign = 1): array
    {
        $ym = substr($r['date'], 0, 7);
        $dd = substr($r['date'], 8, 2);
        $p = $sign * self::poisha($r['amount']);
        $out = [];
        $add = function (string $path, int $v) use (&$out) {
            if ($v) $out[$path] = ($out[$path] ?? 0) + $v;
        };
        if ($kind === 'entry') {
            $add(($r['type'] === 'INCOME' ? 'i' : 'e') . ".$dd.{$r['categoryId']}", $p);
            if (!empty($r['account'])) $add("a.{$r['account']}", $r['cashType'] === 'SAVE' ? $p : -$p);
        } elseif ($kind === 'transfer') {
            $add("a.{$r['from']}", -$p);
            $add("a.{$r['to']}", $p);
        } elseif ($kind === 'cash') {
            $add("a.{$r['account']}", $r['type'] === 'SAVE' ? $p : -$p);
        }
        return $out ? [$ym => $out] : [];
    }

    public static function merge(array ...$deltas): array
    {
        $out = [];
        foreach ($deltas as $d) foreach ($d as $ym => $paths) foreach ($paths as $k => $v) {
            $out[$ym][$k] = ($out[$ym][$k] ?? 0) + $v;
        }
        foreach ($out as $ym => $paths) {
            $out[$ym] = array_filter($paths);
            if (!$out[$ym]) unset($out[$ym]);
        }
        return $out;
    }

    /** Remove the old row, add the new one (either may be null). */
    public static function change(string $kind, ?array $before, ?array $after): array
    {
        return self::merge($before ? self::delta($kind, $before, -1) : [], $after ? self::delta($kind, $after, 1) : []);
    }

    /** 'e.05.2' paths -> nested array. */
    public static function nest(array $paths): array
    {
        $out = [];
        foreach ($paths as $path => $v) {
            $o = &$out;
            foreach (explode('.', (string) $path) as $k) $o = &$o[$k];
            $o = $v;
            unset($o);
        }
        return $out;
    }

    /** Whole summaries from mapped rows { entries, transfers, cash }; used by the reconcile check. */
    public static function build(array $rows): array
    {
        $d = [];
        foreach (['entries' => 'entry', 'transfers' => 'transfer', 'cash' => 'cash'] as $key => $kind) {
            foreach ($rows[$key] ?? [] as $r) $d[] = self::delta($kind, $r);
        }
        return self::merge(...$d);
    }

    /** Flatten a stored months doc ({e:{DD:{cat:n}}, a:{ACC:n}}) to the same 'e.DD.cat' => n paths. */
    public static function flatten(array $doc, string $prefix = ''): array
    {
        $out = [];
        foreach ($doc as $k => $v) {
            $p = $prefix === '' ? (string) $k : "$prefix.$k";
            if (is_array($v)) $out += self::flatten($v, $p);
            elseif ($v) $out[$p] = (int) $v;
        }
        return $out;
    }
}
