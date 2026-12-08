<?php

namespace App\Services\Firestore;

/** Firestore REST typed values <-> PHP. Whole PHP ints are integerValue, floats doubleValue, stdClass (or a non-list array) a map. */
class Value
{
    public static function encode($v): array
    {
        if ($v === null) return ['nullValue' => null];
        if (is_bool($v)) return ['booleanValue' => $v];
        if (is_int($v)) return ['integerValue' => (string) $v];
        if (is_float($v)) return ['doubleValue' => $v];
        if (is_string($v)) return ['stringValue' => $v];
        if ($v instanceof \DateTimeInterface) return ['timestampValue' => gmdate('Y-m-d\TH:i:s\Z', $v->getTimestamp())];
        if (is_array($v) && self::isList($v)) return ['arrayValue' => ['values' => array_map([self::class, 'encode'], $v)]];
        return ['mapValue' => ['fields' => self::fields((array) $v)]];
    }

    private static function isList(array $a): bool
    {
        return $a === [] || array_keys($a) === range(0, count($a) - 1);
    }

    public static function fields(array $a): object
    {
        $out = [];
        foreach ($a as $k => $v) $out[(string) $k] = self::encode($v);
        return (object) $out; // {} not [] when empty
    }

    public static function decode(array $v)
    {
        if (array_key_exists('nullValue', $v)) return null;
        if (isset($v['integerValue'])) return (int) $v['integerValue'];
        if (isset($v['doubleValue'])) return (float) $v['doubleValue'];
        foreach (['booleanValue', 'stringValue', 'timestampValue', 'referenceValue'] as $t) if (array_key_exists($t, $v)) return $v[$t];
        if (isset($v['arrayValue'])) return array_map([self::class, 'decode'], $v['arrayValue']['values'] ?? []);
        if (isset($v['mapValue'])) return self::decodeFields($v['mapValue']['fields'] ?? []);
        return null;
    }

    public static function decodeFields(array $fields): array
    {
        $out = [];
        foreach ($fields as $k => $v) $out[$k] = self::decode($v);
        return $out;
    }
}
