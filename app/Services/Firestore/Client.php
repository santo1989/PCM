<?php

namespace App\Services\Firestore;

use Illuminate\Support\Facades\Http;

/**
 * Firebase Auth (REST) + Firestore REST v1 under users/{uid}/. Signs in as the web app's user, so the security rules apply.
 * The refresh token is cached in storage/app/firestore-sync/token.json (git-ignored); password and tokens are never logged.
 */
class Client
{
    private ?array $tok = null;

    public function __construct(private array $cfg)
    {
    }

    public static function fromConfig(): self
    {
        return new self((array) config('services.firestore'));
    }

    /** Names of the settings still empty. */
    public function missing(): array
    {
        $names = ['api_key' => 'FIREBASE_API_KEY', 'project_id' => 'FIREBASE_PROJECT_ID', 'email' => 'FIREBASE_SYNC_EMAIL', 'password' => 'FIREBASE_SYNC_PASSWORD'];
        return array_values(array_filter($names, fn ($env, $k) => trim((string) ($this->cfg[$k] ?? '')) === '', ARRAY_FILTER_USE_BOTH));
    }

    public function configured(): bool
    {
        return !$this->missing();
    }

    // ---------- auth ----------

    private function tokenFile(): string
    {
        return $this->cfg['token_file'] ?? storage_path('app/firestore-sync/token.json');
    }

    private function post(string $url, array $body, bool $form = false, string $what = 'request')
    {
        try {
            $r = ($form ? Http::asForm() : Http::asJson())->timeout((int) ($this->cfg['timeout'] ?? 20))->acceptJson()->post($url, $body);
        } catch (\Throwable $e) {
            throw new FirestoreException("Firestore $what: network error (" . class_basename($e) . ')');
        }
        if ($r->failed()) {
            $msg = $r->json('error.message') ?? $r->json('error.status') ?? 'HTTP ' . $r->status();
            throw new FirestoreException("Firestore $what failed: " . (is_string($msg) ? $msg : 'HTTP ' . $r->status()), $r->status());
        }
        return $r->json() ?? [];
    }

    private function store(array $t): array
    {
        $dir = dirname($this->tokenFile());
        if (!is_dir($dir)) mkdir($dir, 0750, true);
        @file_put_contents($this->tokenFile(), json_encode($t), LOCK_EX);
        return $this->tok = $t;
    }

    /** Valid session: ['idToken', 'refreshToken', 'uid', 'expiresAt']. */
    private function session(): array
    {
        if ($m = $this->missing()) throw new FirestoreException('Firestore sync is not set up: add ' . implode(', ', $m) . ' to .env.');
        $key = $this->cfg['api_key'];
        $t = $this->tok ?? (is_file($this->tokenFile()) ? json_decode((string) @file_get_contents($this->tokenFile()), true) : null);
        if (is_array($t) && ($t['email'] ?? null) === $this->cfg['email'] && ($t['expiresAt'] ?? 0) > time() + 60 && !empty($t['idToken'])) return $this->tok = $t;

        if (is_array($t) && ($t['email'] ?? null) === $this->cfg['email'] && !empty($t['refreshToken'])) {
            try {
                $r = $this->post("https://securetoken.googleapis.com/v1/token?key=$key", ['grant_type' => 'refresh_token', 'refresh_token' => $t['refreshToken']], true, 'token refresh');
                return $this->store(['email' => $this->cfg['email'], 'idToken' => $r['id_token'], 'refreshToken' => $r['refresh_token'] ?? $t['refreshToken'],
                    'uid' => $r['user_id'] ?? $t['uid'], 'expiresAt' => time() + (int) ($r['expires_in'] ?? 3600)]);
            } catch (FirestoreException $e) {
                // Refresh token revoked or expired: fall through to a fresh sign-in.
            }
        }
        $r = $this->post("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$key",
            ['email' => $this->cfg['email'], 'password' => $this->cfg['password'], 'returnSecureToken' => true], false, 'sign-in');
        return $this->store(['email' => $this->cfg['email'], 'idToken' => $r['idToken'], 'refreshToken' => $r['refreshToken'],
            'uid' => $r['localId'], 'expiresAt' => time() + (int) ($r['expiresIn'] ?? 3600)]);
    }

    public function uid(): string
    {
        return $this->session()['uid'];
    }

    // ---------- Firestore REST ----------

    private function root(): string
    {
        return 'projects/' . $this->cfg['project_id'] . '/databases/(default)/documents';
    }

    /** Full resource name of a document below users/{uid}: name('entries/e12'). */
    public function name(string $path): string
    {
        return $this->root() . '/users/' . $this->uid() . '/' . $path;
    }

    private function call(string $method, string $url, ?array $body = null): array
    {
        $s = $this->session();
        try {
            $req = Http::withToken($s['idToken'])->timeout((int) ($this->cfg['timeout'] ?? 20))->acceptJson();
            $r = $body === null ? $req->send($method, "https://firestore.googleapis.com/v1/$url") : $req->asJson()->send($method, "https://firestore.googleapis.com/v1/$url", ['json' => $body]);
        } catch (\Throwable $e) {
            throw new FirestoreException('Firestore: network error (' . class_basename($e) . ')');
        }
        if ($r->status() === 404) return ['__404' => true];
        if ($r->failed()) {
            $msg = $r->json('error.message') ?? $r->json('error.status') ?? ($r->json()[0]['error']['message'] ?? null);
            throw new FirestoreException('Firestore ' . $r->status() . ': ' . (is_string($msg) ? $msg : 'request failed'), $r->status());
        }
        return $r->json() ?? [];
    }

    /** @return array{data: array, updateTime: string}|null */
    private function doc(array $d): array
    {
        return ['data' => Value::decodeFields($d['fields'] ?? []), 'updateTime' => $d['updateTime'] ?? ''];
    }

    public function get(string $path): ?array
    {
        $d = $this->call('GET', $this->name($path));
        return isset($d['__404']) ? null : $this->doc($d);
    }

    /** @param string[] $paths e.g. ['entries/e1'] @return array<string, ?array> path => doc|null (1 read each) */
    public function batchGet(array $paths): array
    {
        $out = array_fill_keys($paths, null);
        foreach (array_chunk($paths, 100) as $chunk) {
            $names = array_map(fn ($p) => $this->name($p), $chunk);
            $prefix = $this->name('');
            foreach ($this->call('POST', $this->root() . ':batchGet', ['documents' => $names]) as $row) {
                if (isset($row['found'])) $out[substr($row['found']['name'], strlen($prefix))] = $this->doc($row['found']);
            }
        }
        return $out;
    }

    /** Documents of users/{uid}/{collection}, each ['id', 'data', 'updateTime'] (1 read per document). */
    public function listAll(string $collection): array
    {
        $out = [];
        $token = null;
        do {
            $d = $this->call('GET', $this->name($collection) . '?pageSize=300' . ($token ? '&pageToken=' . urlencode($token) : ''));
            foreach ($d['documents'] ?? [] as $x) $out[] = ['id' => basename($x['name'])] + $this->doc($x);
            $token = $d['nextPageToken'] ?? null;
        } while ($token);
        return $out;
    }

    /** The change log, oldest first: [['id', 'c', 'd', 'op', 'by']] (1 read each; an empty log still costs 1 read). */
    public function changes(int $limit = 300): array
    {
        $rows = $this->call('POST', $this->root() . '/users/' . $this->uid() . ':runQuery', ['structuredQuery' => [
            'from' => [['collectionId' => 'changes']], 'orderBy' => [['field' => ['fieldPath' => 'at'], 'direction' => 'ASCENDING']], 'limit' => $limit]]);
        $out = [];
        foreach ($rows as $r) {
            if (!isset($r['document'])) continue;
            $d = $this->doc($r['document']);
            $out[] = ['id' => basename($r['document']['name'])] + array_intersect_key($d['data'], array_flip(['c', 'd', 'op', 'by']));
        }
        return $out;
    }

    /**
     * One atomic commit. Each write: ['set' => path, 'fields' => array, 'precondition' => null|'missing'|updateTime],
     * ['delete' => path, 'precondition'?], ['increments' => path => int paths, 'path' => 'months/2026-11'] or ['merge' => path, 'fields' => array] (only those fields).
     */
    public function commit(array $writes): void
    {
        $api = [];
        foreach ($writes as $w) {
            if (isset($w['increments'])) {
                $api[] = ['update' => ['name' => $this->name($w['path']), 'fields' => (object) []], 'updateMask' => ['fieldPaths' => []],
                    'updateTransforms' => array_map(fn ($p, $v) => ['fieldPath' => self::fieldPath($p), 'increment' => ['integerValue' => (string) $v]], array_keys($w['increments']), $w['increments'])];
                continue;
            }
            $one = [];
            if (isset($w['delete'])) $one['delete'] = $this->name($w['delete']);
            else {
                $one['update'] = ['name' => $this->name($w['set'] ?? $w['merge']), 'fields' => Value::fields($w['fields'])];
                if (isset($w['merge'])) $one['updateMask'] = ['fieldPaths' => array_map([self::class, 'fieldPath'], array_keys($w['fields']))];
            }
            $pre = $w['precondition'] ?? null;
            if ($pre === 'missing') $one['currentDocument'] = ['exists' => false];
            elseif ($pre) $one['currentDocument'] = ['updateTime' => $pre];
            $api[] = $one;
        }
        if ($api) $this->call('POST', $this->root() . ':commit', ['writes' => $api]);
    }

    /** Field path with every segment quoted ('e.05.2' -> `e`.`05`.`2`): digits-first names are not valid bare. */
    public static function fieldPath(string $path): string
    {
        return implode('.', array_map(fn ($s) => '`' . str_replace(['\\', '`'], ['\\\\', '\\`'], $s) . '`', explode('.', $path)));
    }
}
