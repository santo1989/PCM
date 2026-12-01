<?php

namespace App\Services\Buddy;

use Illuminate\Support\Facades\Cache;
use Symfony\Component\Finder\Finder;

/**
 * Search over the program itself: every method and class comment in app/, the routes and the pages.
 * Only source code: never .env, config values, storage or the database.
 */
final class CodeIndex
{
    private const DIRS = ['app', 'routes', 'resources/views/backend'];

    /** @return array<int, array{file: string, line: int, title: string, text: string, score: float}> best first */
    public static function search(string $question, int $limit = 4): array
    {
        $query = array_unique(self::words($question));
        $chunks = self::chunks();
        if (!$query || !$chunks) return [];

        $df = [];
        foreach ($chunks as $c) foreach ($c['words'] as $w => $x) $df[$w] = ($df[$w] ?? 0) + 1;
        $out = [];
        foreach ($chunks as $c) {
            $score = 0;
            foreach ($query as $w) {
                if (!isset($c['words'][$w])) continue;
                // Words in the name of the method or file count most; long chunks don't win by length.
                $score += log(1 + count($chunks) / $df[$w]) * (1 + log($c['words'][$w]) * 0.3 + (isset($c['name'][$w]) ? 2 : 0));
            }
            if ($score > 0) $out[] = ['file' => $c['file'], 'line' => $c['line'], 'title' => $c['title'], 'text' => $c['text'], 'score' => $score];
        }
        usort($out, fn($a, $b) => $b['score'] <=> $a['score']);

        return array_slice($out, 0, $limit);
    }

    private static function chunks(): array
    {
        $files = iterator_to_array(Finder::create()->files()->in(array_map('base_path', self::DIRS))->name('*.php')->notName('Nlp.php'), false); // Nlp is a word list: it matches everything
        $version = md5(implode('|', array_map(fn($f) => $f->getPathname() . $f->getMTime(), $files)));

        return Cache::remember("buddy:code:$version", now()->addWeek(), function () use ($files) {
            $out = [];
            foreach ($files as $f) {
                $path = str_replace('\\', '/', substr($f->getPathname(), strlen(base_path()) + 1));
                foreach (self::split($path, str_replace("\r\n", "\n", $f->getContents())) as [$line, $title, $text]) {
                    $out[] = ['file' => $path, 'line' => $line, 'title' => $title, 'text' => mb_strcut($text, 0, 1500),
                        'words' => array_count_values(self::words("$path $title $text")), 'name' => array_flip(self::words(basename($path, '.php') . " $title"))];
                }
            }

            return $out;
        });
    }

    /** Pure: a file -> [line, title, text] pieces, one per method (with its comment) or one per page/route file. */
    public static function split(string $path, string $code): array
    {
        if (strpos($path, '.blade.php') !== false) {
            return [[1, basename($path, '.blade.php') . ' page', preg_replace('/\s+/', ' ', strip_tags(preg_replace('#<(script|style)\b.*?</\1>#s', '', $code)))]];
        }
        if (!preg_match_all('#(?:/\*\*(?:(?!\*/).)*\*/\s*)?(?:(?:final|abstract|public|protected|private|static)\s+)*(?:function\s+(\w+)|class\s+(\w+))[^\n]*#s', $code, $m, PREG_OFFSET_CAPTURE)) {
            return [[1, basename($path), $code]];
        }
        $out = [];
        foreach ($m[0] as $i => [$text, $at]) {
            $end = $m[0][$i + 1][1] ?? strlen($code);
            $title = $m[1][$i][0] ?? '' ?: $m[2][$i][0] ?? '';
            if (is_array($title)) $title = '';
            $out[] = [substr_count(substr($code, 0, $at), "\n") + 1, $title, trim(substr($code, $at, $end - $at))];
        }

        return $out;
    }

    /** @return string[] camelCase and snake_case split, then the same tokens as questions */
    private static function words(string $text): array
    {
        return array_values(array_filter(Nlp::tokens(str_replace('_', ' ', preg_replace('/(?<=[a-z])(?=[A-Z])/', ' ', $text))), fn($w) => strlen($w) > 2 && !is_numeric($w)));
    }
}
