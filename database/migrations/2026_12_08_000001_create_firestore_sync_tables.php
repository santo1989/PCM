<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Two-way sync with Firestore (firebase-app/SYNC.md): outbox of local changes, id links for web-made documents, sync state. */
return new class extends Migration
{
    public function up()
    {
        Schema::create('firestore_outbox', function (Blueprint $table) {
            $table->id();
            $table->string('model', 40);
            $table->unsignedBigInteger('model_id');
            $table->string('op', 8); // created | updated | deleted
            $table->string('doc', 80)->nullable(); // "collection/docId" the change lands on, worked out when it happened (deleted rows are gone later)
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('firestore_links', function (Blueprint $table) {
            $table->id();
            $table->string('collection', 32);
            $table->string('doc_id', 40);
            $table->string('table', 40);
            $table->unsignedBigInteger('row_id');
            $table->unique(['collection', 'doc_id']);
            $table->unique(['table', 'row_id']);
        });

        Schema::create('firestore_sync_state', function (Blueprint $table) {
            $table->string('key', 40)->primary();
            $table->text('value')->nullable();
            $table->timestamp('updated_at')->nullable();
        });
    }

    public function down()
    {
        Schema::dropIfExists('firestore_sync_state');
        Schema::dropIfExists('firestore_links');
        Schema::dropIfExists('firestore_outbox');
    }
};
