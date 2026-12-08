<?php

namespace Tests\Unit;

use App\Services\Firestore\Client;
use App\Services\Firestore\FirestoreException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** The HTTP layer against Http::fake: no network, no real credentials (made-up values). */
class FirestoreClientTest extends TestCase
{
    private string $tokenFile;

    protected function setUp(): void
    {
        parent::setUp();
        $this->tokenFile = sys_get_temp_dir() . '/pcm-fs-test-' . uniqid() . '.json';
    }

    protected function tearDown(): void
    {
        @unlink($this->tokenFile);
        parent::tearDown();
    }

    private function client(array $o = []): Client
    {
        return new Client($o + ['api_key' => 'KEY', 'project_id' => 'proj', 'email' => 'a@example.test', 'password' => 'pw-secret', 'token_file' => $this->tokenFile]);
    }

    private const SIGNIN = 'identitytoolkit.googleapis.com/*';

    public function testMissingSettingsAreNamedAndNothingIsSent(): void
    {
        Http::fake();
        $c = $this->client(['email' => '', 'password' => null]);
        $this->assertSame(['FIREBASE_SYNC_EMAIL', 'FIREBASE_SYNC_PASSWORD'], $c->missing());
        try {
            $c->get('entries/e1');
            $this->fail('no exception');
        } catch (FirestoreException $e) {
            $this->assertStringContainsString('FIREBASE_SYNC_EMAIL', $e->getMessage());
            $this->assertStringNotContainsString('KEY', $e->getMessage());
        }
        Http::assertNothingSent();
    }

    public function testSignInThenCachedTokenThenRefresh(): void
    {
        Http::fake([
            self::SIGNIN => Http::response(['idToken' => 'ID1', 'refreshToken' => 'RF1', 'localId' => 'UID', 'expiresIn' => '3600']),
            'securetoken.googleapis.com/*' => Http::response(['id_token' => 'ID2', 'refresh_token' => 'RF2', 'user_id' => 'UID', 'expires_in' => '3600']),
            'firestore.googleapis.com/*' => Http::response(['name' => 'projects/proj/databases/(default)/documents/users/UID/entries/e1', 'updateTime' => 'T1',
                'fields' => ['amount' => ['doubleValue' => 1.5], 'qty' => ['integerValue' => '3'], 'name' => ['stringValue' => 'x']]]),
        ]);
        $c = $this->client();
        $doc = $c->get('entries/e1');
        $this->assertSame(['data' => ['amount' => 1.5, 'qty' => 3, 'name' => 'x'], 'updateTime' => 'T1'], $doc);
        Http::assertSent(fn ($r) => str_contains($r->url(), 'signInWithPassword?key=KEY') && $r['email'] === 'a@example.test' && $r['returnSecureToken'] === true);
        Http::assertSent(fn ($r) => str_contains($r->url(), '/v1/projects/proj/databases/(default)/documents/users/UID/entries/e1') && $r->hasHeader('Authorization', 'Bearer ID1'));

        // A second client reuses the cached token file: no new sign-in.
        $this->client()->get('entries/e1');
        Http::assertSentCount(3);

        // Expired id token: the refresh token is used, not the password.
        $t = json_decode(file_get_contents($this->tokenFile), true);
        $t['expiresAt'] = time() - 10;
        file_put_contents($this->tokenFile, json_encode($t));
        $this->client()->get('entries/e1');
        Http::assertSent(fn ($r) => str_contains($r->url(), 'securetoken.googleapis.com') && $r['refresh_token'] === 'RF1' && $r['grant_type'] === 'refresh_token');
        $this->assertSame('RF2', json_decode(file_get_contents($this->tokenFile), true)['refreshToken']);
    }

    public function testErrorsNeverContainThePasswordOrTokens(): void
    {
        Http::fake([self::SIGNIN => Http::response(['error' => ['message' => 'INVALID_PASSWORD']], 400)]);
        try {
            $this->client()->get('entries/e1');
            $this->fail('no exception');
        } catch (FirestoreException $e) {
            $this->assertStringContainsString('INVALID_PASSWORD', $e->getMessage());
            $this->assertStringNotContainsString('pw-secret', $e->getMessage());
        }
        $this->assertFileDoesNotExist($this->tokenFile);
    }

    public function testCommitSendsWritesPreconditionsAndQuotedIncrements(): void
    {
        Http::fake([self::SIGNIN => Http::response(['idToken' => 'ID', 'refreshToken' => 'RF', 'localId' => 'UID', 'expiresIn' => '3600']), 'firestore.googleapis.com/*' => Http::response(['writeResults' => []])]);
        $this->client()->commit([
            ['set' => 'entries/e1', 'fields' => ['amount' => 10.5, 'qty' => 2, 'account' => null], 'precondition' => 'missing'],
            ['delete' => 'cash/h2', 'precondition' => '2026-01-01T00:00:00Z'],
            ['increments' => ['e.05.2' => -900010, 'a.CITY_BANK' => 5], 'path' => 'months/2026-11'],
            ['merge' => 'settings/main', 'fields' => ['pcSyncedAt' => new \DateTimeImmutable('@1700000000')]],
        ]);
        Http::assertSent(function ($r) {
            if (!str_ends_with($r->url(), '/documents:commit')) return false;
            $w = json_decode(json_encode($r->data()), true)['writes'];
            $base = 'projects/proj/databases/(default)/documents/users/UID/';
            return $w[0]['update']['name'] === $base . 'entries/e1' && $w[0]['update']['fields']['amount'] === ['doubleValue' => 10.5] && $w[0]['update']['fields']['qty'] === ['integerValue' => '2']
                && $w[0]['currentDocument'] === ['exists' => false] && !isset($w[0]['updateMask'])
                && $w[1]['delete'] === $base . 'cash/h2' && $w[1]['currentDocument'] === ['updateTime' => '2026-01-01T00:00:00Z']
                && $w[2]['update']['name'] === $base . 'months/2026-11' && $w[2]['updateMask'] === ['fieldPaths' => []]
                && $w[2]['updateTransforms'][0] === ['fieldPath' => '`e`.`05`.`2`', 'increment' => ['integerValue' => '-900010']]
                && $w[2]['updateTransforms'][1]['fieldPath'] === '`a`.`CITY_BANK`'
                && $w[3]['updateMask'] === ['fieldPaths' => ['`pcSyncedAt`']] && $w[3]['update']['fields']['pcSyncedAt'] === ['timestampValue' => '2023-11-14T22:13:20Z'];
        });
    }

    public function testBatchGetAndChangesQuery(): void
    {
        $b = 'projects/proj/databases/(default)/documents/users/UID/';
        Http::fake([
            self::SIGNIN => Http::response(['idToken' => 'ID', 'refreshToken' => 'RF', 'localId' => 'UID', 'expiresIn' => '3600']),
            '*:batchGet' => Http::response([['found' => ['name' => $b . 'entries/e1', 'updateTime' => 'T', 'fields' => ['name' => ['stringValue' => 'a']]]], ['missing' => $b . 'entries/e2']]),
            '*:runQuery' => Http::response([['document' => ['name' => $b . 'changes/17-abc', 'fields' => ['c' => ['stringValue' => 'entries'], 'd' => ['stringValue' => 'e1'], 'op' => ['stringValue' => 'set'], 'by' => ['stringValue' => 'web'],
                'at' => ['timestampValue' => '2026-01-01T00:00:00Z']]]], ['readTime' => 'x']]),
        ]);
        $c = $this->client();
        $this->assertSame(['entries/e1' => ['data' => ['name' => 'a'], 'updateTime' => 'T'], 'entries/e2' => null], $c->batchGet(['entries/e1', 'entries/e2']));
        $this->assertSame([['id' => '17-abc', 'c' => 'entries', 'd' => 'e1', 'op' => 'set', 'by' => 'web']], $c->changes());
        Http::assertSent(fn ($r) => str_ends_with($r->url(), 'users/UID:runQuery') && $r['structuredQuery']['orderBy'][0]['field']['fieldPath'] === 'at');
    }

    public function testFirestoreRejectionIsAClearError(): void
    {
        Http::fake([self::SIGNIN => Http::response(['idToken' => 'ID', 'refreshToken' => 'RF', 'localId' => 'UID', 'expiresIn' => '3600']), 'firestore.googleapis.com/*' => Http::response(['error' => ['message' => 'Missing or insufficient permissions.']], 403)]);
        $this->expectException(FirestoreException::class);
        $this->expectExceptionMessage('Missing or insufficient permissions.');
        $this->client()->commit([['delete' => 'entries/e1']]);
    }
}
