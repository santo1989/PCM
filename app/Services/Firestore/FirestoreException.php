<?php

namespace App\Services\Firestore;

/** Sync cannot continue (missing credentials, network, rejected request). Messages never hold passwords or tokens. */
class FirestoreException extends \RuntimeException
{
}
