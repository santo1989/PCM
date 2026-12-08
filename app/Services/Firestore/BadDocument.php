<?php

namespace App\Services\Firestore;

/** A Firestore document (or MySQL row) that fails validation: logged and skipped, never applied. */
class BadDocument extends \InvalidArgumentException
{
}
