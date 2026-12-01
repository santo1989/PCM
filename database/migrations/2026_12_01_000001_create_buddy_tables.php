<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Planner Buddy: the conversation, and what it has been taught. */
return new class extends Migration
{
    public function up()
    {
        Schema::create('buddy_messages', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->index();
            $table->string('role', 8); // user | buddy
            $table->text('content');
            $table->json('meta')->nullable(); // buddy: question, intent, tables shown, source; private = never sent to the AI
            $table->tinyInteger('rating')->nullable(); // 1 helpful, -1 not
            $table->timestamps();
        });

        Schema::create('buddy_memories', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->index();
            $table->string('kind', 8); // fact | alias
            $table->string('term')->nullable(); // alias: the owner's word
            $table->string('value', 500); // fact text, or alias category id
            $table->timestamps();
        });
    }

    public function down()
    {
        Schema::dropIfExists('buddy_memories');
        Schema::dropIfExists('buddy_messages');
    }
};
